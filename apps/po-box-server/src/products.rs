//! The products and projects a Product Owner can write tickets for, read at startup.
//!
//! They come from the database (`catalog_loader`), which a committed file (`PRODUCTS_SEED_FILE`)
//! fills the first time. The stored entries have the file's shape and are held to the same rules.
//!
//! Two kinds are configured, and everywhere else they are one thing, a [`Product`]: what a ticket
//! is written for. A *product* is one GitHub repository with its own Jira projects. A
//! *project* is one or more repositories that share their Jira projects (the
//! catalogue is five): it holds its repositories as nested `products`, each with its own
//! description and context, and tickets go to the project, never to one of them. A story then says
//! which of the repositories it affects (`Affected Repositories`), and only those can be named.
//!
//! Either names the Jira projects its tickets can go to (one or more: img2catalog's tickets fall
//! under the IMG project or the IMPL project). The company calls a Jira project a *board*, and so
//! does the client; the file and the API say `jira_projects` because that is what Jira calls it.
//! Which of the projects a ticket goes to is decided by its epic: an epic belongs to one Jira
//! project, and the ticket is created there. The issue types are not configured: every Jira
//! project in use has Jira's same four (see [`crate::templates::TicketType::jira_issue_type`]).
//! An entry with no Jira project is refused when the file is read, not when the first ticket is
//! made. Free text is capped at [`MAX_TEXT_CHARS`] characters, so the assistant's context stays
//! short and the menu readable.
//!
//! They are data, not Rust constants: the Jira projects differ between a sandbox and production, so
//! they are configuration. The committed file is the seed for an empty database; once stored, the
//! database is what runs.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Debug, thiserror::Error)]
pub enum ProductsError {
    #[error("the products file is not valid: {0}")]
    Parse(#[from] serde_json::Error),
    #[error("the products file lists no products or projects")]
    Empty,
    #[error("the list holds more than {MAX_PRODUCTS} products and projects")]
    TooManyProducts,
    #[error(
        "product id {0:?} is not a lowercase slug (letters, digits and single hyphens, at most {MAX_ID_CHARS} characters)"
    )]
    BadId(String),
    #[error("product id {0:?} appears more than once")]
    DuplicateId(String),
    #[error("product {0:?} has an empty name")]
    EmptyName(String),
    #[error("product {0:?} has an empty summary")]
    EmptySummary(String),
    #[error(
        "product {product:?} has a Jira project key (number {index}) that is not upper-case letters and digits"
    )]
    BadProjectKey { product: String, index: usize },
    #[error("product {0:?} lists no Jira projects")]
    NoJiraProjects(String),
    #[error("product {product:?} lists the Jira project {project_key} more than once")]
    DuplicateProjectKey {
        product: String,
        project_key: String,
    },
    #[error("product {product:?} has {part} longer than {MAX_TEXT_CHARS} characters")]
    TextTooLong { product: String, part: TextPart },
    #[error("product {0:?} lists no context paths")]
    NoContextPaths(String),
    #[error("project {0:?} lists no repositories")]
    NoRepositories(String),
    #[error("project {project:?} lists more than {MAX_PROJECT_REPOSITORIES} repositories")]
    TooManyRepositories { project: String },
    #[error("project {project:?} lists the repository {repo:?} more than once")]
    DuplicateRepository { project: String, repo: String },
    #[error("repository {0:?} is not read, so it can list no paths and no source digest")]
    UnreadRepositoryWithContent(String),
    #[error(
        "product {product:?} lists the repository {repo:?}, whose owner is not an allowed GitHub organisation"
    )]
    OwnerNotAllowed { product: String, repo: String },
}

/// What joins a project's id and a repository's id into the repository's storage key.
///
/// A slug has no double hyphen, so no two keys can be equal, and a key containing it is a
/// repository's, never a product's.
pub const REPOSITORY_KEY_SEPARATOR: &str = "--";

/// The most products and projects the list may hold.
///
/// The list is returned whole, to the menu and to
/// the edit screen, so it is bounded rather than paged; editors can add entries, so the bound is a
/// rule and not just the size of a committed file. Far above what the Implementation Team has.
pub const MAX_PRODUCTS: usize = 100;

/// The most repositories one project may hold.
///
/// Its prompt background is one budget shared by all of them, so each repository's share shrinks
/// with every one added; past this a share is too small to say anything about a repository.
pub const MAX_PROJECT_REPOSITORIES: usize = 8;

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProductsFile {
    #[serde(default)]
    projects: Vec<ProjectConfig>,
    #[serde(default)]
    products: Vec<ProductConfig>,
}

/// A product as written in the file: one repository (when it has one) and a Jira target.
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProductConfig {
    id: String,
    name: String,
    summary: String,
    description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    context: Option<ContextSource>,
    jira_projects: Vec<JiraTarget>,
}

