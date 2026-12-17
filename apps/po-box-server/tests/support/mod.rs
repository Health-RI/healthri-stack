//! The two mocks in `tools/` (the ones `pnpm nx serve` runs) and this server's router, each on a
//! free local port, so a test drives the real HTTP stack end to end, including the sign-in to
//! Atlassian.
//!
//! Most tests run the handlers behind an identity the harness puts in, which is who the mock's
//! consent screen approves as. The sign-in tests run the real session middleware instead
//! ([`start_with_sessions`]) and keep the cookies the server sets, as a browser would.

// Each test binary uses a different part of these helpers.
#![allow(dead_code)]
// A failed unwrap or panic is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use anthropic_mock::Mock as AnthropicMock;
use atlassian_oauth::{AtlassianConfig, Secret};
use auth_core::Principal;
use axum::{Extension, Router, middleware};
use github_mock::Mock as GithubMock;
use jira_mock::{Mock as JiraMock, User};
use po_box_server::{
    AppState,
    catalog_loader::catalog_from_rows,
    catalog_repository::{
        CatalogRepository, CatalogRow, MemoryCatalogRepository, RepositoryError, RepositoryFuture,
        RowChange,
    },
    config::{AnthropicConfig, Config, ContextConfig, GitHubConfig, ProductEditingConfig},
    difficulty::DifficultyMatrix,
    product_admin::ROLE_PRODUCT_EDITOR,
    product_changes::ProductChange,
    product_store::ProductStore,
    products::{AllowedOwners, ProductCatalog},
    protected_router, public_router,
    role_grants::{MemoryRoleGrants, RoleGrants},
    session::require_session,
    ticket_log::{LoggedTicket, MemoryTicketLog, TicketLog, TicketLogError, TicketLogFuture},
};
use reqwest::{Method, RequestBuilder, Response, redirect::Policy};
use serde_json::Value;
use url::Url;

pub const PRODUCTS: &str = r#"{"projects": [
    {"id": "gamma", "name": "Gamma", "summary": "s", "description": "The gamma project, two repositories.",
     "jira_projects": [
        {"project_key": "IMPL"},
        {"project_key": "IMG"}],
     "products": [
        {"id": "web", "name": "Gamma web", "description": "The gamma web interface.",
         "context": {"repo": "acme/gamma-web", "paths": ["README.md"]}},
        {"id": "api", "name": "Gamma API", "description": "The gamma search API.",
         "context": {"repo": "acme/gamma-api", "paths": ["README.md"]}},
        {"id": "private", "name": "Gamma private", "description": "The gamma private repository.",
         "context": {"repo": "acme/gamma-private", "read": false}}]}
], "products": [
    {"id": "alpha", "name": "Alpha", "summary": "s", "description": "The alpha product.",
     "context": {"repo": "acme/alpha", "paths": ["README.md", "CHANGELOG.md"], "source_digest": true},
     "jira_projects": [{"project_key": "IMPL"}] },
    {"id": "beta", "name": "Beta", "summary": "s", "description": "The beta product.",
     "jira_projects": [{"project_key": "FDP"}]}
]}"#;

/// The Jira custom field the server is told story points go to.
pub const STORY_POINTS_FIELD: &str = "customfield_10016";

/// What the invented repository of the product `alpha` says in its README.
pub const ALPHA_README: &str = "Alpha keeps the ledger of widgets.";
/// What the fake Repomix (`tests/support/fake-repomix.sh`) lists as the folder it ran in: the
/// files of `alpha`'s invented repository, as `ls` prints them.
pub const ALPHA_SEEN: &str = "# saw: README.md src";
pub const API_KEY: &str = "sk-test-key-123";
pub const CLIENT_ID: &str = "po-box-test-client";
pub const CLIENT_SECRET: &str = "super-secret-client-secret";
pub const CLIENT_URL: &str = "https://po-box.example";
pub const OWNER_ACCOUNT: &str = "acc-owner";
pub const OWNER_NAME: &str = "Olivia Owner";
pub const OTHER_ACCOUNT: &str = "acc-other";
pub const OTHER_NAME: &str = "Otto Other";
/// The one GitHub organisation the harness's products may belong to.
pub const ALLOWED_ORG: &str = "acme";

