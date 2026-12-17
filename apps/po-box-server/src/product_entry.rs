//! A product or project in the shape the edit screen works with, and how a change to one is
//! checked.
//!
//! [`ProductEntry`] is one entry of the products file, flattened into a single form-shaped record:
//! the same data, nothing added, so saving what was read changes nothing. Turning an entry back
//! into a [`Product`] does only what the file's own rules cannot see (the text of a repository
//! name and of a path, and which fields a product or a project takes); every other rule is the
//! one `products::validate` applies when the file is read at startup, so a change is held to
//! exactly the rules the server starts with. Whatever it refuses comes back as a
//! [`FieldProblem`]: the input it concerns, and what to do about it in words for someone who does
//! not know terms such as slug or Jira project key.

use std::hash::{DefaultHasher, Hash, Hasher};

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::products::{
    AllowedOwners, ContextSource, JiraTarget, MAX_ID_CHARS, MAX_PRODUCTS, MAX_PROJECT_REPOSITORIES,
    MAX_TEXT_CHARS, Product, ProductKind, ProductsError, REPOSITORY_KEY_SEPARATOR, RepoName,
    RepoPath, Repository, TextPart,
};

/// The names of the inputs a [`FieldProblem`] can point at. The client puts each message beside the
/// input of the same name.
pub mod field {
    /// A problem with the entry as a whole, or one that belongs to no single input.
    pub const WHOLE_ENTRY: &str = "";
    pub const ID: &str = "id";
    pub const NAME: &str = "name";
    pub const SUMMARY: &str = "summary";
    pub const DESCRIPTION: &str = "description";
    /// The list of Jira projects (boards) as a whole: none, or one listed twice.
    pub const JIRA_PROJECTS: &str = "jira_projects";
    pub const PROJECT_KEY: &str = "project_key";
    /// The list of repositories as a whole: how many, whether one repeats.
    pub const REPOSITORIES: &str = "repositories";

    pub const REPOSITORY_ID: &str = "id";
    pub const REPOSITORY_NAME: &str = "name";
    pub const REPOSITORY_DESCRIPTION: &str = "description";
    pub const REPOSITORY_REPO: &str = "repo";
    pub const REPOSITORY_PATHS: &str = "paths";

    /// One input of the Jira project at `index`: `jira_projects[1].project_key`.
    #[must_use]
    pub fn jira_project(index: usize, part: &str) -> String {
        format!("{JIRA_PROJECTS}[{index}].{part}")
    }

    /// One input of the repository at `index`: `repositories[1].repo`.
    #[must_use]
    pub fn repository(index: usize, part: &str) -> String {
        format!("{REPOSITORIES}[{index}].{part}")
    }
}

/// One input that has to change, and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct FieldProblem {
    /// The input: one of the names in [`field`].
    pub field: String,
    /// What is wrong and what to fill in instead.
    pub message: String,
}

impl FieldProblem {
    fn new(field: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            field: field.into(),
            message: message.into(),
        }
    }
}

/// A product or a project, as the edit screen reads and saves it.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ProductEntry {
    /// A short lowercase name without spaces, unique among all products and projects.
    pub id: String,
    pub name: String,
    /// One plain line saying what it is, for the menu.
    pub summary: String,
    /// The background the assistant reads for every draft.
    pub description: String,
    /// One repository, or a project of one or more.
    pub kind: ProductKind,
    /// The Jira projects its tickets can go to, at least one. The company calls them boards.
    pub jira_projects: Vec<JiraEntry>,
    /// The GitHub repositories it covers. A product has at most one.
    pub repositories: Vec<RepositoryEntry>,
}

/// One Jira project the tickets can go to. Which one a ticket goes to is decided by its epic.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct JiraEntry {
    /// The short upper-case code of the Jira project, such as `IMPL`.
    pub project_key: String,
}

/// One GitHub repository and what is read from it.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RepositoryEntry {
    /// Its short lowercase name within the project. Only a project's repositories have one; a
    /// product is its one repository and shares the product's own id, name and description.
    pub id: Option<String>,
    /// What it is called. Only a project's repositories have one.
    pub name: Option<String>,
    /// What the assistant is told about it. Only a project's repositories have one.
    pub description: Option<String>,
    /// `owner/name` on GitHub.
    pub repo: String,
    /// The files read from it, in the order the assistant gets them.
    pub paths: Vec<String>,
    /// Whether to add a compressed outline of its source code.
    pub source_digest: bool,
    /// Whether it is read at all. Off only names it.
    pub read: bool,
}

