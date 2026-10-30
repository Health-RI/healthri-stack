// A handler's error is the response it sends back, which is large by nature; boxing each one
// would only add noise to a dev tool.
#![allow(clippy::result_large_err)]

use std::{
    collections::HashMap,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    Form, Json,
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::{Map, Value, json};
use uuid::Uuid;

use crate::{
    MockState, StoredFile,
    odata::{self, Target},
    odata_error,
    time::rfc3339_utc_millis,
};

const BEARER: &str = "Bearer ";
const IF_MATCH_ANY: &str = "*";
const FILE_NAME_HEADER: &str = "x-ms-file-name";
const ENTITY_ID_HEADER: &str = "odata-entityid";
const PREFER_REPRESENTATION: &str = "return=representation";
const BIND_SUFFIX: &str = "@odata.bind";
const OCTET_STREAM: &str = "application/octet-stream";
const CASE_SET: &str = "incidents";
const REGARDING_PREFIX: &str = "regardingobjectid_";

// Dataverse's own error codes, so a consumer that branches on one sees the real value.
const CODE_DOES_NOT_EXIST: &str = "0x80040217";
const CODE_BAD_REQUEST: &str = "0x80060888";
const CODE_UNAUTHORIZED: &str = "0x80072ee7";
const CODE_UNSUPPORTED: &str = "0x80060467";

const FILTER_PARAM: &str = "$filter";
const SELECT_PARAM: &str = "$select";
const TOP_PARAM: &str = "$top";
const ORDER_BY_PARAM: &str = "$orderby";

type QueryParams = Query<HashMap<String, String>>;

fn bad_request(message: &str) -> Response {
    odata_error(StatusCode::BAD_REQUEST, CODE_BAD_REQUEST, message)
}

fn not_found() -> Response {
    odata_error(
        StatusCode::NOT_FOUND,
        CODE_DOES_NOT_EXIST,
        "The requested record does not exist.",
    )
}

/// The API accepts only the one token the token endpoint issued.
fn authorize(state: &MockState, headers: &HeaderMap) -> Result<(), Response> {
    let presented = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix(BEARER));
    if presented == Some(state.token()) {
        Ok(())
    } else {
        Err(odata_error(
            StatusCode::UNAUTHORIZED,
            CODE_UNAUTHORIZED,
            "Missing or invalid access token.",
        ))
    }
}

/// The primary-key column of an entity set: the singular name plus `id` (`incidents` ->
/// `incidentid`), which holds for every table this mock is used with.
fn primary_key(set: &str) -> String {
    format!("{}id", set.strip_suffix('s').unwrap_or(set))
}

/// Turns each `<column>@odata.bind` into the `_<column>_value` a read returns, which is how
/// Dataverse exposes a lookup.
fn apply_bindings(body: Map<String, Value>) -> Result<Map<String, Value>, Response> {
    let mut record = Map::new();
    for (key, value) in body {
        let Some(column) = key.strip_suffix(BIND_SUFFIX) else {
            record.insert(key, value);
            continue;
        };
        let target = value
            .as_str()
            .and_then(|reference| odata::parse_target(reference.trim_start_matches('/')));
        let Some(Target::Record { id, .. }) = target else {
            return Err(bad_request(
                "A lookup must be bound to `/<entityset>(<guid>)`.",
            ));
        };
        // A polymorphic "regarding" lookup is bound under a name that carries the target table
        // (`regardingobjectid_incident_adx_portalcomment`) but always reads back as
        // `_regardingobjectid_value`.
        let read_as = if column.starts_with(REGARDING_PREFIX) {
            "regardingobjectid"
        } else {
            column
        };
        record.insert(format!("_{read_as}_value"), Value::String(id.to_string()));
    }
    Ok(record)
}

fn parse_body(body: &Bytes) -> Result<Map<String, Value>, Response> {
    match serde_json::from_slice::<Value>(body) {
        Ok(Value::Object(map)) => Ok(map),
        _ => Err(bad_request("The request body must be a JSON object.")),
    }
}

fn parse_set_or_record(path: &str) -> Result<Target, Response> {
    odata::parse_target(path).ok_or_else(|| bad_request("Unrecognised resource path."))
}

/// Applies `$select`, always keeping the primary key like Dataverse does.
fn project(record: &Map<String, Value>, set: &str, select: Option<&String>) -> Value {
    let Some(select) = select else {
        return Value::Object(record.clone());
    };
    let key = primary_key(set);
    let wanted: Vec<&str> = select.split(',').map(str::trim).collect();
    Value::Object(
        record
            .iter()
            .filter(|(column, _)| column.as_str() == key || wanted.contains(&column.as_str()))
            .map(|(column, value)| (column.clone(), value.clone()))
            .collect(),
    )
}

