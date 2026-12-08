//! The products and projects a Product Owner can write tickets for, read once at startup from a
//! committed config file (`PRODUCTS_FILE`).
//!
//! Two kinds are configured, and everywhere else they are one thing, a [`Product`]: what a ticket
//! is written for. A *product* is one GitHub repository with its own Jira project and board. A
//! *project* is one or more repositories that share one Jira project and board (the catalogue is
//! five): it holds its repositories as nested `products`, each with its own description and
//! context, and tickets go to the project, never to one of them. A story then says which of the
//! repositories it affects (`Affected Repositories`), and only those can be named.
//!
//! Either names the Jira project its tickets go to, the board that project is shown on, and which
//! Jira issue type each ticket type maps to. A ticket type a project has no issue type for
//! (several projects have no Spike) is simply absent, and a draft of that type is refused. A
//! project with no board is refused when the file is read, not when the first ticket is made.
//!
//! The file is a reviewed, committed part of the repository rather than an endpoint or Rust
//! constants: the Jira project and board differ between a sandbox and production, so they are
//! configuration, and a change goes through a pull request.

use std::{collections::HashSet, fs, path::Path};

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::templates::TicketType;

#[derive(Debug, thiserror::Error)]
pub enum ProductsError {
    #[error("could not read the products file {path}: {source}")]
    Read {
        path: String,
        source: std::io::Error,
    },
    #[error("the products file is not valid: {0}")]
    Parse(#[from] serde_json::Error),
    #[error("the products file lists no products or projects")]
    Empty,
    #[error("product id {0:?} is not a lowercase slug (letters, digits and single hyphens)")]
    BadId(String),
    #[error("product id {0:?} appears more than once")]
    DuplicateId(String),
    #[error("product {0:?} has an empty name")]
    EmptyName(String),
    #[error("product {0:?} has an empty summary")]
    EmptySummary(String),
    #[error("product {0:?} has a Jira project key that is not upper-case letters and digits")]
    BadProjectKey(String),
    #[error("product {0:?} has a Jira board id of zero")]
    BadBoardId(String),
    #[error("product {0:?} maps no ticket type to a Jira issue type")]
    NoIssueTypes(String),
    #[error("product {0:?} names an empty Jira issue type")]
    EmptyIssueType(String),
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
}

/// The most repositories one project may hold.
///
/// Its prompt background is one budget shared by all of them, so each repository's share shrinks
/// with every one added; past this a share is too small to say anything about a repository.
pub const MAX_PROJECT_REPOSITORIES: usize = 8;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProductsFile {
    #[serde(default)]
    projects: Vec<ProjectConfig>,
    #[serde(default)]
    products: Vec<ProductConfig>,
}

/// A product as written in the file: one repository (when it has one) and a Jira target.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProductConfig {
    id: String,
    name: String,
    summary: String,
    description: String,
    #[serde(default)]
    context: Option<ContextSource>,
    jira: JiraTarget,
}

/// A project as written in the file: a Jira target and the repositories it covers.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProjectConfig {
    id: String,
    name: String,
    summary: String,
    description: String,
    jira: JiraTarget,
    products: Vec<RepositoryConfig>,
}

/// One repository of a project, as written in the file.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RepositoryConfig {
    id: String,
    name: String,
    description: String,
    context: ContextSource,
}

/// Whether tickets are written for one repository or for several that share a Jira project.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ProductKind {
    /// One repository, its own Jira project and board.
    Product,
    /// One or more repositories under one Jira project and board.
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
    pub jira: JiraTarget,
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
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(try_from = "String")]
pub struct RepoName(String);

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
}

/// A path inside a repository.
///
/// It is checked when it is read: plain segments, never empty, never `.` or `..`, so joining it
/// onto a folder cannot leave that folder and putting it in an address cannot change what is
/// asked for.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(try_from = "String")]
pub struct RepoPath(String);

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
#[derive(Debug, Clone, Deserialize)]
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

/// Where a product's tickets go in Jira.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JiraTarget {
    pub project_key: String,
    /// The board is identified by id, never by name: two boards can share one.
    pub board_id: u64,
    pub issue_types: IssueTypeNames,
}

/// The Jira issue type name for each ticket type, where the project has one.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IssueTypeNames {
    spike: Option<String>,
    task: Option<String>,
    story: Option<String>,
    bug: Option<String>,
}

