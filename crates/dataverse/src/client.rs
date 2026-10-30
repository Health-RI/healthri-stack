use reqwest::{
    Method, RequestBuilder, Response, StatusCode,
    header::{CONTENT_TYPE, HeaderName, HeaderValue, IF_MATCH},
};
use serde::{Serialize, de::DeserializeOwned};
use url::Url;
use uuid::Uuid;

use crate::{Error, Query, TokenProvider};

const ODATA_VERSION: &str = "4.0";
const ODATA_MAX_VERSION_HEADER: &str = "odata-maxversion";
const ODATA_VERSION_HEADER: &str = "odata-version";
const PREFER_HEADER: &str = "prefer";
const RETURN_REPRESENTATION: &str = "return=representation";
/// Without `If-Match`, a `PATCH` to an id that doesn't exist *creates* the record. An update here
/// must never do that, so it always asks for "only if it exists".
const IF_MATCH_EXISTS: &str = "*";
const FILE_NAME_HEADER: &str = "x-ms-file-name";
const OCTET_STREAM: &str = "application/octet-stream";
const VALUE_SEGMENT: &str = "$value";

#[derive(serde::Deserialize)]
struct ListResponse<R> {
    value: Vec<R>,
}

#[derive(serde::Deserialize)]
struct ErrorEnvelope {
    error: ErrorBody,
}

#[derive(serde::Deserialize)]
struct ErrorBody {
    code: Option<String>,
}

/// A file read from a file column: its name, and the response to read the content from (so a
/// large file can be streamed on instead of buffered).
#[derive(Debug)]
pub struct FileDownload {
    pub file_name: Option<String>,
    pub response: Response,
}

/// A client for the Dataverse Web API (`OData` v4) of one environment.
///
/// It knows the protocol and nothing about any table: entity sets and columns are `&'static str`
/// constants chosen by the calling service, and bodies are whatever that service serialises. It
/// follows no paging links: a list is one page, bounded with [`Query::top`], which is all the
/// per-user lists in this repo need.
#[derive(Debug)]
pub struct Client<T> {
    http: reqwest::Client,
    base_url: Url,
    tokens: T,
}

impl<T: TokenProvider> Client<T> {
    /// `base_url` is the Web API root, e.g. `https://<org>.crm4.dynamics.com/api/data/v9.2/`.
    #[must_use]
    pub fn new(http: reqwest::Client, mut base_url: Url, tokens: T) -> Self {
        // `Url::join` replaces the last path segment unless the base ends in a slash.
        if !base_url.path().ends_with('/') {
            let path = format!("{}/", base_url.path());
            base_url.set_path(&path);
        }
        Self {
            http,
            base_url,
            tokens,
        }
    }

    fn url(&self, path: &str) -> Url {
        // `path` is built here from a set/column constant and a `Uuid`, so it is always a valid
        // relative reference; an unparsable one can only be a programming error, and falling
        // back to the base keeps this infallible (the request then fails on its status).
        self.base_url
            .join(path)
            .unwrap_or_else(|_| self.base_url.clone())
    }

    fn record_path(set: &'static str, id: Uuid) -> String {
        format!("{set}({id})")
    }

    async fn request(&self, method: Method, url: Url) -> Result<RequestBuilder, Error> {
        let token = self.tokens.token().await?;
        Ok(self
            .http
            .request(method, url)
            .bearer_auth(token)
            .header(
                HeaderName::from_static(ODATA_MAX_VERSION_HEADER),
                HeaderValue::from_static(ODATA_VERSION),
            )
            .header(
                HeaderName::from_static(ODATA_VERSION_HEADER),
                HeaderValue::from_static(ODATA_VERSION),
            ))
    }

    /// Sends the request and turns a failure status into an [`Error`].
    async fn send(builder: RequestBuilder) -> Result<Response, Error> {
        let response = builder.send().await.map_err(Error::transport)?;
        let status = response.status();
        if status.is_success() {
            return Ok(response);
        }
        if status == StatusCode::NOT_FOUND {
            return Err(Error::NotFound);
        }
        // Only the service's error code is kept, never its message (see `Error`).
        let code = response
            .json::<ErrorEnvelope>()
            .await
            .ok()
            .and_then(|envelope| envelope.error.code);
        Err(Error::Status { status, code })
    }

