//! Who is signed in to Atlassian, and the tokens to act as them.
//!
//! The server keeps no database, so the tokens live in memory, one connection per person (their
//! Atlassian account id). The price is that a restart forgets them and each person signs in to Atlassian again
//! (one click), and that there must be one instance of the server, or sticky routing. In return
//! no token is ever at rest anywhere.
//!
//! Atlassian's refresh tokens rotate, so two requests of the same person must not refresh at
//! once (the second would use a token the first just disabled): each person's connection sits
//! behind its own lock, held across the refresh.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex as StdMutex, PoisonError},
    time::{Duration, Instant},
};

use tokio::sync::Mutex;
use url::Url;
use uuid::Uuid;

use crate::{
    atlassian::{AtlassianClient, AtlassianError, Identity},
    config::Secret,
};

/// How long a person has to approve the app before the sign-in is forgotten.
pub const PENDING_TTL: Duration = Duration::from_secs(600);
/// Sign-ins started and not finished that are remembered at once; past it all are forgotten, which
/// only means those people start again.
const MAX_PENDING: usize = 1_000;
/// An access token this close to running out is refreshed before it is used.
const REFRESH_LEEWAY: Duration = Duration::from_secs(60);

/// A sign-in that was started and is waiting for the person to approve it. Who it is for is not
/// known until they have: the tokens belong to whoever Atlassian says approved it.
#[derive(Debug, Clone)]
pub struct Pending {
    /// The path in the client to send the browser back to.
    pub return_to: String,
    created: Instant,
}

#[derive(Debug)]
struct Connection {
    access: Secret,
    refresh: Option<Secret>,
    expires_at: Instant,
    cloud_id: String,
    display_name: String,
}

/// What it takes to call Jira as a person.
#[derive(Debug, Clone)]
pub struct Session {
    pub access: Secret,
    pub cloud_id: String,
}

#[derive(Debug, thiserror::Error)]
pub enum SessionError {
    /// The person has not signed in to Atlassian, or their access ended and was forgotten.
    #[error("not connected to Atlassian")]
    NotConnected,
    #[error(transparent)]
    Upstream(#[from] AtlassianError),
}

type Slot = Arc<Mutex<Option<Connection>>>;

#[derive(Debug)]
pub struct Connections {
    client: Arc<AtlassianClient>,
    slots: StdMutex<HashMap<String, Slot>>,
    pending: StdMutex<HashMap<String, Pending>>,
}

impl Connections {
    #[must_use]
    pub fn new(client: Arc<AtlassianClient>) -> Self {
        Self {
            client,
            slots: StdMutex::new(HashMap::new()),
            pending: StdMutex::new(HashMap::new()),
        }
    }

    fn slot(&self, subject: &str) -> Slot {
        let mut slots = self.slots.lock().unwrap_or_else(PoisonError::into_inner);
        Arc::clone(slots.entry(subject.to_owned()).or_default())
    }

    /// Starts a sign-in and returns its `state` and where to send the browser. The `state` is also
    /// what ties the callback to the browser that started it (see `session`).
    pub fn begin(&self, return_to: String, now: Instant) -> (String, Url) {
        // Unguessable and single-use.
        let state = Uuid::new_v4().to_string();
        let mut pending = self.pending.lock().unwrap_or_else(PoisonError::into_inner);
        pending.retain(|_, entry| now.saturating_duration_since(entry.created) < PENDING_TTL);
        if pending.len() >= MAX_PENDING {
            pending.clear();
        }
        pending.insert(
            state.clone(),
            Pending {
                return_to,
                created: now,
            },
        );
        drop(pending);
        let url = self.client.authorize_url(&state);
        (state, url)
    }

    /// Takes the sign-in a callback's `state` belongs to. A `state` works once, and only while it
    /// is fresh.
    pub fn take_pending(&self, state: &str, now: Instant) -> Option<Pending> {
        let entry = self
            .pending
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(state)?;
        (now.saturating_duration_since(entry.created) < PENDING_TTL).then_some(entry)
    }

    /// Finishes a sign-in: trades the code for tokens, checks the person can reach the Jira site,
    /// finds out who they are and remembers the connection under their account id.
    ///
    /// # Errors
    ///
    /// [`AtlassianError`] when the code is refused, the site is not theirs, or Atlassian fails.
    pub async fn complete(&self, code: &str) -> Result<Identity, AtlassianError> {
        let tokens = self.client.exchange_code(code).await?;
        let cloud_id = self.client.cloud_id(&tokens.access).await?;
        let identity = self.client.identity(&tokens.access, &cloud_id).await?;
        let connection = Connection {
            expires_at: Instant::now() + tokens.expires_in,
            access: tokens.access,
            refresh: tokens.refresh,
            cloud_id,
            display_name: identity.display_name.clone(),
        };
        *self.slot(&identity.account_id).lock().await = Some(connection);
        Ok(identity)
    }