impl ProductEntry {
    /// A short fingerprint of what the entry says, so that a change made from an out-of-date copy
    /// can be told from one made from the current copy: the same content always has the same
    /// revision, any difference changes it.
    ///
    /// The hash is `DefaultHasher` with its fixed keys, so a restart of the same build gives the
    /// same revisions, but the standard library does not promise that across Rust versions, so it
    /// is not stored or relied on beyond a screen's own round trip: a screen left open over a
    /// deploy that changes the hash is told its copy is out of date, which is the safe answer.
    /// Because it is a hash of the content, an entry changed from A to B and back to A has A's
    /// revision again, which lets a copy of A through: harmless, as it then equals the current one.
    #[must_use]
    pub fn revision(&self) -> String {
        let mut hasher = DefaultHasher::new();
        self.hash(&mut hasher);
        format!("{:016x}", hasher.finish())
    }
}

/// A [`ProductEntry`] as the server sends it: with its revision, which the screen sends back as
/// `If-Match` when it replaces or removes the entry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct StoredEntry {
    /// What the entry looked like when it was read: see [`ProductEntry::revision`].
    pub revision: String,
    #[serde(flatten)]
    pub entry: ProductEntry,
}

impl From<&Product> for StoredEntry {
    fn from(product: &Product) -> Self {
        let entry = ProductEntry::from(product);
        Self {
            revision: entry.revision(),
            entry,
        }
    }
}

impl From<&Product> for ProductEntry {
    fn from(product: &Product) -> Self {
        let own = product.kind == ProductKind::Project;
        Self {
            id: product.id.clone(),
            name: product.name.clone(),
            summary: product.summary.clone(),
            description: product.description.clone(),
            kind: product.kind,
            jira_projects: product.jira_projects.iter().map(JiraEntry::from).collect(),
            repositories: product
                .repositories
                .iter()
                .map(|repo| RepositoryEntry {
                    id: own.then(|| repo.id.clone()),
                    name: own.then(|| repo.name.clone()),
                    description: own.then(|| repo.description.clone()),
                    repo: repo.source.repo.as_str().to_owned(),
                    paths: repo
                        .source
                        .paths
                        .iter()
                        .map(|path| path.as_str().to_owned())
                        .collect(),
                    source_digest: repo.source.source_digest,
                    read: repo.source.read,
                })
                .collect(),
        }
    }
}

impl From<&JiraTarget> for JiraEntry {
    fn from(target: &JiraTarget) -> Self {
        Self {
            project_key: target.project_key.clone(),
        }
    }
}

impl From<JiraEntry> for JiraTarget {
    fn from(entry: JiraEntry) -> Self {
        Self {
            project_key: trimmed(&entry.project_key),
        }
    }
}

/// Text from an input with the spaces around it dropped.
fn trimmed(text: &str) -> String {
    text.trim().to_owned()
}

impl ProductEntry {
    /// The product or project this describes.
    ///
    /// # Errors
    ///
    /// Every input whose text cannot be a repository name or a path, and every field a product or
    /// a project does not take. The rules of the file itself are checked afterwards, on the
    /// catalog the product goes into (see [`problem_for`]).
    pub fn into_product(self) -> Result<Product, Vec<FieldProblem>> {
        let mut problems = Vec::new();
        let is_project = self.kind == ProductKind::Project;

        if !is_project && self.repositories.len() > 1 {
            problems.push(FieldProblem::new(
                field::REPOSITORIES,
                "A repository holds one GitHub repository. To list several, make it a project.",
            ));
        }

        let mut repositories = Vec::new();
        for (index, entry) in self.repositories.iter().enumerate() {
            match repository(&self, index, entry) {
                Ok(repo) => repositories.push(repo),
                Err(found) => problems.extend(found),
            }
        }
        if !problems.is_empty() {
            return Err(problems);
        }

        Ok(Product {
            summary: trimmed(&self.summary),
            name: trimmed(&self.name),
            // The assistant reads this as written: only the spaces around it go.
            description: trimmed(&self.description),
            kind: self.kind,
            repositories,
            id: trimmed(&self.id),
            jira_projects: self
                .jira_projects
                .into_iter()
                .map(JiraTarget::from)
                .collect(),
        })
    }
}

