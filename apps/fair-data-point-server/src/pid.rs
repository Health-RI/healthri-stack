//! Persistent identifiers (PIDs) as the identity of a record.
//!
//! Two published records for one dataset are refused by comparing their subject IRIs as strings
//! (`resources::ensure_subject_unclaimed`), so every way of writing one identifier must come out as
//! the same IRI. [`canonical_subject`] does that for the schemes below, whatever route a record
//! took to get here: the editor, the API or raw Turtle.
//!
//! This is the same set of rules as `packages/pid` (`@health-ri/pid`), the TypeScript library that
//! recognises what a person types. Both are tested against `packages/pid/test-vectors.json`, so
//! they cannot drift apart: change a rule in one, change the vectors, and the other's tests fail
//! until it follows.
//!
//! Only printable ASCII is recognised; anything else is "not a PID" and is left alone.

/// The identifier schemes this module knows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PidScheme {
    Doi,
    Handle,
    Ark,
    UrnNbn,
    W3id,
}

impl PidScheme {
    /// The scheme's name as the shared test vectors spell it.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Doi => "doi",
            Self::Handle => "handle",
            Self::Ark => "ark",
            Self::UrnNbn => "urn-nbn",
            Self::W3id => "w3id",
        }
    }
}

/// An identifier, recognised and written in its one canonical form.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pid {
    pub scheme: PidScheme,
    /// The IRI a record under this identifier has as its subject.
    pub canonical_iri: String,
    /// The identifier as people write it.
    pub display: String,
    /// Where the identifier resolves.
    pub resolver_url: String,
}

// Resolvers and the prefixes a pasted identifier may carry. Protocol values, not configuration.
const DOI_RESOLVER: &str = "https://doi.org/";
const HANDLE_RESOLVER: &str = "https://hdl.handle.net/";
const ARK_RESOLVER: &str = "https://n2t.net/";
const NBN_RESOLVER: &str = "https://nbn-resolving.org/";
const W3ID_ORIGIN: &str = "https://w3id.org/";

const DOI_PREFIXES: [&str; 8] = [
    "https://doi.org/",
    "http://doi.org/",
    "https://dx.doi.org/",
    "http://dx.doi.org/",
    "https://hdl.handle.net/",
    "http://hdl.handle.net/",
    "doi:",
    "hdl:",
];
const HANDLE_PREFIXES: [&str; 3] = ["https://hdl.handle.net/", "http://hdl.handle.net/", "hdl:"];

/// An identifier is at most a few hundred characters; refusing more keeps matching cheap.
const MAX_INPUT_LENGTH: usize = 300;

/// The DOI directory indicator, which also marks an authority as a DOI's rather than a Handle's.
const DOI_DIRECTORY: &str = "10.";

/// The registrant code of a DOI is this many digits.
const DOI_REGISTRANT_DIGITS: std::ops::RangeInclusive<usize> = 4..=9;

/// The naming authority of an ARK is this many letters and digits.
const ARK_NAAN_LENGTH: std::ops::RangeInclusive<usize> = 5..=9;

/// Whitespace trimmed from around a pasted identifier. ASCII only, like everything recognised.
const TRIMMED: [char; 4] = [' ', '\t', '\n', '\r'];

/// Removes `prefix` from the start of `input`, ignoring case, if it is one of `prefixes`.
fn without_prefix<'a>(input: &'a str, prefixes: &[&str]) -> &'a str {
    let lower = input.to_ascii_lowercase();
    prefixes
        .iter()
        .find(|prefix| lower.starts_with(**prefix))
        .map_or(input, |prefix| &input[prefix.len()..])
}

/// Cuts a query string or fragment off: an ARK's `?info` is a question about it, not part of it.
fn without_query(value: &str) -> &str {
    value.find(['?', '#']).map_or(value, |cut| &value[..cut])
}

fn all_digits(part: &str) -> bool {
    !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit())
}