/// `GET`: one record, a filtered list, or a file column's content.
pub async fn read(
    State(state): State<MockState>,
    Path(path): Path<String>,
    Query(params): QueryParams,
    headers: HeaderMap,
) -> Response {
    if let Err(response) = authorize(&state, &headers) {
        return response;
    }
    match parse_set_or_record(&path) {
        Ok(Target::Record { set, id }) => state.with_store(|store| {
            store
                .records
                .get(&set)
                .and_then(|records| records.get(&id))
                .map_or_else(not_found, |record| {
                    Json(project(record, &set, params.get(SELECT_PARAM))).into_response()
                })
        }),
        Ok(Target::Set(set)) => list(&state, &set, &params),
        Ok(Target::File {
            set,
            id,
            column,
            raw: true,
        }) => state.with_store(|store| {
            store
                .files
                .get(&(set, id, column))
                .map_or_else(not_found, |file| {
                    let mut response = (StatusCode::OK, file.bytes.clone()).into_response();
                    response
                        .headers_mut()
                        .insert(header::CONTENT_TYPE, HeaderValue::from_static(OCTET_STREAM));
                    if let Ok(name) = HeaderValue::from_str(&file.name) {
                        response
                            .headers_mut()
                            .insert(HeaderName::from_static(FILE_NAME_HEADER), name);
                    }
                    response
                })
        }),
        Ok(Target::File { .. }) => odata_error(
            StatusCode::BAD_REQUEST,
            CODE_UNSUPPORTED,
            "Only `.../<column>/$value` is supported for a file column.",
        ),
        Err(response) => response,
    }
}

fn list(state: &MockState, set: &str, params: &HashMap<String, String>) -> Response {
    let conditions = match params
        .get(FILTER_PARAM)
        .map(|filter| odata::parse_filter(filter))
    {
        Some(Err(message)) => return bad_request(&message),
        Some(Ok(conditions)) => conditions,
        None => Vec::new(),
    };
    let top = match params.get(TOP_PARAM).map(|top| top.parse::<usize>()) {
        Some(Err(_)) => return bad_request("`$top` must be a number."),
        Some(Ok(top)) => Some(top),
        None => None,
    };
    let order = params.get(ORDER_BY_PARAM).map(|order| {
        let (column, direction) = order.split_once(' ').unwrap_or((order, "asc"));
        (column.to_owned(), direction.eq_ignore_ascii_case("desc"))
    });

    let mut rows: Vec<Map<String, Value>> = state.with_store(|store| {
        store
            .records
            .get(set)
            .map(|records| {
                records
                    .values()
                    .filter(|record| odata::matches(record, &conditions))
                    .cloned()
                    .collect()
            })
            .unwrap_or_default()
    });
    if let Some((column, descending)) = order {
        // Dataverse timestamps and the mock's other sortable values compare correctly as the
        // strings or numbers they are stored as.
        rows.sort_by(|a, b| {
            let (a, b) = (a.get(&column), b.get(&column));
            let ordering = match (a.and_then(Value::as_i64), b.and_then(Value::as_i64)) {
                (Some(a), Some(b)) => a.cmp(&b),
                _ => a.and_then(Value::as_str).cmp(&b.and_then(Value::as_str)),
            };
            if descending {
                ordering.reverse()
            } else {
                ordering
            }
        });
    }
    let select = params.get(SELECT_PARAM);
    let value: Vec<Value> = rows
        .iter()
        .take(top.unwrap_or(usize::MAX))
        .map(|record| project(record, set, select))
        .collect();
    Json(json!({ "value": value })).into_response()
}

/// `POST /<set>`: creates a record and returns it when `Prefer: return=representation`.
pub async fn create(
    State(state): State<MockState>,
    Path(path): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Err(response) = authorize(&state, &headers) {
        return response;
    }
    let set = match parse_set_or_record(&path) {
        Ok(Target::Set(set)) => set,
        Ok(_) => return bad_request("A record is created by POSTing to its entity set."),
        Err(response) => return response,
    };
    let mut record = match parse_body(&body).and_then(apply_bindings) {
        Ok(record) => record,
        Err(response) => return response,
    };

    let id = Uuid::new_v4();
    record.insert(primary_key(&set), Value::String(id.to_string()));
    let created = state.with_store(|store| {
        if set == CASE_SET {
            // What Dataverse itself fills in on a new Case.
            let counter = store.autonumbers.entry(set.clone()).or_insert(0);
            *counter += 1;
            let ticket = format!("CAS-{counter:05}-MOCK");
            record.insert("ticketnumber".into(), Value::String(ticket));
            record.insert("statecode".into(), Value::from(0));
            record.insert("statuscode".into(), Value::from(1));
        }
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| {
                u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
            });
        store.last_created_ms = now_ms.max(store.last_created_ms + 1);
        record.insert(
            "createdon".into(),
            Value::String(rfc3339_utc_millis(
                UNIX_EPOCH + Duration::from_millis(store.last_created_ms),
            )),
        );
        store
            .records
            .entry(set.clone())
            .or_default()
            .insert(id, record.clone());
        record
    });

    let wants_body = headers
        .get("prefer")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.contains(PREFER_REPRESENTATION));
    let mut response = if wants_body {
        (StatusCode::CREATED, Json(Value::Object(created))).into_response()
    } else {
        StatusCode::NO_CONTENT.into_response()
    };
    if let Ok(location) = HeaderValue::from_str(&format!("{set}({id})")) {
        response
            .headers_mut()
            .insert(HeaderName::from_static(ENTITY_ID_HEADER), location);
    }
    response
}