/// The repository of `owner` at `index`, or what is wrong with it.
fn repository(
    owner: &ProductEntry,
    index: usize,
    entry: &RepositoryEntry,
) -> Result<Repository, Vec<FieldProblem>> {
    let product_id = trimmed(&owner.id);
    let is_project = owner.kind == ProductKind::Project;
    let mut problems = Vec::new();
    let repo = RepoName::try_from(trimmed(&entry.repo))
        .map_err(|_| {
            problems.push(FieldProblem::new(
                field::repository(index, field::REPOSITORY_REPO),
                format!(
                    "{:?} is not a GitHub repository written owner/name, such as Health-RI/my-repo.",
                    entry.repo
                ),
            ));
        })
        .ok();
    let mut paths = Vec::new();
    for path in &entry.paths {
        match RepoPath::try_from(trimmed(path)) {
            Ok(path) => paths.push(path),
            Err(_) => problems.push(FieldProblem::new(
                field::repository(index, field::REPOSITORY_PATHS),
                format!(
                    "{path:?} is not a plain path inside the repository, such as docs/README.md."
                ),
            )),
        }
    }

    // A product is its one repository, so it has no id, name or description of its own to give:
    // it is known by the product's.
    let (id, name, description) = if is_project {
        let mut part = |value: &Option<String>, input: &str, what: &str| {
            value.clone().unwrap_or_else(|| {
                problems.push(FieldProblem::new(
                    field::repository(index, input),
                    format!("Every repository in a project needs {what}."),
                ));
                String::new()
            })
        };
        (
            part(&entry.id, field::REPOSITORY_ID, "an id"),
            part(&entry.name, field::REPOSITORY_NAME, "a name"),
            part(
                &entry.description,
                field::REPOSITORY_DESCRIPTION,
                "a description",
            ),
        )
    } else {
        if entry.id.is_some() || entry.name.is_some() || entry.description.is_some() {
            problems.push(FieldProblem::new(
                field::repository(index, field::REPOSITORY_ID),
                "A repository has no id, name or description for its GitHub repository: \
                 it uses its own.",
            ));
        }
        (
            product_id.clone(),
            owner.name.clone(),
            owner.description.clone(),
        )
    };

    let Some(repo) = repo.filter(|_| problems.is_empty()) else {
        return Err(problems);
    };
    let id = trimmed(&id);
    let key = if is_project {
        format!("{product_id}{REPOSITORY_KEY_SEPARATOR}{id}")
    } else {
        id.clone()
    };
    Ok(Repository {
        id,
        key,
        name: trimmed(&name),
        description: trimmed(&description),
        source: ContextSource {
            repo,
            paths,
            source_digest: entry.source_digest,
            read: entry.read,
        },
    })
}

/// The problem of a text over [`MAX_TEXT_CHARS`], beside the input that holds it.
fn too_long(part: TextPart) -> FieldProblem {
    let input = match part {
        TextPart::Name => field::NAME.to_owned(),
        TextPart::Summary => field::SUMMARY.to_owned(),
        TextPart::Description => field::DESCRIPTION.to_owned(),
        TextPart::RepositoryName(index) => field::repository(index, field::REPOSITORY_NAME),
        TextPart::RepositoryDescription(index) => {
            field::repository(index, field::REPOSITORY_DESCRIPTION)
        }
    };
    FieldProblem::new(
        input,
        format!("Keep it to {MAX_TEXT_CHARS} characters or fewer."),
    )
}

