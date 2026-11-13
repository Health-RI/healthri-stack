//! Shared `Accept`-header content negotiation for endpoints that can return either a JSON
//! metadata DTO or an RDF serialization of a stored document.
//!
//! Mirrors the reference FAIR Data Point's split between its JSON and RDF-serialization response
//! mappings. Generic over the caller's own error type, so it doesn't depend on any one server's
//! `AppError`. Has no vocabulary-specific content of its own: it's plain HTTP content
//! negotiation.

use axum::Json;
use axum::http::header::{ACCEPT, CONTENT_TYPE};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use serde::Serialize;

/// The concrete RDF media types [`shacl_validation::negotiate_rdf`] actually offers, matched as
/// an allowlist rather than "everything except `application/json`".
///
/// An earlier version of this excluded only the literal `application/json` entry and treated
/// every other listed type as an affirmative request for RDF, which broke on a real browser: a
/// plain `fetch()`/XHR call that sets no explicit `Accept` header (every "give me the JSON
/// summary" call this server's own Angular clients make) gets Chrome's default `Accept:
/// application/json, text/plain, */*` — and `oxrdfio::RdfFormat::from_media_type` treats bare
/// `text/plain` as a legacy alias for N-Triples, so that default header silently negotiated
/// N-Triples RDF instead of falling back to JSON. Caught via a live Playwright browser session,
/// not curl or a hand-written unit test — neither sends a real browser's default `Accept`
/// header. An allowlist of the formats we actually document supporting isn't vulnerable to a
/// library alias like that one resurfacing the same failure mode for some other
/// generic-sounding media type later.
///
/// `pub` so `fair-data-point-server`'s `sparql.rs` can fold this list into its own allowlist —
/// `sparesults::QueryResultsFormat::from_media_type` has the identical `text/plain` legacy-alias
/// trap (to CSV, there), so that endpoint needs the same fix and shouldn't hand-maintain a
/// second copy of the RDF-format half of its own allowlist.
pub const RDF_MEDIA_TYPES: &[&str] = &[
    "text/turtle",
    "application/rdf+xml",
    "application/ld+json",
    "application/n-triples",
    "application/n-quads",
    "application/trig",
    "text/n3",
];

/// A media range that matches a media type: `*/*`, `type/*`, or the type itself.
#[must_use]
pub fn range_matches(range: &str, media_type: &str) -> bool {
    range == ANY || range == media_type || {
        range
            .strip_suffix("/*")
            .is_some_and(|kind| media_type.split('/').next() == Some(kind))
    }
}

/// The wildcard media range that accepts anything.
pub const ANY: &str = "*/*";

/// The media ranges of the `Accept` header, lowercased and without parameters, most preferred
/// first (by `q`, then in the order written), leaving out the ones refused with `q=0`.
///
/// `None` when there is no header or nothing in it, which means the caller has no preference; an
/// empty list means everything it listed was refused.
#[must_use]
pub fn accepted_ranges(headers: &HeaderMap) -> Option<Vec<String>> {
    let header = headers.get(ACCEPT).and_then(|value| value.to_str().ok())?;
    let mut listed = false;
    let mut ranges: Vec<(u32, String)> = header
        .split(',')
        .filter_map(|entry| {
            let mut parts = entry.split(';');
            let range = parts.next()?.trim().to_ascii_lowercase();
            if range.is_empty() {
                return None;
            }
            listed = true;
            // Quality in thousandths, so that sorting needs no floats; absent means 1.
            let quality = parts
                .filter_map(|parameter| parameter.trim().strip_prefix("q="))
                .find_map(|value| value.trim().parse::<f32>().ok())
                .map_or(1000, |quality| {
                    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                    // Clamped to 0..=1 first, so the product is 0..=1000.
                    let thousandths = (quality.clamp(0.0, 1.0) * 1000.0).round() as u32;
                    thousandths
                });
            (quality > 0).then_some((quality, range))
        })
        .collect();
    // Stable, so equally preferred ranges stay in the order the caller wrote them.
    ranges.sort_by_key(|(quality, _)| std::cmp::Reverse(*quality));
    listed.then(|| ranges.into_iter().map(|(_, range)| range).collect())
}