/// A project as written in the file: a Jira target and the repositories it covers.
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProjectConfig {
    id: String,
    name: String,
    summary: String,
    description: String,
    jira_projects: Vec<JiraTarget>,
    products: Vec<RepositoryConfig>,
}

/// One repository of a project, as written in the file.
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RepositoryConfig {
    id: String,
    name: String,
    description: String,
    context: ContextSource,
}

/// Whether tickets are written for one repository or for several that share a Jira project.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ProductKind {
    /// One repository, its own Jira projects.
    Product,
    /// One or more repositories sharing their Jira projects.
    Project,
}

/// What a ticket is written for: a product or a project. Built from the file, never read directly.
#[derive(Debug, Clone)]
pub struct Product {
    pub id: String,
    pub name: String,
    /// One plain line for the person choosing in the menu. The assistant never reads it.
    pub summary: String,
    /// A sentence or two the assistant reads as background for every draft.
    pub description: String,
    pub kind: ProductKind,
    /// The repositories the assistant reads about, and the only ones a story can name as affected.
    /// A product with no `context` has none.
    pub repositories: Vec<Repository>,
    /// The Jira projects its tickets can go to, at least one, each key at most once.
    pub jira_projects: Vec<JiraTarget>,
}

impl Product {
    /// Its only Jira project, or `None` when it has several (the epic then decides).
    #[must_use]
    pub const fn sole_jira_project(&self) -> Option<&JiraTarget> {
        match self.jira_projects.as_slice() {
            [only] => Some(only),
            _ => None,
        }
    }

    /// How the Jira projects are named to a person, who calls them boards: `CAT board`, or
    /// `IMG or IMPL board`.
    #[must_use]
    pub fn boards_label(&self) -> String {
        format!(
            "{} board",
            self.project_keys().collect::<Vec<_>>().join(" or ")
        )
    }

    /// The keys of its Jira projects, in the order configured.
    pub fn project_keys(&self) -> impl Iterator<Item = &str> {
        self.jira_projects
            .iter()
            .map(|target| target.project_key.as_str())
    }
}

/// One repository a product or project is made of.
#[derive(Debug, Clone)]
pub struct Repository {
    /// Its id within the project (the product's own id for a product), a slug.
    pub id: String,
    /// What its text is stored under: the product's id for a product, `<project>--<repository>`
    /// for a project's repository. A slug has no double hyphen, so no two keys can be equal.
    pub key: String,
    pub name: String,
    pub description: String,
    pub source: ContextSource,
}

impl Product {
    /// The product or project as the products file writes it, which is the shape it is stored in.
    ///
    /// # Errors
    ///
    /// Never in practice: every part of it serialises. Kept as a result so no caller has to say so.
    pub fn stored_entry(&self) -> Result<serde_json::Value, serde_json::Error> {
        match self.kind {
            ProductKind::Product => serde_json::to_value(ProductConfig::from(self)),
            ProductKind::Project => serde_json::to_value(ProjectConfig::from(self)),
        }
    }

    /// The repositories that are read, which are the ones the assistant gets text from.
    pub fn read_repositories(&self) -> impl Iterator<Item = &Repository> {
        self.repositories.iter().filter(|repo| repo.source.read)
    }

    /// Whether `name` is one of this product's repositories, ignoring case as GitHub does.
    #[must_use]
    pub fn has_repository(&self, name: &str) -> bool {
        self.repositories
            .iter()
            .any(|repo| repo.source.repo.as_str().eq_ignore_ascii_case(name))
    }
}

/// The `owner/name` of a public GitHub repository.
///
/// It is checked when it is read, so any `RepoName` is safe to put in an address: no query, no
/// fragment, no extra segment.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct RepoName(String);

impl From<RepoName> for String {
    fn from(name: RepoName) -> Self {
        name.0
    }
}

impl TryFrom<String> for RepoName {
    type Error = String;

    fn try_from(value: String) -> Result<Self, String> {
        if is_repo(&value) {
            Ok(Self(value))
        } else {
            Err(format!(
                "{value:?} is not a GitHub repository written `owner/name`"
            ))
        }
    }
}

impl RepoName {
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The GitHub organisation or account the repository belongs to.
    #[must_use]
    pub fn owner(&self) -> &str {
        self.0.split_once('/').map_or("", |(owner, _)| owner)
    }
}

/// A path inside a repository.
///
/// It is checked when it is read: plain segments, never empty, never `.` or `..`, so joining it
/// onto a folder cannot leave that folder and putting it in an address cannot change what is
/// asked for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct RepoPath(String);

impl From<RepoPath> for String {
    fn from(path: RepoPath) -> Self {
        path.0
    }
}

impl TryFrom<String> for RepoPath {
    type Error = String;

    fn try_from(value: String) -> Result<Self, String> {
        if is_repo_path(&value) {
            Ok(Self(value))
        } else {
            Err(format!("{value:?} is not a plain path inside a repository"))
        }
    }
}

