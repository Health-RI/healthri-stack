//! Loads the real, committed content directory and checks the properties the portal's pages rely
//! on, so a regenerated or hand-edited content set that breaks them fails here and not in a
//! visitor's browser.

// A failed expectation is how an integration test reports a problem; the lints guard production code.
#![allow(clippy::expect_used, clippy::panic)]

use std::collections::HashSet;
use std::path::Path;

use portal_server::model::{Block, Language, PageKind};
use portal_server::store::ContentStore;
use serde_json::Value;

const CONTENT_DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/content");

fn store() -> ContentStore {
    ContentStore::load(Path::new(CONTENT_DIR)).expect("the committed content loads")
}

#[test]
fn every_language_has_a_front_page_and_a_services_overview() {
    let store = store();
    for (lang, front_path) in [(Language::Nl, "/"), (Language::En, "/en")] {
        let front = store.page(lang, front_path).expect("a front page");
        assert_eq!(front.kind, PageKind::LandingPage);
        assert!(store.site(lang).is_some());
        assert!(
            !store
                .services(lang)
                .expect("an overview")
                .services
                .is_empty()
        );
    }
}

#[test]
fn trailing_slashes_resolve_to_the_same_page() {
    let store = store();
    let page = store
        .page(Language::Nl, "/services/")
        .or_else(|| store.page(Language::Nl, "/over-het-portaal/"))
        .expect("a page behind a trailing slash");
    assert!(!page.path.ends_with('/'));
}

#[test]
fn every_alternate_resolves_to_a_page_of_that_language() {
    let store = store();
    for page in store.pages() {
        for alternate in &page.alternates {
            assert!(
                store.page(alternate.lang, &alternate.url).is_some(),
                "{} lists {} as its {:?} alternate, but no such page exists",
                page.path,
                alternate.url,
                alternate.lang,
            );
        }
    }
}

#[test]
fn every_overview_entry_has_a_service_page_and_known_facet_values() {
    let store = store();
    for lang in Language::ALL {
        let overview = store.services(lang).expect("an overview");
        let known: HashSet<(&str, &str)> = overview
            .facets
            .iter()
            .flat_map(|facet| {
                facet
                    .values
                    .iter()
                    .map(move |value| (facet.id.as_str(), value.id.as_str()))
            })
            .collect();
        for service in &overview.services {
            let page = store
                .page(lang, &service.path)
                .unwrap_or_else(|| panic!("{} is on the overview but has no page", service.path));
            assert_eq!(page.kind, PageKind::Service);
            for (facet, values) in &service.facets {
                for value in values {
                    assert!(
                        known.contains(&(facet.as_str(), value.as_str())),
                        "{} has unknown value {value} for facet {facet}",
                        service.path
                    );
                }
            }
        }
    }
}

#[test]
fn faq_pages_keep_their_questions() {
    let store = store();
    let page = store
        .page(Language::Nl, "/nationale-gezondheidsdatacatalogus-faqs")
        .expect("the catalog FAQ page");
    let questions: usize = page
        .body
        .iter()
        .map(|block| match block {
            Block::Expander { items, .. } => items.len(),
            _ => 0,
        })
        .sum();
    assert!(questions > 0);
}

#[test]
fn every_language_has_a_not_found_page() {
    let store = store();
    for lang in Language::ALL {
        let page = store.not_found(lang).expect("a not-found page");
        assert_eq!(page.lang, lang);
        assert!(page.introduction_html.is_some());
    }
}

/// Links that lead nowhere in the content as crawled, because they lead nowhere on the old site
/// either (it answers 403). Anything else that stops resolving is a regression in the content.
const KNOWN_DEAD_LINKS: [&str; 1] = ["/health-ri-servicedesk-detail"];

/// Every portal link in a content value: its `url` fields and the `href`s inside rich text. The
/// `alternates` are page identities, checked by their own test.
fn collect_links(value: &Value, links: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            for (key, inner) in map {
                match inner {
                    Value::String(text) if key == "url" => links.push(text.clone()),
                    Value::String(html) if key.ends_with("html") => {
                        let mut rest = html.as_str();
                        while let Some(at) = rest.find("href=\"") {
                            rest = &rest[at + "href=\"".len()..];
                            let end = rest.find('"').unwrap_or(rest.len());
                            links.push(rest[..end].to_owned());
                            rest = &rest[end..];
                        }
                    }
                    _ if key == "alternates" => {}
                    _ => collect_links(inner, links),
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|item| collect_links(item, links)),
        _ => {}
    }
}

fn language_of(path: &str) -> Language {
    if path == "/en" || path.starts_with("/en/") {
        Language::En
    } else {
        Language::Nl
    }
}

#[test]
fn every_internal_link_in_the_content_resolves_to_a_page() {
    let store = store();
    let mut unresolved = Vec::new();
    let mut check = |source: &str, value: &Value| {
        let mut links = Vec::new();
        collect_links(value, &mut links);
        for link in links {
            // External URLs, in-page anchors and `asset:` references aren't pages.
            if !link.starts_with('/') || link.starts_with("//") {
                continue;
            }
            assert!(
                !link.starts_with("/sites/default/files/"),
                "{source} links to an upload by its old path: {link}"
            );
            let path = link.split(['?', '#']).next().unwrap_or_default();
            let path = if path.len() > 1 {
                path.trim_end_matches('/')
            } else {
                path
            };
            if store.page(language_of(path), path).is_none() && !KNOWN_DEAD_LINKS.contains(&path) {
                unresolved.push(format!("{source} -> {link}"));
            }
        }
    };
    for page in store.pages() {
        check(
            &page.path,
            &serde_json::to_value(&**page).expect("a page serializes"),
        );
    }
    for lang in Language::ALL {
        check(
            "site chrome",
            &serde_json::to_value(&*store.site(lang).expect("a site")).expect("a site serializes"),
        );
        check(
            "not-found page",
            &serde_json::to_value(&*store.not_found(lang).expect("a page"))
                .expect("a page serializes"),
        );
    }
    assert!(
        unresolved.is_empty(),
        "links that lead nowhere:\n{}",
        unresolved.join("\n")
    );
}