/// What an endpoint answers with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Choice {
    Json,
    Rdf(&'static str),
}

/// Picks what to answer with from the `ranges` the caller accepts, or `None` when none of them is
/// something the endpoint can produce. No ranges means no preference: the endpoint's own default,
/// JSON if it offers JSON and Turtle otherwise. A wildcard also takes that default.
fn choose(ranges: Option<&[String]>, json_offered: bool) -> Option<Choice> {
    let default = if json_offered {
        Choice::Json
    } else {
        Choice::Rdf(RDF_MEDIA_TYPES[0])
    };
    let Some(ranges) = ranges else {
        return Some(default);
    };
    for range in ranges {
        if json_offered && range_matches(range, "application/json") {
            return Some(Choice::Json);
        }
        if let Some(rdf) = RDF_MEDIA_TYPES
            .iter()
            .find(|media_type| range_matches(range, media_type))
        {
            return Some(Choice::Rdf(rdf));
        }
    }
    None
}

#[derive(Serialize)]
struct ErrorBody {
    error: String,
}

/// The `406 Not Acceptable` answer, in the same `{ "error": ... }` shape as every other error,
/// naming what the endpoint can produce.
#[must_use]
pub fn not_acceptable(offered: &[&str]) -> Response {
    (
        StatusCode::NOT_ACCEPTABLE,
        Json(ErrorBody {
            error: format!(
                "none of the requested media types is available; this endpoint can answer {}",
                offered.join(", ")
            ),
        }),
    )
        .into_response()
}

fn answer<T: Serialize, E>(
    choice: Choice,
    turtle: &str,
    to_json: impl FnOnce() -> T,
    corrupt: impl FnOnce(shacl_validation::ShaclError) -> E,
) -> Result<Response, E> {
    match choice {
        Choice::Json => Ok(Json(to_json()).into_response()),
        Choice::Rdf(media_type) => match shacl_validation::negotiate_rdf(turtle, &[media_type]) {
            Some(Ok((body, content_type))) => {
                Ok(([(CONTENT_TYPE, content_type)], body).into_response())
            }
            Some(Err(error)) => Err(corrupt(error)),
            // Every type in the list is one `negotiate_rdf` knows how to write.
            None => Ok(([(CONTENT_TYPE, "text/turtle")], turtle.to_owned()).into_response()),
        },
    }
}

/// Negotiates between an endpoint's raw RDF document and its JSON summary DTO.
///
/// Turtle, N-Triples, N-Quads, `TriG`, RDF/XML, JSON-LD, and N3 are all recognized (via
/// [`shacl_validation::negotiate_rdf`]); no `Accept` header, a wildcard, or `application/json`
/// gives `to_json()`. Preferences are read by `q` value. A header that asks for nothing this
/// endpoint can produce gets `406 Not Acceptable`, not a different format than was asked for.
///
/// # Errors
///
/// Propagates whatever `corrupt` maps a [`shacl_validation::ShaclError`] to, if `turtle`
/// unexpectedly fails to reparse into the negotiated format.
pub fn negotiate<T: Serialize, E>(
    headers: &HeaderMap,
    turtle: &str,
    to_json: impl FnOnce() -> T,
    corrupt: impl FnOnce(shacl_validation::ShaclError) -> E,
) -> Result<Response, E> {
    let Some(choice) = choose(accepted_ranges(headers).as_deref(), true) else {
        return Ok(not_acceptable(
            &[&["application/json"], RDF_MEDIA_TYPES].concat(),
        ));
    };
    answer(choice, turtle, to_json, corrupt)
}