async fn bind() -> (tokio::net::TcpListener, Url) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    (listener, url)
}

fn spawn(listener: tokio::net::TcpListener, router: Router) {
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
}

/// How the requests are let in.
enum Auth {
    /// The harness says who is calling, without a session.
    Injected,
    /// The real session middleware, so a request needs the cookie signing in sets.
    Sessions,
}

/// A store that works like `inner` until `down` is set, and then fails what it can the way a
/// database that cannot be reached does. Reads of the products themselves still work: they are
/// served from memory once the server has started.
#[derive(Debug)]
pub struct Outage<T> {
    inner: Arc<T>,
    down: Arc<AtomicBool>,
}

impl<T> Outage<T> {
    fn check(&self) -> Result<(), RepositoryError> {
        if self.down.load(Ordering::SeqCst) {
            Err(RepositoryError::Unavailable("the database is down".into()))
        } else {
            Ok(())
        }
    }
}

impl CatalogRepository for Outage<MemoryCatalogRepository> {
    fn rows(&self) -> RepositoryFuture<'_, Vec<CatalogRow>> {
        self.inner.rows()
    }

    fn apply(&self, change: RowChange, record: ProductChange) -> RepositoryFuture<'_, ()> {
        Box::pin(async move {
            self.check()?;
            self.inner.apply(change, record).await
        })
    }

    fn changes(
        &self,
        offset: usize,
        limit: usize,
    ) -> RepositoryFuture<'_, (Vec<ProductChange>, usize)> {
        Box::pin(async move {
            self.check()?;
            self.inner.changes(offset, limit).await
        })
    }

    fn forget_changes_before(&self, before: u64) -> RepositoryFuture<'_, usize> {
        Box::pin(async move {
            self.check()?;
            self.inner.forget_changes_before(before).await
        })
    }
}

impl RoleGrants for Outage<MemoryRoleGrants> {
    fn roles_of(&self, account_id: &str) -> RepositoryFuture<'_, HashSet<String>> {
        let account_id = account_id.to_owned();
        Box::pin(async move {
            self.check()?;
            self.inner.roles_of(&account_id).await
        })
    }

    fn grant_if_unheld<'a>(
        &'a self,
        role: &'a str,
        accounts: &'a [String],
    ) -> RepositoryFuture<'a, usize> {
        self.inner.grant_if_unheld(role, accounts)
    }
}

pub struct Harness {
    pub client: reqwest::Client,
    /// A client that does not follow redirects, to walk the sign-in one step at a time.
    pub plain: reqwest::Client,
    pub base: Url,
    pub anthropic: AnthropicMock,
    pub github: GithubMock,
    pub jira: JiraMock,
    /// The product text folder, kept until the harness is dropped.
    context_dir: tempfile::TempDir,
    /// Where the server stores the products when they are edited: what a restart would read.
    products: Arc<MemoryCatalogRepository>,
    /// Who holds which role. A test gives or takes a role as whoever runs the database would.
    pub roles: Arc<MemoryRoleGrants>,
    /// Set to make the database that holds the products refuse every change and every read of the
    /// record of changes, as when it cannot be reached.
    pub catalog_down: Arc<AtomicBool>,
    /// Set to make the database that holds the roles refuse every read.
    pub roles_down: Arc<AtomicBool>,
    /// The ticket log. A test reads what was logged, and can make the log fail.
    pub ticket_log: Arc<SwitchableTicketLog>,
    /// The cookies this "browser" holds for the server, by name.
    jar: Mutex<HashMap<String, String>>,
    /// Every `Set-Cookie` the server has sent, as sent.
    set_cookies: Mutex<Vec<String>>,
}