impl RepoPath {
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// The public GitHub repository a product's background is read from, and which of its files.
///
/// The listed files are shown to the assistant whole. Beyond them, a repository is only read for
/// its source digest when it opts in (`source_digest`), and then only as a compressed outline of
/// its source files (see `repomix` and `digest`), never whole: a repository can hold things that
/// must not reach the assistant.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ContextSource {
    pub repo: RepoName,
    /// Paths inside the repository, in the order they are shown to the assistant. A path the
    /// repository does not have (a changelog, say) is skipped. None when it is not read.
    #[serde(default)]
    pub paths: Vec<RepoPath>,
    /// Whether to add a compressed outline of the repository's source code: the classes,
    /// signatures and docstrings of its source files, without the function bodies. Off unless
    /// asked for.
    #[serde(default)]
    pub source_digest: bool,
    /// Whether the repository is read at all. `false` only names it: the repository then counts
    /// as one of the product's (a story may list it as affected) but nothing is fetched from it,
    /// so none of its content reaches the assistant, and it needs no `paths` or `source_digest`.
    /// For a repository that is private, or whose code must not leave the organisation.
    #[serde(default = "reads_by_default")]
    pub read: bool,
}

const fn reads_by_default() -> bool {
    true
}

/// One Jira project a product's tickets can go to (the company calls it a board).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JiraTarget {
    pub project_key: String,
}

/// The most characters a name, summary or description may hold.
pub const MAX_TEXT_CHARS: usize = 500;

/// Which text of an entry is too long, in words for the error message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextPart {
    Name,
    Summary,
    Description,
    /// The name of the repository at this position.
    RepositoryName(usize),
    /// The description of the repository at this position.
    RepositoryDescription(usize),
}

impl std::fmt::Display for TextPart {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Name => f.write_str("a name"),
            Self::Summary => f.write_str("a summary"),
            Self::Description => f.write_str("a description"),
            Self::RepositoryName(_) => f.write_str("a repository name"),
            Self::RepositoryDescription(_) => f.write_str("a repository description"),
        }
    }
}

/// Every configured product, validated.
#[derive(Debug, Clone)]
pub struct ProductCatalog {
    products: Vec<Product>,
}

impl ProductCatalog {
    /// Parses and validates a products document.
    ///
    /// # Errors
    ///
    /// When the text is not valid JSON of the expected shape, or breaks a rule in
    /// [`ProductsError`]. The server refuses to start on any of them.
    pub fn from_json(text: &str) -> Result<Self, ProductsError> {
        let file: ProductsFile = serde_json::from_str(text)?;
        let products = file
            .projects
            .into_iter()
            .map(Product::from)
            .chain(file.products.into_iter().map(Product::from))
            .collect();
        Self::from_products(products)
    }

    /// Validates `products` and lists them as a catalog: every project, then every product, each
    /// group in the order given.
    ///
    /// # Errors
    ///
    /// When one breaks a rule in [`ProductsError`] (the same ones the file is held to).
    pub fn from_products(products: Vec<Product>) -> Result<Self, ProductsError> {
        validate(&products)?;
        let (projects, products): (Vec<_>, Vec<_>) = products
            .into_iter()
            .partition(|product| product.kind == ProductKind::Project);
        Ok(Self {
            products: projects.into_iter().chain(products).collect(),
        })
    }

    /// Refuses a repository whose GitHub owner is not one of `owners`.
    ///
    /// Kept apart from the rules of [`ProductCatalog::from_products`]: which organisations are
    /// allowed is the deployment's configuration, not part of what makes a file well formed.
    ///
    /// # Errors
    ///
    /// [`ProductsError::OwnerNotAllowed`] for the first repository outside them.
    pub fn check_owners(&self, owners: &AllowedOwners) -> Result<(), ProductsError> {
        for product in &self.products {
            if let Some(repo) = product
                .repositories
                .iter()
                .find(|repo| !owners.allows(&repo.source.repo))
            {
                return Err(ProductsError::OwnerNotAllowed {
                    product: product.id.clone(),
                    repo: repo.source.repo.as_str().to_owned(),
                });
            }
        }
        Ok(())
    }

    /// Every project, then every product, each in the order of the file.
    #[must_use]
    pub fn all(&self) -> &[Product] {
        &self.products
    }

    #[must_use]
    pub fn get(&self, id: &str) -> Option<&Product> {
        self.products.iter().find(|product| product.id == id)
    }
}

impl From<ProductConfig> for Product {
    fn from(config: ProductConfig) -> Self {
        let repositories = config
            .context
            .into_iter()
            .map(|source| Repository {
                id: config.id.clone(),
                key: config.id.clone(),
                name: config.name.clone(),
                description: config.description.clone(),
                source,
            })
            .collect();
        Self {
            id: config.id,
            name: config.name,
            summary: config.summary,
            description: config.description,
            kind: ProductKind::Product,
            repositories,
            jira_projects: config.jira_projects,
        }
    }
}

