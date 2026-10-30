//! The portal's content model.
//!
//! This is the one definition of every JSON shape this server reads from its content files and
//! sends to `portal-client`, which generates its TypeScript types from the `OpenAPI` document
//! derived from these structs (see `src/bin/export_openapi.rs`).
//!
//! The content files are the output of `scripts/crawl-healthdata.mjs`, a one-off migration from
//! the previous Drupal site, and are read with `deny_unknown_fields` on purpose: a field the
//! crawler adds without a matching struct field here must fail the server's startup, not be
//! silently dropped from every response.
//!
//! Conventions shared by every type below:
//!
//! - **Asset paths** (`src`, `icon`, `logo` fields) are relative to the server's `/assets` route,
//!   e.g. `files/2025-02/logo.png`; the client prefixes its own API base URL. Rich-text HTML
//!   refers to assets the same way, as `asset:files/…` in `src`/`href` attributes.
//! - **Rich text** (`html` fields) is trusted editorial HTML from the content files; the client
//!   still renders it through Angular's sanitizer.
//! - **Link targets** (`url` fields) are either a portal path (`/services`, `/en/services`) or an
//!   absolute external URL; the client tells them apart.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// The portal's content languages. Each has its own URL space: Dutch lives at the root, English
/// under `/en`, and every page names its counterpart in the other language (see [`Alternate`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    Nl,
    En,
}

impl Language {
    /// Every language the portal has content for; the content store requires all of them.
    pub const ALL: [Self; 2] = [Self::Nl, Self::En];

    /// The language's code as used in content file and directory names (`nl`, `en`).
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::Nl => "nl",
            Self::En => "en",
        }
    }
}

/// An image or icon from the content's asset store.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Image {
    /// Asset path, relative to `/assets`.
    pub src: String,
    pub alt: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

/// A labelled link target.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Link {
    pub label: String,
    pub url: String,
}

/// A link that may be absent: a breadcrumb's last item names the current page and has no target.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct OptionalLink {
    pub label: String,
    pub url: Option<String>,
}

/// A link with an icon, as used in the header's entry list and the footer's social links.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct IconLink {
    pub label: String,
    pub url: String,
    /// Asset path of an SVG that is tinted with the current text colour.
    pub icon: Option<String>,
}

// ---------------------------------------------------------------------------------------------
// Site chrome
// ---------------------------------------------------------------------------------------------

/// Everything around the page content that is the same on every page of one language: the
/// header, the footer and the interface strings.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Site {
    pub lang: Language,
    pub site_name: String,
    pub brand: Brand,
    pub entries: Entries,
    pub service_desk: IconLink,
    pub languages: Vec<LanguageOption>,
    pub language_current: CurrentLanguage,
    pub login: Login,
    pub nav: Vec<NavItem>,
    pub search: SiteSearch,
    pub footer: Footer,
    pub labels: Labels,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Brand {
    /// The header logo (dark text, for the light header).
    pub logo: String,
    /// The footer logo (light text, for the dark footer).
    pub footer_logo: String,
    pub alt: String,
}