impl Harness {
    fn builder(&self, client: &reqwest::Client, method: Method, url: &str) -> RequestBuilder {
        let url = self.base.join(url).unwrap();
        let mut request = client.request(method, url.clone());
        // Cookies go only to this server, never to the mocks.
        if url.port() == self.base.port() {
            let header = self
                .jar
                .lock()
                .unwrap()
                .iter()
                .map(|(name, value)| format!("{name}={value}"))
                .collect::<Vec<_>>()
                .join("; ");
            if !header.is_empty() {
                request = request.header("cookie", header);
            }
        }
        request
    }

    async fn send(&self, request: RequestBuilder) -> Response {
        let response = request.send().await.unwrap();
        for value in response.headers().get_all("set-cookie") {
            let text = value.to_str().unwrap().to_owned();
            let (pair, attributes) = text.split_once(';').unwrap();
            let (name, value) = pair.split_once('=').unwrap();
            if attributes.contains("Max-Age=0") {
                self.jar.lock().unwrap().remove(name);
            } else {
                self.jar
                    .lock()
                    .unwrap()
                    .insert(name.to_owned(), value.to_owned());
            }
            self.set_cookies.lock().unwrap().push(text);
        }
        response
    }

    /// The value of the cookie `name` this browser holds.
    pub fn cookie(&self, name: &str) -> Option<String> {
        self.jar.lock().unwrap().get(name).cloned()
    }

    /// Every `Set-Cookie` the server has sent for the cookie `name`, as sent.
    pub fn set_cookies_for(&self, name: &str) -> Vec<String> {
        self.set_cookies
            .lock()
            .unwrap()
            .iter()
            .filter(|text| text.starts_with(&format!("{name}=")))
            .cloned()
            .collect()
    }

    /// Puts a session cookie back, to show a kept copy of an ended session is no use.
    pub fn set_session_cookie(&self, value: &str) {
        self.jar
            .lock()
            .unwrap()
            .insert("pob_session".to_owned(), value.to_owned());
    }

    /// `POST /auth/logout` saying which site the browser says it came from.
    pub async fn logout_from(&self, origin: &str) -> u16 {
        self.send(
            self.builder(&self.client, Method::POST, "/auth/logout")
                .header("origin", origin),
        )
        .await
        .status()
        .as_u16()
    }

    /// Puts the sign-in cookie back as it was, to show the `state` alone does not get anyone in.
    pub fn set_login_cookie(&self, value: &str) {
        self.jar
            .lock()
            .unwrap()
            .insert("pob_login".to_owned(), value.to_owned());
    }

    /// Forgets every cookie, as a browser that has never been here.
    pub fn forget_cookies(&self) {
        self.jar.lock().unwrap().clear();
    }

    pub async fn post(&self, path: &str, body: &Value) -> (u16, Value) {
        self.post_from(path, body, None).await
    }

    /// As [`Harness::post`], saying which site the browser says the request came from.
    pub async fn post_from(&self, path: &str, body: &Value, origin: Option<&str>) -> (u16, Value) {
        let mut request = self.builder(&self.client, Method::POST, path).json(body);
        if let Some(origin) = origin {
            request = request.header("origin", origin);
        }
        let response = self.send(request).await;
        (
            response.status().as_u16(),
            response.json().await.unwrap_or(Value::Null),
        )
    }

    /// `PUT` with a JSON body and no `If-Match`.
    pub async fn put(&self, path: &str, body: &Value) -> (u16, Value) {
        self.put_with(path, body, None).await
    }

    /// `PUT` with a JSON body, saying which version of the entry it starts from.
    pub async fn put_with(&self, path: &str, body: &Value, if_match: Option<&str>) -> (u16, Value) {
        let mut request = self.builder(&self.client, Method::PUT, path).json(body);
        if let Some(revision) = if_match {
            request = request.header("if-match", revision);
        }
        let response = self.send(request).await;
        (
            response.status().as_u16(),
            response.json().await.unwrap_or(Value::Null),
        )
    }