    /// The Atlassian name `subject` is signed in as, if they are.
    pub async fn name(&self, subject: &str) -> Option<String> {
        self.slot(subject)
            .lock()
            .await
            .as_ref()
            .map(|connection| connection.display_name.clone())
    }

    /// The token to call Jira with as `subject`, refreshed first when it is about to run out.
    ///
    /// # Errors
    ///
    /// [`SessionError::NotConnected`] when they never signed in or their refresh was refused (the
    /// connection is then forgotten), [`SessionError::Upstream`] when Atlassian cannot be reached.
    // The guard is held to the end on purpose (see the module doc), so it cannot drop any earlier.
    #[allow(clippy::significant_drop_tightening)]
    pub async fn session(&self, subject: &str) -> Result<Session, SessionError> {
        let slot = self.slot(subject);
        // Held across the refresh: see the module doc.
        let mut guard = slot.lock().await;
        let connection = guard.as_mut().ok_or(SessionError::NotConnected)?;
        if connection.expires_at <= Instant::now() + REFRESH_LEEWAY {
            let Some(refresh) = connection.refresh.clone() else {
                *guard = None;
                return Err(SessionError::NotConnected);
            };
            match self.client.refresh(&refresh).await {
                Ok(tokens) => {
                    connection.expires_at = Instant::now() + tokens.expires_in;
                    connection.access = tokens.access;
                    // A refresh that returns no new refresh token leaves the old one in use.
                    if tokens.refresh.is_some() {
                        connection.refresh = tokens.refresh;
                    }
                }
                Err(AtlassianError::Rejected) => {
                    *guard = None;
                    return Err(SessionError::NotConnected);
                }
                Err(other) => return Err(other.into()),
            }
        }
        Ok(Session {
            access: connection.access.clone(),
            cloud_id: connection.cloud_id.clone(),
        })
    }

    /// Forgets `subject`'s connection: they sign in again to use Jira.
    pub async fn forget(&self, subject: &str) {
        *self.slot(subject).lock().await = None;
    }
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;
    use crate::config::AtlassianConfig;

    fn connections() -> Connections {
        let config = AtlassianConfig {
            site_url: Url::parse("https://example.atlassian.net").expect("valid"),
            auth_base_url: Url::parse("https://auth.example").expect("valid"),
            api_base_url: Url::parse("https://api.example").expect("valid"),
            client_id: "client".to_owned(),
            client_secret: Secret::new("secret".to_owned()),
            redirect_uri: Url::parse("https://po-box.example/cb").expect("valid"),
            scopes: "read:jira-work".to_owned(),
            client_url: Url::parse("https://po-box.example").expect("valid"),
        };
        Connections::new(Arc::new(AtlassianClient::new(&config).expect("builds")))
    }

    #[test]
    fn a_sign_in_remembers_where_to_send_the_browser_back() {
        let connections = connections();
        let now = Instant::now();
        let (state, url) = connections.begin("/products/a".to_owned(), now);

        // The address Atlassian is sent to carries the same state the callback will bring back.
        assert!(
            url.query_pairs()
                .any(|(key, value)| key == "state" && value == state)
        );
        let pending = connections.take_pending(&state, now).expect("fresh state");
        assert_eq!(pending.return_to, "/products/a");
    }

    #[test]
    fn a_state_works_once() {
        let connections = connections();
        let now = Instant::now();
        let (state, _) = connections.begin("/".to_owned(), now);

        assert!(connections.take_pending(&state, now).is_some());
        assert!(connections.take_pending(&state, now).is_none());
    }

    #[test]
    fn an_unknown_state_is_refused() {
        let connections = connections();
        assert!(
            connections
                .take_pending("made-up", Instant::now())
                .is_none()
        );
    }

    #[test]
    fn a_state_expires() {
        let connections = connections();
        let now = Instant::now();
        let (state, _) = connections.begin("/".to_owned(), now);

        assert!(
            connections
                .take_pending(&state, now + PENDING_TTL + Duration::from_secs(1))
                .is_none()
        );
    }

    #[test]
    fn every_sign_in_gets_its_own_state() {
        let connections = connections();
        let now = Instant::now();
        let (first, _) = connections.begin("/a".to_owned(), now);
        let (second, _) = connections.begin("/b".to_owned(), now);

        assert_ne!(first, second);
        assert_eq!(
            connections.take_pending(&second, now).map(|p| p.return_to),
            Some("/b".to_owned())
        );
        assert_eq!(
            connections.take_pending(&first, now).map(|p| p.return_to),
            Some("/a".to_owned())
        );
    }

    #[tokio::test]
    async fn nobody_is_connected_until_they_sign_in() {
        let connections = connections();
        assert!(connections.name("s").await.is_none());
        assert!(matches!(
            connections.session("s").await,
            Err(SessionError::NotConnected)
        ));
    }
}