fn doi(input: &str) -> Option<Pid> {
    // DOI names are case-insensitive (ISO 26324), so the canonical form is lower case: two
    // writings of one DOI must give one IRI.
    let bare = without_prefix(input, &DOI_PREFIXES).to_ascii_lowercase();
    let (authority, suffix) = bare.split_once('/')?;
    let registrant = authority.strip_prefix(DOI_DIRECTORY)?;
    let mut parts = registrant.split('.');
    let first = parts.next()?;
    let is_doi = all_digits(first)
        && DOI_REGISTRANT_DIGITS.contains(&first.len())
        && parts.all(all_digits)
        && !suffix.is_empty();
    is_doi.then(|| Pid {
        scheme: PidScheme::Doi,
        canonical_iri: format!("{DOI_RESOLVER}{bare}"),
        resolver_url: format!("{DOI_RESOLVER}{bare}"),
        display: bare,
    })
}

fn handle(input: &str) -> Option<Pid> {
    let bare = without_prefix(input, &HANDLE_PREFIXES);
    let (authority, suffix) = bare.split_once('/')?;
    let mut parts = authority.split('.');
    let first = parts.next()?;
    let rest: Vec<&str> = parts.collect();
    let is_handle = all_digits(first)
        && !rest.is_empty()
        && rest.iter().all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
        && !suffix.is_empty()
        // A `10.` authority is a DOI, never a Handle.
        && !bare.starts_with(DOI_DIRECTORY);
    if !is_handle {
        return None;
    }
    // The naming authority is case-insensitive; the local name after the slash is not.
    let normalized = format!("{}/{suffix}", authority.to_ascii_lowercase());
    Some(Pid {
        scheme: PidScheme::Handle,
        canonical_iri: format!("{HANDLE_RESOLVER}{normalized}"),
        resolver_url: format!("{HANDLE_RESOLVER}{normalized}"),
        display: normalized,
    })
}

/// The part of `input` after an optional `http(s)://` scheme, ignoring case.
fn without_scheme(input: &str) -> &str {
    let lower = input.to_ascii_lowercase();
    ["https://", "http://"]
        .iter()
        .find(|scheme| lower.starts_with(**scheme))
        .map_or(input, |scheme| &input[scheme.len()..])
}

fn ark(input: &str) -> Option<Pid> {
    let input = without_query(input);
    // An ARK stands alone or inside a resolver link on any host: `https://host/ark:/NAAN/name`.
    let after_host = without_scheme(input)
        .split_once('/')
        .filter(|(host, _)| !host.is_empty() && without_scheme(input) != input)
        .map(|(_, rest)| rest);
    let candidate = after_host
        .filter(|rest| rest.to_ascii_lowercase().starts_with("ark:"))
        .unwrap_or(input);
    let rest = candidate
        .get(..4)
        .filter(|head| head.eq_ignore_ascii_case("ark:"))
        .map(|_| &candidate[4..])?;
    let rest = rest.strip_prefix('/').unwrap_or(rest);
    let (naan, name) = rest.split_once('/')?;
    let naan_ok = ARK_NAAN_LENGTH.contains(&naan.len())
        && naan.bytes().all(|byte| byte.is_ascii_alphanumeric());
    // Hyphens in an ARK's name are not significant (the ARK specification), so they are dropped.
    let name = name.replace('-', "");
    if !naan_ok || name.is_empty() {
        return None;
    }
    let display = format!("ark:/{}/{name}", naan.to_ascii_lowercase());
    Some(Pid {
        scheme: PidScheme::Ark,
        canonical_iri: format!("{ARK_RESOLVER}{display}"),
        resolver_url: format!("{ARK_RESOLVER}{display}"),
        display,
    })
}

fn urn_nbn(input: &str) -> Option<Pid> {
    let head = input.get(..8)?;
    if !head.eq_ignore_ascii_case("urn:nbn:") {
        return None;
    }
    let rest = &input[8..];
    let (country, name) = rest.split_once(':')?;
    if country.len() != 2
        || !country.bytes().all(|byte| byte.is_ascii_alphabetic())
        || name.is_empty()
    {
        return None;
    }
    let canonical = format!("urn:nbn:{}:{name}", country.to_ascii_lowercase());
    Some(Pid {
        scheme: PidScheme::UrnNbn,
        // The international NBN resolver, which routes any country's URN:NBN.
        resolver_url: format!("{NBN_RESOLVER}{canonical}"),
        display: canonical.clone(),
        canonical_iri: canonical,
    })
}