impl IssueTypeNames {
    /// The Jira issue type for a ticket type, or `None` when the project has no such type.
    #[must_use]
    pub fn for_type(&self, ticket_type: TicketType) -> Option<&str> {
        match ticket_type {
            TicketType::Spike => self.spike.as_deref(),
            TicketType::Task => self.task.as_deref(),
            TicketType::Story => self.story.as_deref(),
            TicketType::Bug => self.bug.as_deref(),
        }
    }

    /// The ticket types this project can take.
    #[must_use]
    pub fn supported(&self) -> Vec<TicketType> {
        TicketType::ALL
            .into_iter()
            .filter(|ticket_type| self.for_type(*ticket_type).is_some())
            .collect()
    }
}

/// Every configured product, validated.
#[derive(Debug, Clone)]
pub struct ProductCatalog {
    products: Vec<Product>,
}

impl ProductCatalog {
    /// Reads and validates the products file.
    ///
    /// # Errors
    ///
    /// When the file cannot be read, is not valid JSON of the expected shape, or breaks a rule
    /// in [`ProductsError`]. The server refuses to start on any of them.
    pub fn load(path: &Path) -> Result<Self, ProductsError> {
        let text = fs::read_to_string(path).map_err(|source| ProductsError::Read {
            path: path.display().to_string(),
            source,
        })?;
        Self::from_json(&text)
    }

    /// Parses and validates a products document.
    ///
    /// # Errors
    ///
    /// See [`ProductCatalog::load`].
    pub fn from_json(text: &str) -> Result<Self, ProductsError> {
        let file: ProductsFile = serde_json::from_str(text)?;
        let products = file
            .projects
            .into_iter()
            .map(Product::from)
            .chain(file.products.into_iter().map(Product::from))
            .collect::<Vec<_>>();
        validate(&products)?;
        Ok(Self { products })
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
            jira: config.jira,
        }
    }
}