    /// Creates a record and returns it as stored, including what Dataverse filled in itself (its
    /// id, an autonumber, timestamps).
    ///
    /// # Errors
    ///
    /// Fails on a transport problem, a refusal from Dataverse, or an unreadable response.
    pub async fn create<B, R>(&self, set: &'static str, body: &B) -> Result<R, Error>
    where
        B: Serialize + Sync + ?Sized,
        R: DeserializeOwned,
    {
        let builder = self
            .request(Method::POST, self.url(set))
            .await?
            .header(
                HeaderName::from_static(PREFER_HEADER),
                HeaderValue::from_static(RETURN_REPRESENTATION),
            )
            .json(body);
        Self::send(builder)
            .await?
            .json()
            .await
            .map_err(Error::decode)
    }

    /// Reads one record. An empty `select` returns every column.
    ///
    /// # Errors
    ///
    /// [`Error::NotFound`] if there is no such record, otherwise as [`Client::create`].
    pub async fn get<R: DeserializeOwned>(
        &self,
        set: &'static str,
        id: Uuid,
        select: &[&'static str],
    ) -> Result<R, Error> {
        let mut url = self.url(&Self::record_path(set, id));
        apply(&mut url, &Query::new().select(select));
        let builder = self.request(Method::GET, url).await?;
        Self::send(builder)
            .await?
            .json()
            .await
            .map_err(Error::decode)
    }

    /// Lists the records matching `query`: one page, see the type's docs.
    ///
    /// # Errors
    ///
    /// As [`Client::create`].
    pub async fn list<R: DeserializeOwned>(
        &self,
        set: &'static str,
        query: &Query,
    ) -> Result<Vec<R>, Error> {
        let mut url = self.url(set);
        apply(&mut url, query);
        let builder = self.request(Method::GET, url).await?;
        let page: ListResponse<R> = Self::send(builder)
            .await?
            .json()
            .await
            .map_err(Error::decode)?;
        Ok(page.value)
    }

    /// Changes some columns of an existing record.
    ///
    /// # Errors
    ///
    /// [`Error::NotFound`] if there is no such record (it is never created), otherwise as
    /// [`Client::create`].
    pub async fn update<B>(&self, set: &'static str, id: Uuid, changes: &B) -> Result<(), Error>
    where
        B: Serialize + Sync + ?Sized,
    {
        let builder = self
            .request(Method::PATCH, self.url(&Self::record_path(set, id)))
            .await?
            .header(IF_MATCH, HeaderValue::from_static(IF_MATCH_EXISTS))
            .json(changes);
        Self::send(builder).await.map(drop)
    }

    /// Stores a file in a file column in a single request. The body can be a stream, so the file
    /// is never held in memory here.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidFileName`] for a name that can't be sent as a header, otherwise as
    /// [`Client::update`].
    pub async fn upload_file(
        &self,
        set: &'static str,
        id: Uuid,
        column: &'static str,
        file_name: &str,
        content: reqwest::Body,
    ) -> Result<(), Error> {
        let file_name = HeaderValue::from_str(file_name).map_err(|_| Error::InvalidFileName)?;
        let builder = self
            .request(Method::PUT, self.url(&file_path(set, id, column)))
            .await?
            .header(CONTENT_TYPE, HeaderValue::from_static(OCTET_STREAM))
            .header(HeaderName::from_static(FILE_NAME_HEADER), file_name)
            .body(content);
        Self::send(builder).await.map(drop)
    }

    /// Reads a file column's content.
    ///
    /// # Errors
    ///
    /// [`Error::NotFound`] if the record has no file there, otherwise as [`Client::create`].
    pub async fn download_file(
        &self,
        set: &'static str,
        id: Uuid,
        column: &'static str,
    ) -> Result<FileDownload, Error> {
        let path = format!("{}/{VALUE_SEGMENT}", file_path(set, id, column));
        let builder = self.request(Method::GET, self.url(&path)).await?;
        let response = Self::send(builder).await?;
        let file_name = response
            .headers()
            .get(FILE_NAME_HEADER)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        Ok(FileDownload {
            file_name,
            response,
        })
    }

    /// Empties a file column.
    ///
    /// # Errors
    ///
    /// As [`Client::update`].
    pub async fn delete_file(
        &self,
        set: &'static str,
        id: Uuid,
        column: &'static str,
    ) -> Result<(), Error> {
        let builder = self
            .request(Method::DELETE, self.url(&file_path(set, id, column)))
            .await?;
        Self::send(builder).await.map(drop)
    }
}

fn file_path(set: &'static str, id: Uuid, column: &'static str) -> String {
    format!("{set}({id})/{column}")
}

fn apply(url: &mut Url, query: &Query) {
    let pairs = query.pairs();
    if !pairs.is_empty() {
        url.query_pairs_mut().extend_pairs(pairs);
    }
}

/// How a lookup column is written in a request body: the key is `<column>@odata.bind` and the
/// value points at the record, `/<entityset>(<guid>)`. Both are returned for the caller to insert.
#[must_use]
pub fn lookup(column: &'static str, set: &'static str, id: Uuid) -> (String, String) {
    (format!("{column}@odata.bind"), format!("/{set}({id})"))
}

#[cfg(test)]
// A failed unwrap is the failed assertion in a test.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::StaticToken;

    fn client(base: &str) -> Client<StaticToken> {
        Client::new(
            reqwest::Client::new(),
            Url::parse(base).unwrap(),
            StaticToken(String::new()),
        )
    }

    #[test]
    fn a_base_url_without_a_trailing_slash_still_keeps_its_last_segment() {
        let client = client("https://org.example/api/data/v9.2");
        assert_eq!(
            client.url("incidents").as_str(),
            "https://org.example/api/data/v9.2/incidents"
        );
    }

    #[test]
    fn writes_a_lookup_the_way_dataverse_expects() {
        let id = Uuid::nil();
        assert_eq!(
            lookup("primarycontactid", "contacts", id),
            (
                "primarycontactid@odata.bind".to_owned(),
                format!("/contacts({id})")
            )
        );
    }
}