/// `PATCH /<set>(<id>)`: merges columns into an existing record. Must carry `If-Match: *`.
pub async fn update(
    State(state): State<MockState>,
    Path(path): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Err(response) = authorize(&state, &headers) {
        return response;
    }
    let (set, id) = match parse_set_or_record(&path) {
        Ok(Target::Record { set, id }) => (set, id),
        Ok(_) => return bad_request("Only a record can be updated here."),
        Err(response) => return response,
    };
    let if_match = headers
        .get(header::IF_MATCH)
        .and_then(|value| value.to_str().ok());
    if if_match != Some(IF_MATCH_ANY) {
        return bad_request(
            "Send `If-Match: *`; without it Dataverse would create the record if it is missing.",
        );
    }
    let changes = match parse_body(&body).and_then(apply_bindings) {
        Ok(changes) => changes,
        Err(response) => return response,
    };

    state.with_store(|store| {
        store
            .records
            .get_mut(&set)
            .and_then(|records| records.get_mut(&id))
            .map_or_else(not_found, |record| {
                for (column, value) in changes {
                    record.insert(column, value);
                }
                StatusCode::NO_CONTENT.into_response()
            })
    })
}

/// `PUT /<set>(<id>)/<column>`: stores a file in a file column in one request.
pub async fn upload_file(
    State(state): State<MockState>,
    Path(path): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Err(response) = authorize(&state, &headers) {
        return response;
    }
    let (set, id, column) = match parse_set_or_record(&path) {
        Ok(Target::File {
            set,
            id,
            column,
            raw: false,
        }) => (set, id, column),
        Ok(_) => return bad_request("Upload to `<set>(<id>)/<column>`."),
        Err(response) => return response,
    };
    let Some(name) = headers
        .get(FILE_NAME_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned)
    else {
        return bad_request("The `x-ms-file-name` header is required.");
    };

    state.with_store(|store| {
        let Some(record) = store
            .records
            .get_mut(&set)
            .and_then(|records| records.get_mut(&id))
        else {
            return not_found();
        };
        // A file column reads back as the id of its file, plus a `<column>_name` sibling.
        record.insert(column.clone(), Value::String(Uuid::new_v4().to_string()));
        record.insert(format!("{column}_name"), Value::String(name.clone()));
        store.files.insert(
            (set, id, column),
            StoredFile {
                name,
                bytes: body.to_vec(),
            },
        );
        StatusCode::NO_CONTENT.into_response()
    })
}

/// `DELETE /<set>(<id>)/<column>`: empties a file column.
pub async fn delete_file(
    State(state): State<MockState>,
    Path(path): Path<String>,
    headers: HeaderMap,
) -> Response {
    if let Err(response) = authorize(&state, &headers) {
        return response;
    }
    let (set, id, column) = match parse_set_or_record(&path) {
        Ok(Target::File {
            set,
            id,
            column,
            raw: false,
        }) => (set, id, column),
        Ok(_) => return bad_request("Delete `<set>(<id>)/<column>`."),
        Err(response) => return response,
    };
    state.with_store(|store| {
        let Some(record) = store
            .records
            .get_mut(&set)
            .and_then(|records| records.get_mut(&id))
        else {
            return not_found();
        };
        record.insert(column.clone(), Value::Null);
        record.insert(format!("{column}_name"), Value::Null);
        store.files.remove(&(set, id, column));
        StatusCode::NO_CONTENT.into_response()
    })
}

/// `POST /<tenant>/oauth2/v2.0/token`: the client-credentials grant, as Entra serves it.
pub async fn token(
    State(state): State<MockState>,
    Path(_tenant): Path<String>,
    Form(form): Form<HashMap<String, String>>,
) -> Response {
    state.count_token_request();
    let field = |name: &str| form.get(name).map(String::as_str);
    let valid = field("grant_type") == Some("client_credentials")
        && field("client_id") == Some(state.config().client_id.as_str())
        && field("client_secret") == Some(state.config().client_secret.as_str())
        && field("scope").is_some_and(|scope| !scope.is_empty());
    if !valid {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "invalid_client" })),
        )
            .into_response();
    }
    Json(json!({
        "token_type": "Bearer",
        "expires_in": 3600,
        "access_token": state.token(),
    }))
    .into_response()
}

/// `POST /__mock/reset`: empties the store, for a test that wants a clean slate.
pub async fn reset(State(state): State<MockState>) -> StatusCode {
    state.with_store(|store| *store = crate::Store::default());
    StatusCode::NO_CONTENT
}