impl From<ProjectConfig> for Product {
    fn from(config: ProjectConfig) -> Self {
        let repositories = config
            .products
            .into_iter()
            .map(|repo| Repository {
                key: format!("{}--{}", config.id, repo.id),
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
            jira: config.jira,
        }
    }
}

fn is_slug(id: &str) -> bool {
    !id.is_empty()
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
    for repo in &product.repositories {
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

fn validate(products: &[Product]) -> Result<(), ProductsError> {
    if products.is_empty() {
        return Err(ProductsError::Empty);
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
        if !is_project_key(&product.jira.project_key) {
            return Err(ProductsError::BadProjectKey(product.id.clone()));
        }
        if product.jira.board_id == 0 {
            return Err(ProductsError::BadBoardId(product.id.clone()));
        }
        let types = &product.jira.issue_types;
        if types.supported().is_empty() {
            return Err(ProductsError::NoIssueTypes(product.id.clone()));
        }
        let names = [&types.spike, &types.task, &types.story, &types.bug];
        if names
            .iter()
            .any(|name| name.as_deref().is_some_and(|n| n.trim().is_empty()))
        {
            return Err(ProductsError::EmptyIssueType(product.id.clone()));
        }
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
        "jira": {"project_key": "IMPL", "board_id": 41,
                 "issue_types": {"spike": "Spike", "task": "Task", "story": "Story", "bug": "Bug"}}
    }]}"#;

    fn with(edit: impl Fn(&str) -> String) -> Result<ProductCatalog, ProductsError> {
        ProductCatalog::from_json(&edit(VALID))
    }

    #[test]
    fn reads_a_valid_file() {
        let catalog = ProductCatalog::from_json(VALID).expect("valid");
        let product = catalog.get("img2catalog").expect("found");
        assert_eq!(product.jira.project_key, "IMPL");
        assert_eq!(product.jira.board_id, 41);
        assert_eq!(
            product.jira.issue_types.for_type(TicketType::Spike),
            Some("Spike")
        );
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
    fn a_missing_issue_type_means_that_ticket_type_is_unsupported() {
        let catalog = with(|v| v.replace(r#""spike": "Spike", "#, "")).expect("valid");
        let types = &catalog.all()[0].jira.issue_types;
        assert_eq!(types.for_type(TicketType::Spike), None);
        assert_eq!(
            types.supported(),
            vec![TicketType::Task, TicketType::Story, TicketType::Bug]
        );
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
    fn refuses_an_id_that_is_not_a_slug() {
        let result = with(|v| v.replace(r#""id": "img2catalog""#, r#""id": "Img 2""#));
        assert!(matches!(result, Err(ProductsError::BadId(_))));
    }

    #[test]
    fn refuses_a_duplicate_id() {
        let both = r#"{"products": [
            {"id": "a", "name": "A", "summary": "s", "description": "d", "jira": {"project_key": "IMPL", "board_id": 1, "issue_types": {"task": "Task"}}},
            {"id": "a", "name": "B", "summary": "s", "description": "d", "jira": {"project_key": "FDP", "board_id": 2, "issue_types": {"task": "Task"}}}
        ]}"#;
        assert!(matches!(
            ProductCatalog::from_json(both),
            Err(ProductsError::DuplicateId(_))
        ));
    }

    #[test]
    fn refuses_a_bad_project_key_board_or_issue_types() {
        assert!(matches!(
            with(|v| v.replace("IMPL", "impl")),
            Err(ProductsError::BadProjectKey(_))
        ));
        assert!(matches!(
            with(|v| v.replace(r#""board_id": 41"#, r#""board_id": 0"#)),
            Err(ProductsError::BadBoardId(_))
        ));
        assert!(matches!(
            with(|v| v.replace(
                r#""spike": "Spike", "task": "Task", "story": "Story", "bug": "Bug""#,
                ""
            )),
            Err(ProductsError::NoIssueTypes(_))
        ));
        assert!(matches!(
            with(|v| v.replace(r#""bug": "Bug""#, r#""bug": " ""#)),
            Err(ProductsError::EmptyIssueType(_))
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
        "jira": {"project_key": "CAT", "board_id": 110,
                 "issue_types": {"task": "Task", "story": "Story"}},
        "products": [
            {"id": "frontend", "name": "Frontend", "description": "The web interface.",
             "context": {"repo": "Org/catalogue-frontend", "paths": ["README.md"]}},
            {"id": "backend", "name": "Backend", "description": "The API.",
             "context": {"repo": "Org/catalogue-backend", "paths": ["README.md"]}}
        ]
    }], "products": [{
        "id": "tool", "name": "Tool", "summary": "s", "description": "A tool.",
        "context": {"repo": "Org/tool", "paths": ["README.md"]},
        "jira": {"project_key": "IMG", "board_id": 209, "issue_types": {"task": "Task"}}
    }]}"#;

    fn with_projects(edit: impl Fn(&str) -> String) -> Result<ProductCatalog, ProductsError> {
        ProductCatalog::from_json(&edit(PROJECTS))
    }

    #[test]
    fn a_project_holds_several_repositories_under_one_jira_board_and_is_listed_before_products() {
        let catalog = ProductCatalog::from_json(PROJECTS).expect("valid");

        let ids: Vec<&str> = catalog.all().iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, ["catalogue", "tool"]);
        let project = catalog.get("catalogue").expect("found");
        assert_eq!(project.kind, ProductKind::Project);
        assert_eq!(project.jira.project_key, "CAT");
        assert_eq!(project.jira.board_id, 110);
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
    fn refuses_a_project_with_no_jira_board() {
        // Without a board the project's tickets have nowhere to be shown; it is refused when the
        // file is read, not when the first ticket is made.
        let no_board = with_projects(|v| v.replace(r#""board_id": 110,"#, ""));
        let zero = with_projects(|v| v.replace(r#""board_id": 110"#, r#""board_id": 0"#));
        let no_jira = r#"{"projects": [{"id": "p", "name": "P", "summary": "s", "description": "d",
            "products": [{"id": "r", "name": "R", "description": "d",
                          "context": {"repo": "o/r", "paths": ["README.md"]}}]}]}"#;

        assert!(matches!(no_board, Err(ProductsError::Parse(_))));
        assert!(matches!(zero, Err(ProductsError::BadBoardId(_))));
        assert!(matches!(
            ProductCatalog::from_json(no_jira),
            Err(ProductsError::Parse(_))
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
                "jira": {{"project_key": "CAT", "board_id": 1, "issue_types": {{"task": "Task"}}}},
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
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("products.json");
        let catalog = ProductCatalog::load(&path).expect("the committed file loads");
        assert!(!catalog.all().is_empty());
    }
}