/// The input a refusal from the file's own rules concerns, worded for the person editing.
///
/// `entry` is what was being saved, to find which repository a refusal names.
#[must_use]
pub fn problem_for(
    error: &ProductsError,
    entry: &ProductEntry,
    owners: &AllowedOwners,
) -> FieldProblem {
    // A repository's key holds the separator and a product's id never can, so it tells whose
    // name or id a refusal is about.
    let of_repository = |key: &str| key.contains(REPOSITORY_KEY_SEPARATOR);
    match error {
        ProductsError::TooManyProducts => FieldProblem::new(
            field::WHOLE_ENTRY,
            format!(
                "PO Box lists at most {MAX_PRODUCTS} products and projects, and that many are \
                 listed already. Remove one before adding another."
            ),
        ),
        ProductsError::BadId(key) if of_repository(key) => FieldProblem::new(
            field::REPOSITORIES,
            "A repository's id is a short lowercase name without spaces, such as web-app.",
        ),
        ProductsError::BadId(_) => FieldProblem::new(
            field::ID,
            format!(
                "The id is a short lowercase name without spaces, made of letters, digits and single \
                 hyphens, at most {MAX_ID_CHARS} characters long, such as my-product."
            ),
        ),
        ProductsError::DuplicateId(key) if of_repository(key) => FieldProblem::new(
            field::REPOSITORIES,
            "Two repositories of this project have the same id.",
        ),
        ProductsError::DuplicateId(id) => FieldProblem::new(
            field::ID,
            format!("Another product or project already has the id {id}. Choose another."),
        ),
        ProductsError::EmptyName(key) if of_repository(key) => FieldProblem::new(
            field::REPOSITORIES,
            "Every repository in a project needs a name.",
        ),
        ProductsError::EmptyName(_) => FieldProblem::new(field::NAME, "Give it a name."),
        ProductsError::EmptySummary(_) => FieldProblem::new(
            field::SUMMARY,
            "Give a short summary: one plain line saying what it is.",
        ),
        ProductsError::BadProjectKey { index, .. } => FieldProblem::new(
            field::jira_project(*index, field::PROJECT_KEY),
            "The Jira project key is the short upper-case code of the Jira project, such as \
             IMPL: capital letters and digits, starting with a letter.",
        ),
        ProductsError::NoJiraProjects(_) => FieldProblem::new(
            field::JIRA_PROJECTS,
            "Add at least one board: the Jira project its tickets go to.",
        ),
        ProductsError::DuplicateProjectKey { project_key, .. } => FieldProblem::new(
            field::JIRA_PROJECTS,
            format!("The board {project_key} is listed more than once."),
        ),
        ProductsError::TextTooLong { part, .. } => too_long(*part),
        ProductsError::NoContextPaths(_) => FieldProblem::new(
            field::REPOSITORIES,
            "A repository that is read needs at least one path to read, such as README.md.",
        ),
        ProductsError::NoRepositories(_) => FieldProblem::new(
            field::REPOSITORIES,
            "A project needs at least one repository.",
        ),
        ProductsError::TooManyRepositories { .. } => FieldProblem::new(
            field::REPOSITORIES,
            format!("A project can hold at most {MAX_PROJECT_REPOSITORIES} repositories."),
        ),
        ProductsError::DuplicateRepository { repo, .. } => FieldProblem::new(
            field::REPOSITORIES,
            format!("The repository {repo} is listed more than once."),
        ),
        ProductsError::UnreadRepositoryWithContent(_) => FieldProblem::new(
            field::REPOSITORIES,
            "A repository that is not read can list no paths and no source digest.",
        ),
        ProductsError::OwnerNotAllowed { repo, .. } => {
            // The input of the repository named, when it can be found among those sent.
            let input = entry
                .repositories
                .iter()
                .position(|candidate| candidate.repo.trim().eq_ignore_ascii_case(repo))
                .map_or_else(
                    || field::REPOSITORIES.to_owned(),
                    |index| field::repository(index, field::REPOSITORY_REPO),
                );
            FieldProblem::new(
                input,
                format!(
                    "{repo} is not in an allowed GitHub organisation. Allowed: {}.",
                    owners.names().join(", ")
                ),
            )
        }
        // A parse failure cannot come out of a single change.
        ProductsError::Parse(_) => FieldProblem::new(field::WHOLE_ENTRY, error.to_string()),
    }
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;
    use crate::products::ProductCatalog;

    const FILE: &str = r#"{
      "projects": [{
        "id": "catalogue", "name": "Catalogue", "summary": "The data catalogue.",
        "description": "A CKAN catalogue.",
        "jira_projects": [{"project_key": "CAT"}],
        "products": [
          {"id": "frontend", "name": "Frontend", "description": "The web app.",
           "context": {"repo": "Health-RI/catalogue-frontend", "paths": ["README.md"],
                       "source_digest": true}},
          {"id": "private", "name": "Private", "description": "Not read.",
           "context": {"repo": "Health-RI/catalogue-private", "read": false}}]
      }],
      "products": [{
        "id": "tool", "name": "Tool", "summary": "A tool.", "description": "It does things.",
        "context": {"repo": "FairDataTeam/tool", "paths": ["README.md", "docs/guide.md"]},
        "jira_projects": [{"project_key": "IMG"}]
      }]
    }"#;

    fn owners() -> AllowedOwners {
        AllowedOwners::new(["Health-RI", "FairDataTeam"].map(str::to_owned)).expect("owners")
    }

    fn entries() -> Vec<ProductEntry> {
        ProductCatalog::from_json(FILE)
            .expect("valid")
            .all()
            .iter()
            .map(ProductEntry::from)
            .collect()
    }

    fn project() -> ProductEntry {
        entries().remove(0)
    }

    fn product() -> ProductEntry {
        entries().remove(1)
    }

    /// What saving `entry` as a new entry of the catalogue says is wrong with it, if anything.
    fn refusal(entry: &ProductEntry) -> Option<FieldProblem> {
        let mut products = ProductCatalog::from_json(FILE)
            .expect("valid")
            .all()
            .to_vec();
        let built = match entry.clone().into_product() {
            Ok(product) => product,
            Err(problems) => return problems.into_iter().next(),
        };
        products.push(built);
        match ProductCatalog::from_products(products) {
            Err(error) => Some(problem_for(&error, entry, &owners())),
            Ok(catalog) => catalog
                .check_owners(&owners())
                .err()
                .map(|error| problem_for(&error, entry, &owners())),
        }
    }

    #[test]
    fn reading_a_product_and_building_it_back_changes_nothing() {
        for entry in entries() {
            let rebuilt = entry.clone().into_product().expect("builds");
            assert_eq!(ProductEntry::from(&rebuilt), entry);
        }
    }

    #[test]
    fn a_project_entry_carries_each_repositorys_own_id_name_and_description_and_a_product_does_not()
    {
        let project = project();
        assert_eq!(project.repositories[0].id.as_deref(), Some("frontend"));
        assert_eq!(project.repositories[0].name.as_deref(), Some("Frontend"));
        assert_eq!(
            project.repositories[0].description.as_deref(),
            Some("The web app.")
        );
        assert!(!project.repositories[1].read);

        let product = product();
        assert_eq!(product.repositories[0].id, None);
        assert_eq!(product.repositories[0].name, None);
        assert_eq!(product.repositories[0].description, None);
    }

    #[test]
    fn a_new_entry_with_a_taken_id_is_refused_naming_the_id() {
        let mut entry = product();
        entry.id = "catalogue".to_owned();

        let problem = refusal(&entry).expect("refused");

        assert_eq!(problem.field, field::ID);
        assert!(problem.message.contains("catalogue"));
    }

    #[test]
    fn an_id_that_is_not_a_slug_is_refused_naming_the_id() {
        let mut entry = product();
        entry.id = "My Product".to_owned();

        assert_eq!(refusal(&entry).expect("refused").field, field::ID);
    }

    #[test]
    fn a_repository_that_is_not_owner_slash_name_is_refused_naming_that_repository() {
        let mut entry = project();
        entry.id = "other".to_owned();
        entry.repositories[1].repo = "just-a-name".to_owned();

        let problem = refusal(&entry).expect("refused");

        assert_eq!(problem.field, "repositories[1].repo");
    }

    #[test]
    fn a_repository_outside_the_allowed_organisations_is_refused_naming_that_repository() {
        let mut entry = project();
        entry.id = "other".to_owned();
        entry.repositories[0].repo = "SomeoneElse/frontend".to_owned();

        let problem = refusal(&entry).expect("refused");

        assert_eq!(problem.field, "repositories[0].repo");
        assert!(problem.message.contains("Health-RI, FairDataTeam"));
    }

    #[test]
    fn the_organisation_is_compared_without_regard_to_case() {
        let mut entry = product();
        entry.id = "other".to_owned();
        entry.repositories[0].repo = "health-ri/tool".to_owned();

        assert_eq!(refusal(&entry), None);
    }

    #[test]
    fn a_path_that_climbs_out_of_the_repository_is_refused_naming_the_paths() {
        let mut entry = product();
        entry.id = "other".to_owned();
        entry.repositories[0].paths = vec!["../secrets".to_owned()];

        assert_eq!(
            refusal(&entry).expect("refused").field,
            "repositories[0].paths"
        );
    }

    #[test]
    fn a_jira_project_key_that_is_not_upper_case_letters_and_digits_is_refused_naming_it() {
        let mut entry = product();
        entry.id = "other".to_owned();
        entry.jira_projects[0].project_key = "cat".to_owned();

        assert_eq!(
            refusal(&entry).expect("refused").field,
            "jira_projects[0].project_key"
        );
    }

    #[test]
    fn no_board_and_a_repeated_board_are_refused_naming_the_boards() {
        let mut none = product();
        none.id = "other".to_owned();
        none.jira_projects.clear();
        assert_eq!(refusal(&none).expect("refused").field, field::JIRA_PROJECTS);

        let mut repeated = product();
        repeated.id = "other".to_owned();
        repeated
            .jira_projects
            .push(repeated.jira_projects[0].clone());
        assert_eq!(
            refusal(&repeated).expect("refused").field,
            field::JIRA_PROJECTS
        );
    }

    #[test]
    fn the_second_board_can_be_another_jira_project_and_its_problem_names_its_position() {
        let mut entry = product();
        entry.id = "other".to_owned();
        let mut second = entry.jira_projects[0].clone();
        second.project_key = "IMPL".to_owned();
        entry.jira_projects.push(second);
        assert_eq!(refusal(&entry), None);

        entry.jira_projects[1].project_key = "impl".to_owned();
        assert_eq!(
            refusal(&entry).expect("refused").field,
            "jira_projects[1].project_key"
        );
    }

    #[test]
    fn text_over_the_cap_is_refused_naming_the_input() {
        let over = "x".repeat(MAX_TEXT_CHARS + 1);
        let mut entry = project();
        entry.id = "other".to_owned();
        entry.description.clone_from(&over);
        assert_eq!(refusal(&entry).expect("refused").field, field::DESCRIPTION);

        let mut entry = project();
        entry.id = "other".to_owned();
        entry.repositories[0].description = Some(over);
        assert_eq!(
            refusal(&entry).expect("refused").field,
            "repositories[0].description"
        );
    }

    #[test]
    fn a_project_with_no_repositories_is_refused_naming_the_repositories() {
        let mut entry = project();
        entry.id = "other".to_owned();
        entry.repositories.clear();

        assert_eq!(refusal(&entry).expect("refused").field, field::REPOSITORIES);
    }

    #[test]
    fn a_product_with_several_repositories_is_refused_naming_the_repositories() {
        let mut entry = product();
        entry.id = "other".to_owned();
        entry.repositories.push(entry.repositories[0].clone());

        assert_eq!(refusal(&entry).expect("refused").field, field::REPOSITORIES);
    }

    #[test]
    fn a_repository_listed_twice_in_a_project_is_refused_naming_the_repositories() {
        let mut entry = project();
        entry.id = "other".to_owned();
        entry.repositories[1].repo = "health-ri/CATALOGUE-frontend".to_owned();
        entry.repositories[1].read = true;
        entry.repositories[1].paths = vec!["README.md".to_owned()];

        assert_eq!(refusal(&entry).expect("refused").field, field::REPOSITORIES);
    }

    #[test]
    fn a_projects_repository_without_its_own_name_is_refused_and_a_products_with_one_too() {
        let mut project = project();
        project.id = "other".to_owned();
        project.repositories[0].name = None;
        assert_eq!(
            refusal(&project).expect("refused").field,
            "repositories[0].name"
        );

        let mut product = product();
        product.id = "other".to_owned();
        product.repositories[0].name = Some("Not allowed".to_owned());
        assert_eq!(
            refusal(&product).expect("refused").field,
            "repositories[0].id"
        );
    }

    #[test]
    fn the_text_of_every_input_is_trimmed() {
        let mut entry = product();
        entry.id = " spaced ".to_owned();
        entry.name = "  Spaced  ".to_owned();
        entry.jira_projects[0].project_key = " IMG ".to_owned();
        entry.repositories[0].repo = " FairDataTeam/tool ".to_owned();

        let built = entry.into_product().expect("builds");

        assert_eq!(built.id, "spaced");
        assert_eq!(built.name, "Spaced");
        assert_eq!(built.jira_projects[0].project_key, "IMG");
        assert_eq!(
            built.repositories[0].source.repo.as_str(),
            "FairDataTeam/tool"
        );
    }

    #[test]
    fn an_entry_with_a_field_the_file_does_not_have_is_not_read() {
        let mut value = serde_json::to_value(product()).expect("serialises");
        value["board_id"] = 41.into(); // the old field no longer exists

        assert!(serde_json::from_value::<ProductEntry>(value).is_err());
    }
}