    /// `DELETE` with no `If-Match`, answering with the status and the body when there is one.
    pub async fn delete(&self, path: &str) -> (u16, Value) {
        self.delete_with(path, None).await
    }

    /// `DELETE`, saying which version of the entry is removed.
    pub async fn delete_with(&self, path: &str, if_match: Option<&str>) -> (u16, Value) {
        let mut request = self.builder(&self.client, Method::DELETE, path);
        if let Some(revision) = if_match {
            request = request.header("if-match", revision);
        }
        let response = self.send(request).await;
        (
            response.status().as_u16(),
            response.json().await.unwrap_or(Value::Null),
        )
    }

    /// The revision the server gives the entry `id` now, as a screen that has just read the list.
    pub async fn revision_of(&self, id: &str) -> String {
        let (_, list) = self.get("/catalog").await;
        let entry = list
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["id"] == id)
            .unwrap_or_else(|| panic!("no entry {id}"));
        entry["revision"].as_str().unwrap().to_owned()
    }

    /// `PUT` as an editor does: from the entry's current revision. A `revision` the entry carries
    /// (it was read from the list) is not part of what is sent.
    pub async fn put_current(&self, path: &str, body: &Value) -> (u16, Value) {
        let id = path.rsplit('/').next().unwrap();
        let revision = self.revision_of(id).await;
        let mut body = body.clone();
        body.as_object_mut().unwrap().remove("revision");
        self.put_with(path, &body, Some(&revision)).await
    }

    /// `DELETE` as an editor does: from the entry's current revision.
    pub async fn delete_current(&self, path: &str) -> (u16, Value) {
        let id = path.rsplit('/').next().unwrap();
        let revision = self.revision_of(id).await;
        self.delete_with(path, Some(&revision)).await
    }

    /// The folder the text built from each repository is kept in.
    pub fn context_dir(&self) -> &std::path::Path {
        self.context_dir.path()
    }

    /// The products and projects as they are stored now, in order.
    pub fn stored(&self) -> Vec<CatalogRow> {
        self.products.stored_rows()
    }

    /// The catalog a restart would serve: built from what is stored now.
    pub fn restarted(&self) -> ProductCatalog {
        catalog_from_rows(&self.stored()).unwrap()
    }

    pub async fn get(&self, path: &str) -> (u16, Value) {
        let response = self
            .send(self.builder(&self.client, Method::GET, path))
            .await;
        (
            response.status().as_u16(),
            response.json().await.unwrap_or(Value::Null),
        )
    }

    /// `POST` with no body, answering with the status alone.
    pub async fn post_empty(&self, path: &str) -> u16 {
        self.send(self.builder(&self.client, Method::POST, path))
            .await
            .status()
            .as_u16()
    }

    /// The first step of signing in: where the server sends the browser (Atlassian's address).
    pub async fn login_redirect(&self, return_to: &str) -> String {
        let response = self
            .send(
                self.builder(&self.plain, Method::GET, "/oauth/atlassian/login")
                    .query(&[("return_to", return_to)]),
            )
            .await;
        assert!(response.status().is_redirection(), "{}", response.status());
        response.headers()["location"].to_str().unwrap().to_owned()
    }

    /// The status of starting a sign-in with this `return_to`.
    pub async fn login_status(&self, return_to: &str) -> u16 {
        self.send(
            self.builder(&self.plain, Method::GET, "/oauth/atlassian/login")
                .query(&[("return_to", return_to)]),
        )
        .await
        .status()
        .as_u16()
    }

    /// Follows one redirect and returns where it pointed.
    pub async fn redirect_of(&self, url: &str) -> String {
        let response = self.send(self.builder(&self.plain, Method::GET, url)).await;
        assert!(response.status().is_redirection(), "{}", response.status());
        response.headers()["location"].to_str().unwrap().to_owned()
    }

    /// Signs the person in the way a browser would (the mock approves the consent screen) and
    /// returns where the callback sent the browser back to.
    pub async fn connect(&self, return_to: &str) -> String {
        let authorize = self.login_redirect(return_to).await;
        let callback = self.redirect_of(&authorize).await;
        self.redirect_of(&callback).await
    }

    /// Ends the session and makes the server forget the Atlassian tokens.
    pub async fn logout(&self) -> u16 {
        self.post_empty("/auth/logout").await
    }
}