impl From<ProjectConfig> for Product {
    fn from(config: ProjectConfig) -> Self {
        let repositories = config
            .products
            .into_iter()
            .map(|repo| Repository {
                key: format!("{}{REPOSITORY_KEY_SEPARATOR}{}", config.id, repo.id),
                id: repo.id,
                name: repo.name,
                description: repo.description,
                source: repo.context,
            })
            .collect();
        Self {
            id: config.id,
            name: config.name,
            summary: config.summary,
            description: config.description,
            kind: ProductKind::Project,
            repositories,
            jira_projects: config.jira_projects,
        }
    }
}

impl From<&Product> for ProductConfig {
    fn from(product: &Product) -> Self {
        Self {
            id: product.id.clone(),
            name: product.name.clone(),
            summary: product.summary.clone(),
            description: product.description.clone(),
            context: product.repositories.first().map(|repo| repo.source.clone()),
            jira_projects: product.jira_projects.clone(),
        }
    }
}

impl From<&Product> for ProjectConfig {
    fn from(product: &Product) -> Self {
        Self {
            id: product.id.clone(),
            name: product.name.clone(),
            summary: product.summary.clone(),
            description: product.description.clone(),
            jira_projects: product.jira_projects.clone(),
            products: product
                .repositories
                .iter()
                .map(|repo| RepositoryConfig {
                    id: repo.id.clone(),
                    name: repo.name.clone(),
                    description: repo.description.clone(),
                    context: repo.source.clone(),
                })
                .collect(),
        }
    }
}

/// The GitHub organisations a repository may belong to (`ALLOWED_GITHUB_ORGS`).
///
/// A repository is read from GitHub with no sign-in and its text goes to the assistant, so which
/// owners are trusted for that is decided by the deployment, never by whoever edits the file.
#[derive(Debug, Clone)]
pub struct AllowedOwners(Vec<String>);

impl AllowedOwners {
    /// # Errors
    ///
    /// When the list is empty or a name is not a plain GitHub owner name.
    pub fn new(owners: impl IntoIterator<Item = String>) -> Result<Self, String> {
        let owners: Vec<String> = owners.into_iter().collect();
        if owners.is_empty() {
            return Err("it lists no GitHub organisation".to_owned());
        }
        if let Some(bad) = owners.iter().find(|owner| !is_repo_name_part(owner)) {
            return Err(format!("{bad:?} is not a GitHub organisation name"));
        }
        Ok(Self(owners))
    }

    /// Whether the repository's owner is one of them. GitHub names do not differ by case.
    #[must_use]
    pub fn allows(&self, repo: &RepoName) -> bool {
        self.0
            .iter()
            .any(|owner| owner.eq_ignore_ascii_case(repo.owner()))
    }

    #[must_use]
    pub fn names(&self) -> &[String] {
        &self.0
    }
}

/// The most characters an id may have.
///
/// An id is part of the name of the file a repository's text is kept in (a project's repository is
/// `<project>--<repository>`), and file names are limited, so an id that could not be written would
/// only show itself when the first text was built.
pub const MAX_ID_CHARS: usize = 64;

pub(crate) fn is_slug(id: &str) -> bool {
    !id.is_empty()
        && id.chars().count() <= MAX_ID_CHARS
        && id.split('-').all(|part| {
            !part.is_empty()
                && part
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        })
}

fn is_project_key(key: &str) -> bool {
    key.chars().next().is_some_and(|c| c.is_ascii_uppercase())
        && key
            .chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
}