fn w3id(input: &str) -> Option<Pid> {
    let rest = without_scheme(input);
    let head = rest.get(..9)?;
    if !head.eq_ignore_ascii_case("w3id.org/") {
        return None;
    }
    let path = &rest[9..];
    if path.chars().all(|character| character == '/') {
        return None;
    }
    Some(Pid {
        scheme: PidScheme::W3id,
        canonical_iri: format!("{W3ID_ORIGIN}{path}"),
        resolver_url: format!("{W3ID_ORIGIN}{path}"),
        display: format!("w3id.org/{path}"),
    })
}

/// Recognises `input` as a persistent identifier, or `None` when it is none of the schemes.
///
/// Surrounding whitespace is ignored. The recognisers run most specific first: a DOI before a
/// Handle, which is the more general.
#[must_use]
pub fn identify(input: &str) -> Option<Pid> {
    let trimmed = input.trim_matches(TRIMMED);
    let printable_ascii = trimmed.bytes().all(|byte| (b'!'..=b'~').contains(&byte));
    if trimmed.is_empty() || trimmed.len() > MAX_INPUT_LENGTH || !printable_ascii {
        return None;
    }
    doi(trimmed)
        .or_else(|| ark(trimmed))
        .or_else(|| urn_nbn(trimmed))
        .or_else(|| w3id(trimmed))
        .or_else(|| handle(trimmed))
}

/// The IRI to compare a record's subject by.
///
/// It is the canonical form when `iri` is a persistent identifier in any supported written form,
/// otherwise `iri` unchanged: an IRI that is not a PID never gets an identity invented for it.
#[must_use]
pub fn canonical_subject(iri: &str) -> String {
    identify(iri).map_or_else(|| iri.to_owned(), |pid| pid.canonical_iri)
}

#[cfg(test)]
// A failing test should stop with a message naming the vector, so `expect`/`panic!` are right here.
#[allow(clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use serde_json::Value;

    // The vectors both this module and `@health-ri/pid` are tested against.
    const VECTORS: &str = include_str!("../../../packages/pid/test-vectors.json");

    fn vectors() -> Value {
        serde_json::from_str(VECTORS).expect("the shared test vectors are valid JSON")
    }

    fn field<'a>(vector: &'a Value, name: &str) -> &'a str {
        vector[name]
            .as_str()
            .unwrap_or_else(|| panic!("vector field {name} is a string"))
    }

    #[test]
    fn recognises_every_shared_vector() {
        let vectors = vectors();
        let recognised = vectors["recognised"].as_array().expect("a list");
        assert!(!recognised.is_empty());
        for vector in recognised {
            let input = field(vector, "input");
            let pid = identify(input).unwrap_or_else(|| panic!("{input:?} is recognised"));
            assert_eq!(
                pid.scheme.as_str(),
                field(vector, "scheme"),
                "scheme of {input:?}"
            );
            assert_eq!(
                pid.canonical_iri,
                field(vector, "canonicalIri"),
                "IRI of {input:?}"
            );
            assert_eq!(
                pid.display,
                field(vector, "display"),
                "display of {input:?}"
            );
            assert_eq!(
                pid.resolver_url,
                field(vector, "resolverUrl"),
                "link of {input:?}"
            );
        }
    }

    #[test]
    fn refuses_every_shared_unrecognised_input() {
        let vectors = vectors();
        for input in vectors["unrecognised"].as_array().expect("a list") {
            let input = input.as_str().expect("a string");
            assert!(identify(input).is_none(), "{input:?} is refused");
        }
    }

    #[test]
    fn refuses_an_identifier_longer_than_any_real_one() {
        assert!(identify(&format!("10.5281/{}", "a".repeat(400))).is_none());
    }

    #[test]
    fn writes_every_form_of_one_identifier_as_one_iri() {
        let forms = [
            "10.5281/zenodo.1",
            "doi:10.5281/ZENODO.1",
            "http://dx.doi.org/10.5281/zenodo.1",
        ];
        for form in forms {
            assert_eq!(canonical_subject(form), "https://doi.org/10.5281/zenodo.1");
        }
    }

    #[test]
    fn leaves_an_iri_that_is_not_a_persistent_identifier_unchanged() {
        for iri in [
            "urn:uuid:11111111-1111-4111-8111-111111111111",
            "https://data.example/ds/1",
            "https://doi.org/10.5281/zenodo.caf\u{e9}",
        ] {
            assert_eq!(canonical_subject(iri), iri);
        }
    }
}