/// The switcher between Health-RI's sites (this portal, the data catalog, …).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Entries {
    /// Label of the entry for the site the visitor is on, shown on the mobile dropdown's button.
    pub current_label: String,
    pub items: Vec<Entry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    pub label: String,
    pub url: String,
    pub icon: Option<String>,
    /// Whether this entry is the site the visitor is on.
    pub current: bool,
    /// Whether this entry is a secondary action (the service desk) rather than a sister site.
    pub secondary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct LanguageOption {
    pub code: Language,
    /// The language's name in that language ("Nederlands").
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CurrentLanguage {
    pub code: Language,
    /// The short label on the switcher's button ("NL").
    pub label: String,
    pub icon: Option<String>,
    pub aria_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Login {
    pub label: String,
    /// The label of the same button once the visitor is signed in.
    pub logout_label: String,
    pub icon: Option<String>,
}

/// A main-navigation entry: either a plain link (`url` set, no `children`) or a dropdown.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct NavItem {
    pub label: String,
    pub url: Option<String>,
    pub children: Vec<Link>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SiteSearch {
    /// Portal path of the search page.
    pub action: String,
    pub label: String,
    pub placeholder: String,
    pub submit: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Footer {
    pub info_html: String,
    pub logos: Vec<FooterLogo>,
    pub primary: Vec<Link>,
    pub secondary: Vec<Link>,
    pub social: Vec<IconLink>,
    pub legal: Vec<Link>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct FooterLogo {
    /// Asset path; an SVG or a raster image.
    pub src: String,
    pub alt: String,
}

/// The fixed interface strings of one language. These live in the content, not in the client, so
/// the client holds no user-facing text of its own.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Labels {
    pub skip_link: String,
    pub menu: String,
    pub menu_close: String,
    pub menu_heading: String,
    pub main_navigation: String,
    pub filter_toggle: String,
    /// The visually hidden heading of the breadcrumb trail.
    pub breadcrumb: String,
    /// The noun after the result count on the services overview ("services").
    pub results_unit: String,
}

// ---------------------------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------------------------

/// The Drupal content types the portal's pages come in; each has its own layout.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "kebab-case")]
pub enum PageKind {
    /// The front page: hero, call-to-action buttons, blocks and counters.
    LandingPage,
    /// A plain content page.
    Page,
    /// A service's description, with a sidebar of its provider and properties.
    Service,
    /// The filterable list of services; its content is [`ServiceOverview`], not blocks.
    Overview,
}

/// One page in one language, addressed by `lang` and `path`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Page {
    pub lang: Language,
    /// The page's portal path including any language prefix: `/`, `/services/fair-essentials`,
    /// `/en/services/fair-essentials`.
    pub path: String,
    pub kind: PageKind,
    pub title: String,
    /// The browser tab's title.
    pub document_title: String,
    /// The meta description.
    pub description: Option<String>,
    /// The same page in every language it exists in, itself included.
    pub alternates: Vec<Alternate>,
    pub breadcrumbs: Vec<OptionalLink>,
    pub introduction_html: Option<String>,
    pub body: Vec<Block>,
    /// Landing page only.
    pub hero: Option<Image>,
    /// Landing page only.
    pub calls_to_action: Option<Vec<CallToAction>>,
    /// Landing page only.
    pub counters: Option<Vec<Counter>>,
    /// Service pages only.
    pub service: Option<ServiceDetail>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Alternate {
    pub lang: Language,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CallToAction {
    pub label: String,
    pub url: String,
    pub icon: Option<String>,
}

/// A headline figure on the landing page.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Counter {
    pub value: String,
    pub link: Link,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ServiceDetail {
    pub providers: Vec<Provider>,
    pub properties: Vec<ServiceProperty>,
}

/// An organisation that offers a service: its logo, linking to its site.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Provider {
    pub logo: Option<Image>,
    pub url: Option<String>,
}

/// A labelled fact in a service's sidebar ("Categorie: Tools").
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ServiceProperty {
    pub label: String,
    pub values: Vec<OptionalLink>,
}

/// A page's body is a sequence of blocks; the variants are the Drupal "paragraph" types the
/// previous site used.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Block {
    /// Free rich text.
    Text { html: String },
    /// A heading and text beside an image.
    Highlight {
        title: String,
        html: String,
        image: Option<Image>,
        image_align: ImageAlign,
    },
    /// An accordion of questions and answers.
    Expander {
        title: String,
        items: Vec<ExpanderItem>,
    },
    /// A short call-out with an optional picture.
    Quote {
        image: Option<Image>,
        title: String,
        text: String,
    },
    /// An embedded video.
    Video {
        /// The video's public page (Vimeo or `YouTube`); the client derives the embed from it.
        source_url: String,
        title: String,
    },
    /// A titled list of links.
    ReferenceList { title: String, items: Vec<Link> },
    /// A grid of cards, each linking elsewhere.
    Cards { cards: Vec<Card> },
    /// Icon-topped teasers side by side.
    Features { features: Vec<Feature> },
    /// Two columns of blocks.
    //
    // Named `Block` rather than `Self` and marked `no_recursion`: utoipa expands a self-reference
    // inline forever (a stack overflow when the `OpenAPI` document is built) unless it is told to
    // emit a `$ref` for it instead.
    #[allow(clippy::use_self)]
    TwoColumns {
        #[schema(no_recursion)]
        left: Vec<Block>,
        #[schema(no_recursion)]
        right: Vec<Block>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum ImageAlign {
    Left,
    Right,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ExpanderItem {
    pub title: String,
    pub html: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Card {
    pub title: String,
    pub image: Option<Image>,
    pub html: Option<String>,
    pub link: Link,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Feature {
    /// Asset path of an SVG.
    pub icon: Option<String>,
    pub title: String,
    pub html: String,
    pub link: Link,
}

// ---------------------------------------------------------------------------------------------
// Services overview
// ---------------------------------------------------------------------------------------------

/// The services overview: every service plus the facets it can be filtered by. Filtering happens
/// in the client, over this one document (there are tens of services, not thousands).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ServiceOverview {
    pub lang: Language,
    pub heading: String,
    pub filter_toggle_icon: Option<String>,
    pub search: OverviewSearch,
    pub pager_label: String,
    pub facets: Vec<Facet>,
    pub services: Vec<ServiceSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct OverviewSearch {
    pub label: String,
    pub placeholder: String,
    pub submit: String,
}

/// A property services can be filtered by, such as the service category or the provider.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Facet {
    pub id: String,
    pub label: String,
    pub values: Vec<FacetValue>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct FacetValue {
    pub id: String,
    pub label: String,
}

/// A service as listed on the overview.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ServiceSummary {
    /// Portal path of the service's page.
    pub path: String,
    pub title: String,
    pub category: String,
    pub description: String,
    pub logos: Vec<Image>,
    /// For each facet id, the ids of the values this service has.
    pub facets: HashMap<String, Vec<String>>,
}