fn is_repo_name_part(part: &str) -> bool {
    !part.is_empty()
        && !part.starts_with('.')
        && part
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// `owner/name`, each a plain GitHub name.
fn is_repo(repo: &str) -> bool {
    repo.split_once('/')
        .is_some_and(|(owner, name)| is_repo_name_part(owner) && is_repo_name_part(name))
}

/// A path inside a repository: segments of plain characters, never empty, never `.` or `..`, so
/// it cannot climb out of the repository or change what is asked for.
fn is_repo_path(path: &str) -> bool {
    path.split('/').all(|segment| {
        !segment.is_empty()
            && segment != "."
            && segment != ".."
            && segment
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    })
}

fn validate_repositories(product: &Product) -> Result<(), ProductsError> {
    if product.kind == ProductKind::Project && product.repositories.is_empty() {
        return Err(ProductsError::NoRepositories(product.id.clone()));
    }
    if product.repositories.len() > MAX_PROJECT_REPOSITORIES {
        return Err(ProductsError::TooManyRepositories {
            project: product.id.clone(),
        });
    }
    let mut seen = HashSet::new();
    let mut ids = HashSet::new();
    for (index, repo) in product.repositories.iter().enumerate() {
        validate_length(product, TextPart::RepositoryName(index), &repo.name)?;
        validate_length(
            product,
            TextPart::RepositoryDescription(index),
            &repo.description,
        )?;
        if !is_slug(&repo.id) {
            return Err(ProductsError::BadId(repo.key.clone()));
        }
        // One id is one storage key: two repositories sharing it would overwrite each other's text.
        if !ids.insert(repo.key.as_str()) {
            return Err(ProductsError::DuplicateId(repo.key.clone()));
        }
        if repo.name.trim().is_empty() {
            return Err(ProductsError::EmptyName(repo.key.clone()));
        }
        let source = &repo.source;
        if source.read && source.paths.is_empty() {
            return Err(ProductsError::NoContextPaths(repo.key.clone()));
        }
        if !source.read && (!source.paths.is_empty() || source.source_digest) {
            return Err(ProductsError::UnreadRepositoryWithContent(repo.key.clone()));
        }
        // GitHub names do not differ by case, so neither may two entries here.
        if !seen.insert(repo.source.repo.as_str().to_ascii_lowercase()) {
            return Err(ProductsError::DuplicateRepository {
                project: product.id.clone(),
                repo: repo.source.repo.as_str().to_owned(),
            });
        }
    }
    Ok(())
}

/// Every Jira project of `product`: a valid key and no key twice.
fn validate_jira_projects(product: &Product) -> Result<(), ProductsError> {
    if product.jira_projects.is_empty() {
        return Err(ProductsError::NoJiraProjects(product.id.clone()));
    }
    let mut seen = HashSet::new();
    for (index, target) in product.jira_projects.iter().enumerate() {
        if !is_project_key(&target.project_key) {
            return Err(ProductsError::BadProjectKey {
                product: product.id.clone(),
                index,
            });
        }
        if !seen.insert(target.project_key.as_str()) {
            return Err(ProductsError::DuplicateProjectKey {
                product: product.id.clone(),
                project_key: target.project_key.clone(),
            });
        }
    }
    Ok(())
}

/// Refuses a text longer than [`MAX_TEXT_CHARS`] characters.
fn validate_length(product: &Product, part: TextPart, text: &str) -> Result<(), ProductsError> {
    if text.chars().count() > MAX_TEXT_CHARS {
        return Err(ProductsError::TextTooLong {
            product: product.id.clone(),
            part,
        });
    }
    Ok(())
}

fn validate(products: &[Product]) -> Result<(), ProductsError> {
    if products.is_empty() {
        return Err(ProductsError::Empty);
    }
    if products.len() > MAX_PRODUCTS {
        return Err(ProductsError::TooManyProducts);
    }
    let mut seen = HashSet::new();
    for product in products {
        if !is_slug(&product.id) {
            return Err(ProductsError::BadId(product.id.clone()));
        }
        if !seen.insert(product.id.as_str()) {
            return Err(ProductsError::DuplicateId(product.id.clone()));
        }
        if product.name.trim().is_empty() {
            return Err(ProductsError::EmptyName(product.id.clone()));
        }
        if product.summary.trim().is_empty() {
            return Err(ProductsError::EmptySummary(product.id.clone()));
        }
        validate_length(product, TextPart::Name, &product.name)?;
        validate_length(product, TextPart::Summary, &product.summary)?;
        validate_length(product, TextPart::Description, &product.description)?;
        validate_jira_projects(product)?;
        validate_repositories(product)?;
    }
    Ok(())
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    const VALID: &str = r#"{"products": [{
        "id": "img2catalog", "name": "img2catalog", "summary": "s", "description": "d",
        "jira_projects": [{"project_key": "IMPL"}]
    }]}"#;

    fn with(edit: impl Fn(&str) -> String) -> Result<ProductCatalog, ProductsError> {
        ProductCatalog::from_json(&edit(VALID))
    }

    #[test]
    fn reads_a_valid_file() {
        let catalog = ProductCatalog::from_json(VALID).expect("valid");
        let product = catalog.get("img2catalog").expect("found");
        assert_eq!(product.project_keys().collect::<Vec<_>>(), ["IMPL"]);
        assert!(catalog.get("other").is_none());
    }

    #[test]
    fn the_menu_line_is_required_and_cannot_be_blank() {
        let missing = with(|v| v.replace(r#""summary": "s", "#, ""));
        let blank = with(|v| v.replace(r#""summary": "s""#, r#""summary": "  ""#));

        assert!(matches!(missing, Err(ProductsError::Parse(_))));
        assert!(matches!(blank, Err(ProductsError::EmptySummary(_))));
    }

    #[test]
    fn refuses_a_file_that_lists_no_products() {
        let result = ProductCatalog::from_json(r#"{"products": []}"#);
        assert!(matches!(result, Err(ProductsError::Empty)));
    }

    #[test]
    fn refuses_unknown_fields() {
        let result = with(|v| {
            v.replace(
                r#""description": "d","#,
                r#""description": "d", "extra": 1,"#,
            )
        });
        assert!(matches!(result, Err(ProductsError::Parse(_))));
    }

    #[test]
    fn refuses_a_jira_project_that_still_carries_a_setting_a_board_no_longer_has() {
        // Issue types and the old per-project board id were once configured; a file that still
        // has them is refused rather than having them quietly ignored.
        for stale in [r#""issue_types": ["Task"]"#, r#""board_id": 7"#] {
            let result = with(|v| {
                v.replace(
                    r#"{"project_key": "IMPL"}"#,
                    &format!(r#"{{"project_key": "IMPL", {stale}}}"#),
                )
            });

            assert!(matches!(result, Err(ProductsError::Parse(_))), "{stale}");
        }
    }

    #[test]
    fn refuses_an_id_that_is_not_a_slug() {
        let result = with(|v| v.replace(r#""id": "img2catalog""#, r#""id": "Img 2""#));
        assert!(matches!(result, Err(ProductsError::BadId(_))));
    }

    #[test]
    fn refuses_an_id_too_long_to_be_part_of_a_file_name() {
        let longest = "a".repeat(MAX_ID_CHARS);
        let too_long = "a".repeat(MAX_ID_CHARS + 1);

        let result =
            with(|v| v.replace(r#""id": "img2catalog""#, &format!(r#""id": "{too_long}""#)));
        let accepted =
            with(|v| v.replace(r#""id": "img2catalog""#, &format!(r#""id": "{longest}""#)));

        assert!(matches!(result, Err(ProductsError::BadId(_))));
        assert!(accepted.is_ok());
    }

    #[test]
    fn refuses_a_duplicate_id() {
        let both = r#"{"products": [
            {"id": "a", "name": "A", "summary": "s", "description": "d", "jira_projects": [{"project_key": "IMPL"}]},
            {"id": "a", "name": "B", "summary": "s", "description": "d", "jira_projects": [{"project_key": "FDP"}]}
        ]}"#;
        assert!(matches!(
            ProductCatalog::from_json(both),
            Err(ProductsError::DuplicateId(_))
        ));
    }

    #[test]
    fn refuses_a_bad_project_key_a_repeated_one_or_none() {
        assert!(matches!(
            with(|v| v.replace("IMPL", "impl")),
            Err(ProductsError::BadProjectKey { index: 0, .. })
        ));
        assert!(matches!(
            with(|v| v.replace(
                r#""jira_projects": [{"#,
                r#""jira_projects": [{"project_key": "IMPL"}, {"#
            )),
            Err(ProductsError::DuplicateProjectKey { .. })
        ));
        assert!(matches!(
            with(|v| {
                v.replace(r#""jira_projects": [{"#, r#""jira_projects": []"#)
                    .replace(r#""project_key": "IMPL"}]"#, "")
            }),
            Err(ProductsError::NoJiraProjects(_))
        ));
    }

    const CONTEXT: &str = r#""context": {"repo": "Health-RI/img2catalog", "paths": ["README.md", "docs/CHANGELOG.md"]},"#;

    fn with_context(context: &str) -> Result<ProductCatalog, ProductsError> {
        with(|v| {
            v.replace(
                r#""description": "d","#,
                &format!(r#""description": "d", {context}"#),
            )
        })
    }

    #[test]
    fn a_product_may_name_the_repository_files_it_is_described_by() {
        let catalog = with_context(CONTEXT).expect("valid");
        let repositories = &catalog.all()[0].repositories;
        assert_eq!(repositories.len(), 1);
        let source = &repositories[0].source;
        assert_eq!(source.repo.as_str(), "Health-RI/img2catalog");
        let paths: Vec<&str> = source.paths.iter().map(RepoPath::as_str).collect();
        assert_eq!(paths, ["README.md", "docs/CHANGELOG.md"]);
        assert!(
            ProductCatalog::from_json(VALID).expect("valid").all()[0]
                .repositories
                .is_empty()
        );
    }

    #[test]
    fn refuses_a_context_repository_that_is_not_owner_slash_name() {
        for repo in [
            "img2catalog",
            "a/b/c",
            "/b",
            "a/",
            "a/.hidden",
            "a b/c",
            "a/b?x=1",
        ] {
            let context = format!(r#""context": {{"repo": "{repo}", "paths": ["README.md"]}},"#);
            // Refused while the file is read, so no `RepoName` that is not one can exist.
            assert!(
                matches!(with_context(&context), Err(ProductsError::Parse(_))),
                "{repo}"
            );
        }
    }

    #[test]
    fn refuses_context_paths_that_could_leave_the_repository_or_change_the_request() {
        for path in [
            "",
            "/README.md",
            "../secret",
            "a/../b",
            "a//b",
            "./a",
            "a?x=1",
            "a b",
            "a#b",
        ] {
            let context = format!(r#""context": {{"repo": "o/r", "paths": ["{path}"]}},"#);
            assert!(
                matches!(with_context(&context), Err(ProductsError::Parse(_))),
                "{path:?}"
            );
        }
        assert!(matches!(
            with_context(r#""context": {"repo": "o/r", "paths": []},"#),
            Err(ProductsError::NoContextPaths(_))
        ));
    }

    const PROJECTS: &str = r#"{"projects": [{
        "id": "catalogue", "name": "Catalogue", "summary": "s", "description": "The data catalogue.",
        "jira_projects": [{"project_key": "CAT"}],
        "products": [
            {"id": "frontend", "name": "Frontend", "description": "The web interface.",
             "context": {"repo": "Org/catalogue-frontend", "paths": ["README.md"]}},
            {"id": "backend", "name": "Backend", "description": "The API.",
             "context": {"repo": "Org/catalogue-backend", "paths": ["README.md"]}}
        ]
    }], "products": [{
        "id": "tool", "name": "Tool", "summary": "s", "description": "A tool.",
        "context": {"repo": "Org/tool", "paths": ["README.md"]},
        "jira_projects": [{"project_key": "IMG"}]
    }]}"#;

    fn with_projects(edit: impl Fn(&str) -> String) -> Result<ProductCatalog, ProductsError> {
        ProductCatalog::from_json(&edit(PROJECTS))
    }

    #[test]
    fn a_project_holds_several_repositories_under_its_jira_projects_and_is_listed_before_products()
    {
        let catalog = ProductCatalog::from_json(PROJECTS).expect("valid");

        let ids: Vec<&str> = catalog.all().iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, ["catalogue", "tool"]);
        let project = catalog.get("catalogue").expect("found");
        assert_eq!(project.kind, ProductKind::Project);
        assert_eq!(project.project_keys().collect::<Vec<_>>(), ["CAT"]);
        let names: Vec<&str> = project
            .repositories
            .iter()
            .map(|repo| repo.source.repo.as_str())
            .collect();
        assert_eq!(names, ["Org/catalogue-frontend", "Org/catalogue-backend"]);
        let tool = catalog.get("tool").expect("found");
        assert_eq!(tool.kind, ProductKind::Product);
        assert_eq!(tool.repositories.len(), 1);
    }

    #[test]
    fn each_repository_is_stored_under_a_key_no_other_can_have() {
        let catalog = ProductCatalog::from_json(PROJECTS).expect("valid");

        let keys: Vec<&str> = catalog
            .all()
            .iter()
            .flat_map(|p| &p.repositories)
            .map(|repo| repo.key.as_str())
            .collect();
        // A product keeps its own id, so what was built for it before is still found.
        assert_eq!(keys, ["catalogue--frontend", "catalogue--backend", "tool"]);
    }

    #[test]
    fn only_a_repository_of_the_project_counts_as_one_and_case_does_not_matter() {
        let catalog = ProductCatalog::from_json(PROJECTS).expect("valid");
        let project = catalog.get("catalogue").expect("found");

        assert!(project.has_repository("Org/catalogue-frontend"));
        assert!(project.has_repository("org/CATALOGUE-backend"));
        assert!(!project.has_repository("Org/tool"));
        assert!(!project.has_repository("catalogue-frontend"));
    }

    #[test]
    fn a_project_and_a_product_cannot_share_an_id() {
        let result = with_projects(|v| v.replace(r#""id": "tool""#, r#""id": "catalogue""#));

        assert!(matches!(result, Err(ProductsError::DuplicateId(_))));
    }

    #[test]
    fn refuses_a_project_with_no_jira_project() {
        // Without one the project's tickets have nowhere to go; it is refused when the file is
        // read, not when the first ticket is made.
        let no_jira = r#"{"projects": [{"id": "p", "name": "P", "summary": "s", "description": "d",
            "products": [{"id": "r", "name": "R", "description": "d",
                          "context": {"repo": "o/r", "paths": ["README.md"]}}]}]}"#;
        let empty = with_projects(|v| v.replace(r#"[{"project_key": "CAT"}]"#, "[]"));

        assert!(matches!(empty, Err(ProductsError::NoJiraProjects(_))));
        assert!(matches!(
            ProductCatalog::from_json(no_jira),
            Err(ProductsError::Parse(_))
        ));
    }

    #[test]
    fn an_entry_can_list_several_jira_projects() {
        let several = with_projects(|v| {
            v.replace(
                r#""project_key": "IMG"}]"#,
                r#""project_key": "IMG"},
                   {"project_key": "IMPL"}]"#,
            )
        })
        .expect("valid");
        let tool = several.get("tool").expect("found");

        assert_eq!(tool.project_keys().collect::<Vec<_>>(), ["IMG", "IMPL"]);
    }

    #[test]
    fn text_longer_than_the_cap_is_refused_and_text_at_the_cap_is_kept() {
        let at_cap = "x".repeat(MAX_TEXT_CHARS);
        let over = "x".repeat(MAX_TEXT_CHARS + 1);

        assert!(with_projects(|v| v.replace("The data catalogue.", &at_cap)).is_ok());
        assert!(matches!(
            with_projects(|v| v.replace("The data catalogue.", &over)),
            Err(ProductsError::TextTooLong {
                part: TextPart::Description,
                ..
            })
        ));
        assert!(matches!(
            with_projects(|v| v.replace("The API.", &over)),
            Err(ProductsError::TextTooLong {
                part: TextPart::RepositoryDescription(1),
                ..
            })
        ));
    }

    #[test]
    fn refuses_a_project_with_no_repositories() {
        let result = with_projects(|v| {
            let start = v
                .find(
                    r#""products": [
            {"id": "frontend""#,
                )
                .expect("project's products");
            let end = v.find("]\n    }], ").expect("end of project");
            format!("{}\"products\": []{}", &v[..start], &v[end + 1..])
        });

        assert!(matches!(result, Err(ProductsError::NoRepositories(_))));
    }

    #[test]
    fn refuses_a_repository_of_a_project_that_is_not_owner_slash_name() {
        let result = with_projects(|v| v.replace("Org/catalogue-frontend", "catalogue-frontend"));

        assert!(matches!(result, Err(ProductsError::Parse(_))));
    }

    #[test]
    fn refuses_a_project_that_lists_the_same_repository_twice_whatever_its_case() {
        let result =
            with_projects(|v| v.replace("Org/catalogue-backend", "org/Catalogue-Frontend"));

        assert!(matches!(
            result,
            Err(ProductsError::DuplicateRepository { .. })
        ));
    }

    #[test]
    fn refuses_a_repository_id_that_is_not_a_slug_or_repeats_in_the_project() {
        let bad = with_projects(|v| v.replace(r#""id": "frontend""#, r#""id": "Front end""#));
        let again = with_projects(|v| v.replace(r#""id": "backend""#, r#""id": "frontend""#));

        assert!(matches!(bad, Err(ProductsError::BadId(_))));
        // Two repositories with one id would be stored in one place and overwrite each other.
        assert!(matches!(again, Err(ProductsError::DuplicateId(_))));
    }

    #[test]
    fn refuses_a_list_longer_than_the_bound_that_lets_it_be_returned_whole() {
        let entries: Vec<String> = (0..=MAX_PRODUCTS)
            .map(|n| {
                format!(
                    r#"{{"id": "p{n}", "name": "P{n}", "summary": "s", "description": "d",
                        "jira_projects": [{{"project_key": "IMPL"}}]}}"#
                )
            })
            .collect();
        let at_the_bound = format!(r#"{{"products": [{}]}}"#, entries[..MAX_PRODUCTS].join(","));
        let over = format!(r#"{{"products": [{}]}}"#, entries.join(","));

        assert!(ProductCatalog::from_json(&at_the_bound).is_ok());
        assert!(matches!(
            ProductCatalog::from_json(&over),
            Err(ProductsError::TooManyProducts)
        ));
    }

    #[test]
    fn refuses_a_project_with_more_repositories_than_one_budget_can_describe() {
        let repositories: Vec<String> = (0..=MAX_PROJECT_REPOSITORIES)
            .map(|n| {
                format!(
                    r#"{{"id": "r{n}", "name": "R{n}", "description": "d",
                        "context": {{"repo": "o/r{n}", "paths": ["README.md"]}}}}"#
                )
            })
            .collect();
        let file = format!(
            r#"{{"projects": [{{"id": "p", "name": "P", "summary": "s", "description": "d",
                "jira_projects": [{{"project_key": "CAT"}}],
                "products": [{}]}}]}}"#,
            repositories.join(",")
        );

        assert!(matches!(
            ProductCatalog::from_json(&file),
            Err(ProductsError::TooManyRepositories { .. })
        ));
    }

    #[test]
    fn a_repository_that_is_not_read_is_named_but_gives_the_assistant_nothing() {
        let named = r#""context": {"repo": "o/private", "read": false},"#;
        let catalog = with_context(named).expect("valid");
        let product = &catalog.all()[0];

        assert!(product.has_repository("o/private"));
        assert_eq!(product.read_repositories().count(), 0);
    }

    #[test]
    fn a_repository_that_is_not_read_cannot_also_list_files_or_a_source_digest() {
        let with_paths = r#""context": {"repo": "o/r", "read": false, "paths": ["README.md"]},"#;
        let with_digest = r#""context": {"repo": "o/r", "read": false, "source_digest": true},"#;

        for context in [with_paths, with_digest] {
            assert!(
                matches!(
                    with_context(context),
                    Err(ProductsError::UnreadRepositoryWithContent(_))
                ),
                "{context}"
            );
        }
    }

    #[test]
    fn a_repository_that_is_read_still_needs_its_paths() {
        assert!(matches!(
            with_context(r#""context": {"repo": "o/r"},"#),
            Err(ProductsError::NoContextPaths(_))
        ));
    }

    #[test]
    fn the_committed_products_file_is_valid() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("products.json");
        let text = std::fs::read_to_string(path).expect("the committed file is readable");
        let catalog = ProductCatalog::from_json(&text).expect("the committed file loads");
        assert!(!catalog.all().is_empty());
    }
}
