//! The three calls of PO Box's products API the seeding needs, as a person who may edit them.

use std::collections::HashSet;

use anyhow::{Context, bail};
use po_box_server::product_entry::ProductEntry;
use reqwest::{Client, Response, StatusCode, header::COOKIE};
use serde::Deserialize;
use url::Url;

use crate::{config::SessionCookie, sign_in::session_header};

const ME_PATH: &str = "/api/me";
const CATALOG_PATH: &str = "/api/catalog";
/// The role that lets a person edit the products, for the message that says who may not.
const ROLE_PRODUCT_EDITOR: &str = "product-editor";

#[derive(Debug, Deserialize)]
struct Me {
    can_edit_products: bool,
}

/// What of a stored entry the seeding needs.
#[derive(Debug, Deserialize)]
struct Listed {
    id: String,
}

/// The `422` answer: every input that has to change and why.
#[derive(Debug, Deserialize)]
struct Problems {
    problems: Vec<Problem>,
}

#[derive(Debug, Deserialize)]
struct Problem {
    field: String,
    message: String,
}

pub struct Api<'a> {
    client: &'a Client,
    server: &'a Url,
    session: &'a SessionCookie,
}

impl<'a> Api<'a> {
    #[must_use]
    pub const fn new(client: &'a Client, server: &'a Url, session: &'a SessionCookie) -> Self {
        Self {
            client,
            server,
            session,
        }
    }

    fn url(&self, path: &str) -> anyhow::Result<Url> {
        self.server
            .join(path)
            .context("PO_BOX_URL is not a base URL")
    }

    /// Stops unless the session belongs to someone who may edit the products, before anything is
    /// added: the alternative is a refusal on the first entry that says less.
    ///
    /// # Errors
    ///
    /// When the session is not accepted, or its owner may not edit the products.
    pub async fn require_editor(&self) -> anyhow::Result<()> {
        let response = self
            .client
            .get(self.url(ME_PATH)?)
            .header(COOKIE, session_header(self.session))
            .send()
            .await
            .context("could not reach the PO Box server")?;
        let me: Me = expect_ok(response, StatusCode::OK)?
            .json()
            .await
            .context("GET /api/me did not answer who is signed in")?;
        if !me.can_edit_products {
            bail!(
                "this account may not edit the products: give it the role {ROLE_PRODUCT_EDITOR} \
                 (INITIAL_PRODUCT_EDITORS on the server's first start, or a role_grants row)"
            );
        }
        Ok(())
    }

    /// The ids that are stored.
    ///
    /// # Errors
    ///
    /// When the list cannot be read.
    pub async fn stored_ids(&self) -> anyhow::Result<HashSet<String>> {
        let response = self
            .client
            .get(self.url(CATALOG_PATH)?)
            .header(COOKIE, session_header(self.session))
            .send()
            .await
            .context("could not reach the PO Box server")?;
        let listed: Vec<Listed> = expect_ok(response, StatusCode::OK)?
            .json()
            .await
            .context("GET /api/catalog did not answer a list")?;
        Ok(listed.into_iter().map(|entry| entry.id).collect())
    }

    /// Adds `entry`.
    ///
    /// # Errors
    ///
    /// When the server refuses it (the message names each input and what is wrong with it) or the
    /// request fails.
    pub async fn add(&self, entry: &ProductEntry) -> anyhow::Result<()> {
        let response = self
            .client
            .post(self.url(CATALOG_PATH)?)
            .header(COOKIE, session_header(self.session))
            .json(entry)
            .send()
            .await
            .context("could not reach the PO Box server")?;
        if response.status() == StatusCode::UNPROCESSABLE_ENTITY {
            let problems: Problems = response
                .json()
                .await
                .context("the server refused an entry without saying why")?;
            let listed = problems
                .problems
                .iter()
                .map(|problem| format!("{}: {}", problem.field, problem.message))
                .collect::<Vec<_>>()
                .join("; ");
            bail!("the server refused {:?}: {listed}", entry.id);
        }
        expect_ok(response, StatusCode::CREATED).map(drop)
    }
}

/// `response` when it has the status `wanted`; otherwise an error that says what the status means
/// here.
fn expect_ok(response: Response, wanted: StatusCode) -> anyhow::Result<Response> {
    let status = response.status();
    if status == wanted {
        return Ok(response);
    }
    match status {
        StatusCode::UNAUTHORIZED => bail!(
            "the session was not accepted: it has expired (they last 12 hours), the server was \
             restarted since it was made, or it is not a pob_session value"
        ),
        StatusCode::FORBIDDEN => {
            bail!("this account may not edit the products: give it the role {ROLE_PRODUCT_EDITOR}")
        }
        other => bail!("the server answered {other}"),
    }
}
