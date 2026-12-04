//! The products a Product Owner can write tickets for, read once at startup from a committed
//! config file (`PRODUCTS_FILE`).
//!
//! A product names the Jira project its tickets go to, the board that project is shown on, and
//! which Jira issue type each ticket type maps to. A ticket type a project has no issue type for
//! (several projects have no Spike) is simply absent, and a draft of that type is refused.
//!
//! The file is a reviewed, committed part of the repository rather than an endpoint or Rust
//! constants: the Jira project and board differ between a sandbox and production, so they are
//! configuration, and a change goes through a pull request.

use std::{collections::HashSet, fs, path::Path};

use serde::Deserialize;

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
    #[error("the products file lists no products")]
    Empty,
    #[error("product id {0:?} is not a lowercase slug (letters, digits and single hyphens)")]
    BadId(String),
    #[error("product id {0:?} appears more than once")]
    DuplicateId(String),
    #[error("product {0:?} has an empty name")]
    EmptyName(String),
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
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProductsFile {
    products: Vec<Product>,
}

/// One product, as configured.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Product {
    pub id: String,
    pub name: String,
    /// A sentence or two the assistant reads as background for every draft.
    pub description: String,
    /// Where the assistant reads more about the product, when there is a repository for it.
    #[serde(default)]
    pub context: Option<ContextSource>,
    pub jira: JiraTarget,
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
    /// repository does not have (a changelog, say) is skipped.
    pub paths: Vec<RepoPath>,
    /// Whether to add a compressed outline of the repository's source code: the classes,
    /// signatures and docstrings of its source files, without the function bodies. Off unless
    /// asked for.
    #[serde(default)]
    pub source_digest: bool,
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
        validate(&file.products)?;
        Ok(Self {
            products: file.products,
        })
    }

    #[must_use]
    pub fn all(&self) -> &[Product] {
        &self.products
    }

    #[must_use]
    pub fn get(&self, id: &str) -> Option<&Product> {
        self.products.iter().find(|product| product.id == id)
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

fn validate_context(product: &Product) -> Result<(), ProductsError> {
    match &product.context {
        Some(source) if source.paths.is_empty() => {
            Err(ProductsError::NoContextPaths(product.id.clone()))
        }
        _ => Ok(()),
    }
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
        validate_context(product)?;
    }
    Ok(())
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    const VALID: &str = r#"{"products": [{
        "id": "img2catalog", "name": "img2catalog", "description": "d",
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
            {"id": "a", "name": "A", "description": "d", "jira": {"project_key": "IMPL", "board_id": 1, "issue_types": {"task": "Task"}}},
            {"id": "a", "name": "B", "description": "d", "jira": {"project_key": "FDP", "board_id": 2, "issue_types": {"task": "Task"}}}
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
        let source = catalog.all()[0].context.as_ref().expect("has context");
        assert_eq!(source.repo.as_str(), "Health-RI/img2catalog");
        let paths: Vec<&str> = source.paths.iter().map(RepoPath::as_str).collect();
        assert_eq!(paths, ["README.md", "docs/CHANGELOG.md"]);
        assert!(
            ProductCatalog::from_json(VALID).expect("valid").all()[0]
                .context
                .is_none()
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

    #[test]
    fn the_committed_products_file_is_valid() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("products.json");
        let catalog = ProductCatalog::load(&path).expect("the committed file loads");
        assert!(!catalog.all().is_empty());
    }
}