/// Starts the mocks and the server, with the harness saying who is calling (the Jira user the
/// mock's consent screen approves as) but **not** signed in to Atlassian.
pub async fn start() -> Harness {
    start_inner(Auth::Injected, None).await
}

/// As [`start`], but the server believes the Jira site is at `site` instead of at the mock.
pub async fn start_with_site(site: &str) -> Harness {
    start_inner(Auth::Injected, Some(site)).await
}

/// The mocks and the server with the real session middleware: nobody is signed in until they sign
/// in to Atlassian.
pub async fn start_with_sessions() -> Harness {
    start_inner(Auth::Sessions, None).await
}

/// As [`start_with_sessions`], but the server believes the Jira site is at `site`.
pub async fn start_with_sessions_at(site: &str) -> Harness {
    start_inner(Auth::Sessions, Some(site)).await
}

/// The harness's products, stored in a repository of their own so that editing them stores
/// somewhere real, and that repository.
fn products_store(
    config: &Config,
    down: Arc<AtomicBool>,
) -> (ProductStore, Arc<MemoryCatalogRepository>) {
    let repository = Arc::new(
        MemoryCatalogRepository::holding(&ProductCatalog::from_json(PRODUCTS).unwrap()).unwrap(),
    );
    let store = ProductStore::new(
        ProductCatalog::from_json(PRODUCTS).unwrap(),
        Arc::new(Outage {
            inner: Arc::clone(&repository),
            down,
        }) as Arc<dyn CatalogRepository>,
        config.product_editing.github_owners.clone(),
    )
    .unwrap();
    (store, repository)
}

/// The Jira projects the products point at, and the epics each of them has open or closed.
fn seed_projects_and_epics(jira: &JiraMock) {
    jira.add_project("IMPL", &["Task", "Story", "Bug", "Epic", "Spike"]);
    jira.add_project("FDP", &["Task", "Story", "Bug", "Epic", "Spike"]);
    jira.add_project("IMG", &["Task", "Story", "Bug", "Epic", "Spike"]);
    jira.add_epic("IMPL-1", "IMPL", "Metadata automation", false);
    jira.add_epic("IMPL-2", "IMPL", "XNAT to FAIR Data Point", false);
    jira.add_epic("IMPL-3", "IMPL", "Retired epic", true);
    jira.add_epic("FDP-1", "FDP", "FAIR Data Point client", false);
    jira.add_epic("IMG-1", "IMG", "Metadata automation", false);
    jira.add_epic("IMG-2", "IMG", "XNAT to FAIR Data Point", false);
    jira.add_epic("IMG-3", "IMG", "Retired epic", true);
}

/// A ticket log that can be made to fail, as a database that is down would: reading, writing, or
/// both. Otherwise it is [`MemoryTicketLog`].
#[derive(Debug, Default)]
pub struct SwitchableTicketLog {
    log: MemoryTicketLog,
    reads_fail: AtomicBool,
    writes_fail: AtomicBool,
    writes_held: AtomicBool,
}

impl SwitchableTicketLog {
    /// Everything recorded so far, oldest first.
    pub fn entries(&self) -> Vec<LoggedTicket> {
        self.log.entries()
    }

    /// From now on, looking a ticket up fails (or stops failing).
    pub fn fail_reads(&self, fail: bool) {
        self.reads_fail.store(fail, Ordering::SeqCst);
    }

    /// From now on, recording a ticket fails (or stops failing).
    pub fn fail_writes(&self, fail: bool) {
        self.writes_fail.store(fail, Ordering::SeqCst);
    }