/// Like [`negotiate`], but for endpoints with no JSON DTO to fall back to (e.g. an ad hoc
/// composition preview): Turtle is the default, and JSON is not offered.
///
/// # Errors
///
/// Propagates whatever `corrupt` maps a [`shacl_validation::ShaclError`] to, if `turtle`
/// unexpectedly fails to reparse into the negotiated format.
pub fn negotiate_rdf_only<E>(
    headers: &HeaderMap,
    turtle: &str,
    corrupt: impl FnOnce(shacl_validation::ShaclError) -> E,
) -> Result<Response, E> {
    let Some(choice) = choose(accepted_ranges(headers).as_deref(), false) else {
        return Ok(not_acceptable(RDF_MEDIA_TYPES));
    };
    answer(choice, turtle, || (), corrupt)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    fn headers_with_accept(value: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(ACCEPT, value.parse().expect("valid header value"));
        headers
    }

    fn chosen(accept: &str, json_offered: bool) -> Option<Choice> {
        choose(
            accepted_ranges(&headers_with_accept(accept)).as_deref(),
            json_offered,
        )
    }

    #[test]
    fn no_header_means_the_endpoints_default() {
        assert_eq!(
            choose(accepted_ranges(&HeaderMap::new()).as_deref(), true),
            Some(Choice::Json)
        );
        assert_eq!(
            choose(accepted_ranges(&HeaderMap::new()).as_deref(), false),
            Some(Choice::Rdf("text/turtle"))
        );
    }

    #[test]
    fn json_is_json_with_or_without_parameters() {
        assert_eq!(chosen("application/json", true), Some(Choice::Json));
        assert_eq!(
            chosen("application/json; charset=utf-8", true),
            Some(Choice::Json)
        );
    }

    #[test]
    fn an_rdf_type_is_served_alongside_json() {
        assert_eq!(
            chosen("application/json, text/turtle", true),
            Some(Choice::Json)
        );
        assert_eq!(
            chosen("text/turtle, application/json", true),
            Some(Choice::Rdf("text/turtle"))
        );
        assert_eq!(
            chosen("application/ld+json", true),
            Some(Choice::Rdf("application/ld+json"))
        );
    }

    /// Regression test for the real bug the allowlist fixes: Chrome's default `Accept` header on
    /// a `fetch()`/XHR call with no explicit `Accept` set. Must give the JSON summary, not
    /// silently negotiate N-Triples through `text/plain`'s legacy oxrdfio alias.
    #[test]
    fn a_browsers_default_accept_header_is_json() {
        assert_eq!(
            chosen("application/json, text/plain, */*", true),
            Some(Choice::Json)
        );
        // With no JSON to give, the wildcard is what is left: the default, Turtle.
        assert_eq!(
            chosen("application/json, text/plain, */*", false),
            Some(Choice::Rdf("text/turtle"))
        );
    }

    #[test]
    fn bare_text_plain_is_not_acceptable() {
        assert_eq!(chosen("text/plain", true), None);
        assert_eq!(chosen("text/plain", false), None);
    }

    #[test]
    fn a_type_the_endpoint_cannot_make_is_not_acceptable() {
        assert_eq!(chosen("text/html", true), None);
        assert_eq!(chosen("application/xml", true), None);
        // Nothing but JSON asked for, and no JSON to give.
        assert_eq!(chosen("application/json", false), None);
    }

    #[test]
    fn a_wildcard_for_a_family_picks_a_member() {
        assert_eq!(chosen("application/*", true), Some(Choice::Json));
        assert_eq!(chosen("text/*", true), Some(Choice::Rdf("text/turtle")));
        assert_eq!(
            chosen("application/*", false),
            Some(Choice::Rdf("application/rdf+xml"))
        );
    }

    #[test]
    fn quality_orders_the_preferences_and_zero_refuses() {
        assert_eq!(
            chosen("application/json;q=0.5, text/turtle;q=0.9", true),
            Some(Choice::Rdf("text/turtle"))
        );
        assert_eq!(chosen("application/json;q=0", true), None);
        assert_eq!(
            chosen("text/turtle;q=0, application/json", true),
            Some(Choice::Json)
        );
    }

    #[test]
    fn the_not_acceptable_answer_is_json_and_names_what_is_offered() {
        let response = not_acceptable(&["application/json", "text/turtle"]);
        assert_eq!(response.status(), StatusCode::NOT_ACCEPTABLE);
        assert_eq!(
            response
                .headers()
                .get(CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("application/json")
        );
    }
}