    /// From now on, recording a ticket waits until the writes are let through again: a database
    /// that is slow to answer.
    pub fn hold_writes(&self, hold: bool) {
        self.writes_held.store(hold, Ordering::SeqCst);
    }
}

fn log_down() -> TicketLogError {
    TicketLogError::Unavailable("the database is down".into())
}

impl TicketLog for SwitchableTicketLog {
    fn find<'a>(
        &'a self,
        account_id: &'a str,
        idempotency_key: &'a str,
    ) -> TicketLogFuture<'a, Option<LoggedTicket>> {
        if self.reads_fail.load(Ordering::SeqCst) {
            return Box::pin(async { Err(log_down()) });
        }
        self.log.find(account_id, idempotency_key)
    }

    fn record(&self, ticket: LoggedTicket) -> TicketLogFuture<'_, ()> {
        if self.writes_fail.load(Ordering::SeqCst) {
            return Box::pin(async { Err(log_down()) });
        }
        Box::pin(async move {
            while self.writes_held.load(Ordering::SeqCst) {
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
            self.log.record(ticket).await
        })
    }

    fn forget_before(&self, before: u64) -> TicketLogFuture<'_, usize> {
        if self.writes_fail.load(Ordering::SeqCst) {
            return Box::pin(async { Err(log_down()) });
        }
        self.log.forget_before(before)
    }
}

/// What the server's state keeps in places a test can look at.
struct Stores {
    /// The products and projects as stored: what is stored can be compared with what is served.
    products: Arc<MemoryCatalogRepository>,
    /// Who holds which role: a test gives or takes one.
    roles: Arc<MemoryRoleGrants>,
    ticket_log: Arc<SwitchableTicketLog>,
}

/// The server's state, and the stores behind it.
fn app_state(
    config: &Config,
    catalog_down: Arc<AtomicBool>,
    roles_down: Arc<AtomicBool>,
) -> (AppState, Stores) {
    // The matrix that ships with the server, so these tests run on what a deployment has.
    let difficulty = DifficultyMatrix::load(
        &PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("difficulty-matrix.json"),
    )
    .unwrap();
    let (products, repository) = products_store(config, catalog_down);
    // Only the owner holds the editor role, so the sign-in tests can show another account refused.
    let roles = Arc::new(MemoryRoleGrants::default());
    roles.grant(OWNER_ACCOUNT, ROLE_PRODUCT_EDITOR);
    let ticket_log = Arc::new(SwitchableTicketLog::default());
    let state = AppState::new(
        products,
        Arc::new(Outage {
            inner: Arc::clone(&roles),
            down: roles_down,
        }) as Arc<dyn po_box_server::role_grants::RoleGrants>,
        Arc::clone(&ticket_log) as Arc<dyn TicketLog>,
        difficulty,
        config,
    )
    .unwrap();
    (
        state,
        Stores {
            products: repository,
            roles,
            ticket_log,
        },
    )
}

async fn start_inner(auth: Auth, site: Option<&str>) -> Harness {
    let (anthropic_router, anthropic) = anthropic_mock::app();
    anthropic.expect_api_key(API_KEY);
    let (github_router, github) = github_mock::app();
    github.put("acme/alpha/README.md", ALPHA_README);
    github.put("acme/alpha/src/ledger.py", "class Ledger: ...");
    let (jira_router, jira) = jira_mock::app();
    jira.expect_client(CLIENT_ID, CLIENT_SECRET);
    for (account_id, display_name, email) in [
        (OWNER_ACCOUNT, OWNER_NAME, "owner@example.org"),
        (OTHER_ACCOUNT, OTHER_NAME, "other@example.org"),
    ] {
        jira.add_user(User {
            account_id: account_id.to_owned(),
            display_name: display_name.to_owned(),
            email: email.to_owned(),
        });
    }
    jira.set_consent_user(OWNER_ACCOUNT);
    seed_projects_and_epics(&jira);

    let (jira_listener, jira_url) = bind().await;
    spawn(jira_listener, jira_router);
    let (anthropic_listener, anthropic_url) = bind().await;
    spawn(anthropic_listener, anthropic_router);
    let (github_listener, github_url) = bind().await;
    spawn(github_listener, github_router);
    // The callback address has to be known before the state is built, so the server's port is
    // bound first.
    let (listener, base) = bind().await;

    // The folder the server keeps its product text in, removed with the harness.
    let context_dir = tempfile::tempdir().unwrap();
    let config = Config {
        product_editing: ProductEditingConfig {
            initial_editors: vec![],
            github_owners: AllowedOwners::new([ALLOWED_ORG.to_owned()]).unwrap(),
        },
        context: ContextConfig {
            github: GitHubConfig {
                api_base_url: github_url.clone(),
                archive_base_url: github_url,
            },
            dir: context_dir.path().to_owned(),
            check_interval: std::time::Duration::from_secs(3600),
            // Repomix is a Node program; the tests run a shell script that stands in for it.
            node_bin: PathBuf::from("/bin/sh"),
            repomix_entry: PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("tests/support/fake-repomix.sh"),
        },
        anthropic: AnthropicConfig {
            base_url: anthropic_url,
            api_key: Secret::new(API_KEY.to_owned()),
            model: "claude-sonnet-5-5".to_owned(),
            effort: "medium".to_owned(),
            max_tokens: 8000,
        },
        atlassian: AtlassianConfig {
            site_url: site.map_or_else(|| jira_url.clone(), |site| Url::parse(site).unwrap()),
            auth_base_url: jira_url.clone(),
            api_base_url: jira_url,
            client_id: CLIENT_ID.to_owned(),
            client_secret: Secret::new(CLIENT_SECRET.to_owned()),
            redirect_uri: base.join("/oauth/atlassian/callback").unwrap(),
            scopes: "read:jira-work write:jira-work read:jira-user offline_access".to_owned(),
        },
        client_url: Url::parse(CLIENT_URL).unwrap(),
        story_points_field: STORY_POINTS_FIELD.to_owned(),
    };
    let catalog_down = Arc::new(AtomicBool::new(false));
    let roles_down = Arc::new(AtomicBool::new(false));
    let (state, stores) = app_state(&config, Arc::clone(&catalog_down), Arc::clone(&roles_down));
    let (protected, _) = protected_router().split_for_parts();
    let (public, _) = public_router().split_for_parts();
    let protected = match auth {
        // The real server puts the session check here; these tests put the identity it would.
        Auth::Injected => protected.layer(Extension(owner())),
        Auth::Sessions => protected.route_layer(middleware::from_fn_with_state(
            state.clone(),
            require_session,
        )),
    };
    spawn(listener, protected.merge(public).with_state(state));

    Harness {
        client: reqwest::Client::new(),
        plain: reqwest::Client::builder()
            .redirect(Policy::none())
            .build()
            .unwrap(),
        base,
        anthropic,
        github,
        jira,
        context_dir,
        products: stores.products,
        roles: stores.roles,
        ticket_log: stores.ticket_log,
        catalog_down,
        roles_down,
        jar: Mutex::new(HashMap::new()),
        set_cookies: Mutex::new(Vec::new()),
    }
}

/// [`start`], then signed in to Atlassian as the Jira user the consent screen approves.
pub async fn start_connected() -> Harness {
    let harness = start().await;
    let back = harness.connect("/products/alpha").await;
    assert!(back.ends_with("jira=connected"), "{back}");
    harness
}

/// Who calls when the harness says so: the Jira user the mock's consent screen approves, as the
/// real session would make them.
pub fn owner() -> Principal {
    Principal {
        subject: OWNER_ACCOUNT.to_owned(),
        email: None,
        display_name: Some(OWNER_NAME.to_owned()),
        roles: HashSet::from([ROLE_PRODUCT_EDITOR.to_owned()]),
    }
}
