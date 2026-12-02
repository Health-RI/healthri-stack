//! A short map of a repository's source code, so the assistant knows what the code is about and
//! not only what the README says.
//!
//! It is built without a model, from two things: the repository's file tree (which folders hold
//! source, how much) and the source files themselves, of which only an outline is kept: what the
//! file says about itself in its first docstring or comment, and the names it defines. The result
//! is a few thousand characters of Markdown, cut to a budget.
//!
//! Everything here is a pure function of text, so it is tested without any network. Fetching is
//! `context`'s job.
//!
//! What it deliberately leaves out: tests, dependencies, build output, data and examples (by
//! folder name), files too large to be hand-written, and any language it has no outline for. The
//! outline is only as good as the repository's own docstrings and comments, and it reads source
//! as text, never running it.

use std::{
    collections::{BTreeMap, HashSet},
    ffi::OsStr,
    path::Path,
};

use serde::Deserialize;

/// The most source files whose outline is read for one repository.
pub const MAX_SOURCE_FILES: usize = 120;
/// A source file larger than this is skipped: it is more likely generated than written.
pub const MAX_SOURCE_BYTES: u64 = 60_000;
/// The most names listed for one file; the rest are counted.
const MAX_SYMBOLS: usize = 8;
const MAX_PURPOSE_CHARS: usize = 160;
/// How many folders deep the folder list goes.
const MAX_TREE_DEPTH: usize = 3;
/// The most folders listed.
const MAX_FOLDERS: usize = 60;
/// A folder with fewer source files than this is not listed on its own.
const MIN_FOLDER_FILES: usize = 3;
/// The most names of one kind (dependencies, commands) listed from a manifest.
const MAX_LISTED_NAMES: usize = 20;
const MAX_MANIFEST_CHARS: usize = 700;

const TREE_BLOB: &str = "blob";
const SOURCE_EXTENSIONS: [&str; 7] = ["py", "js", "mjs", "jsx", "ts", "tsx", "vue"];
/// Folders that do not hold the product's own source: dependencies, build output, tests, data and
/// samples. A name is matched against every folder on a file's path.
const SKIPPED_DIRS: [&str; 22] = [
    "node_modules",
    "dist",
    "build",
    "target",
    "vendor",
    ".git",
    ".github",
    ".idea",
    ".vscode",
    "__pycache__",
    "venv",
    ".venv",
    "tests",
    "test",
    "__tests__",
    "e2e",
    "fixtures",
    "examples",
    "inputs",
    "outputs",
    "public",
    "assets",
];
const MANIFESTS: [&str; 4] = [
    "pyproject.toml",
    "package.json",
    "action.yml",
    "action.yaml",
];
const HEADING: &str = "## Code map";
const INTRO: &str = "Generated from the repository's source files, not written by a person. \
A file's summary is its own first docstring or comment; names are what it defines.";
/// Room kept free at the end of the map for the line that counts the files left out, so that the
/// reader is always told when the list is not complete.
const OMITTED_NOTE_RESERVE: usize = 40;
const BARE_FILES_HEADING: &str = "### Other source files (no docstring or comment), by folder";
const PARTIAL_NOTE: &str =
    "The repository is too large for GitHub to list in full, so this map is partial.";

/// One entry of GitHub's `GET /repos/{owner}/{repo}/git/trees/{ref}?recursive=1` answer.
#[derive(Debug, Deserialize)]
pub struct TreeEntry {
    pub path: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub size: u64,
}

/// A repository's file tree.
#[derive(Debug, Deserialize)]
pub struct Tree {
    pub tree: Vec<TreeEntry>,
    /// GitHub cuts a very large tree short and says so.
    #[serde(default)]
    pub truncated: bool,
}

/// What a source file says about itself.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Outline {
    /// Its first docstring or leading comment line.
    pub purpose: Option<String>,
    /// The names it defines, at most [`MAX_SYMBOLS`].
    pub symbols: Vec<String>,
    /// How many more names there were.
    pub more: usize,
}

fn extension(path: &str) -> Option<&str> {
    Path::new(path).extension().and_then(OsStr::to_str)
}

fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(dir, _)| dir)
}

fn file_name(path: &str) -> &str {
    path.rsplit_once('/').map_or(path, |(_, name)| name)
}

fn is_test_file(name: &str) -> bool {
    name.starts_with("test_")
        || name.ends_with("_test.py")
        || name.contains(".test.")
        || name.contains(".spec.")
        || name == "conftest.py"
}

fn in_skipped_dir(path: &str) -> bool {
    parent(path)
        .split('/')
        .any(|dir| SKIPPED_DIRS.contains(&dir))
}

/// Whether an entry is a source file worth an outline.
fn is_source(entry: &TreeEntry) -> bool {
    entry.kind == TREE_BLOB
        && entry.size <= MAX_SOURCE_BYTES
        && extension(&entry.path).is_some_and(|ext| SOURCE_EXTENSIONS.contains(&ext))
        && !in_skipped_dir(&entry.path)
        && !is_test_file(file_name(&entry.path))
}

/// The source files to read, at most [`MAX_SOURCE_FILES`].
///
/// They are taken one folder at a time in turns, so that every folder is represented before any
/// folder gets a second file. A plain alphabetical cut would show `src/api` in full and never
/// reach `src/views`.
#[must_use]
pub fn source_files(tree: &Tree) -> Vec<&TreeEntry> {
    let mut by_folder: BTreeMap<&str, Vec<&TreeEntry>> = BTreeMap::new();
    for entry in tree.tree.iter().filter(|entry| is_source(entry)) {
        by_folder
            .entry(parent(&entry.path))
            .or_default()
            .push(entry);
    }
    let mut queues: Vec<_> = by_folder
        .into_values()
        .map(|mut files| {
            files.sort_by(|a, b| a.path.cmp(&b.path));
            files.into_iter()
        })
        .collect();
    let mut picked = Vec::new();
    while picked.len() < MAX_SOURCE_FILES {
        let before = picked.len();
        for queue in &mut queues {
            if picked.len() == MAX_SOURCE_FILES {
                break;
            }
            if let Some(entry) = queue.next() {
                picked.push(entry);
            }
        }
        if picked.len() == before {
            break;
        }
    }
    picked
}

/// The manifests in the repository's root: what the package is called and what it needs.
#[must_use]
pub fn manifest_paths(tree: &Tree) -> Vec<&str> {
    tree.tree
        .iter()
        .filter(|entry| entry.kind == TREE_BLOB && MANIFESTS.contains(&entry.path.as_str()))
        .map(|entry| entry.path.as_str())
        .collect()
}

fn truncate_chars(text: &str, max: usize) -> String {
    let mut shortened: String = text.chars().take(max).collect();
    if text.chars().count() > max {
        shortened.push('…');
    }
    shortened
}

/// The leading identifier of `text`: letters, digits, `_` and `$`.
fn identifier(text: &str) -> &str {
    let end = text
        .char_indices()
        .find(|(_, c)| !(c.is_alphanumeric() || *c == '_' || *c == '$'))
        .map_or(text.len(), |(index, _)| index);
    &text[..end]
}

fn finish(purpose: Option<String>, mut symbols: Vec<String>) -> Outline {
    // A name defined twice (an overload, a type and a value) is listed once.
    let mut seen = HashSet::new();
    symbols.retain(|name| seen.insert(name.clone()));
    let more = symbols.len().saturating_sub(MAX_SYMBOLS);
    symbols.truncate(MAX_SYMBOLS);
    Outline {
        purpose: purpose
            .map(|text| truncate_chars(text.trim(), MAX_PURPOSE_CHARS))
            .filter(|text| !text.is_empty()),
        symbols,
        more,
    }
}

/// What a source file says about itself. A language without an outline gives an empty one.
#[must_use]
pub fn outline(path: &str, text: &str) -> Outline {
    match extension(path) {
        Some("py") => python_outline(text),
        Some("vue") => {
            let script = vue_script(text);
            script_outline(&script, vue_component_name(&script))
        }
        Some("js" | "mjs" | "jsx" | "ts" | "tsx") => script_outline(text, None),
        _ => Outline::default(),
    }
}

/// The first line of a module docstring, when the file starts with one.
fn python_docstring(text: &str) -> Option<String> {
    let mut lines = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'));
    let first = lines.next()?;
    let rest = ["\"\"\"", "'''"]
        .iter()
        .find_map(|quotes| first.strip_prefix(quotes))?;
    let line = if rest.trim().is_empty() {
        lines.next()?
    } else {
        rest
    };
    Some(line.trim_end_matches(['"', '\'']).trim().to_owned())
}

fn python_outline(text: &str) -> Outline {
    let symbols = text
        .lines()
        // Only a definition at the left margin: methods and nested names are detail.
        .filter(|line| !line.starts_with(char::is_whitespace))
        .filter_map(|line| {
            let rest = line
                .strip_prefix("class ")
                .or_else(|| line.strip_prefix("async def "))
                .or_else(|| line.strip_prefix("def "))?;
            let name = identifier(rest);
            (!name.is_empty() && !name.starts_with('_')).then(|| name.to_owned())
        })
        .collect();
    finish(python_docstring(text), symbols)
}

/// The first line of a leading `//` or `/* */` comment.
fn leading_comment(text: &str) -> Option<String> {
    let mut lines = text.lines().map(str::trim).filter(|line| !line.is_empty());
    let first = lines.next()?;
    let content = if let Some(rest) = first.strip_prefix("//") {
        rest.to_owned()
    } else {
        let rest = first.strip_prefix("/*")?.trim_start_matches('*');
        let rest = rest.trim_end_matches("*/").trim();
        if rest.is_empty() {
            // A comment that opens on a line of its own continues on lines that start with `*`.
            // Without that check, an empty `/* */` would pass off the next line of code as text.
            lines.next()?.strip_prefix('*')?.trim().to_owned()
        } else {
            rest.to_owned()
        }
    };
    Some(content.trim_start_matches('/').trim().to_owned())
}

const DECLARATIONS: [&str; 8] = [
    "function ",
    "class ",
    "const ",
    "let ",
    "var ",
    "interface ",
    "type ",
    "enum ",
];

/// The text inside the `<script>` blocks of a single-file component, one after the other.
///
/// A `.vue` file starts with `<template>` as often as not, so its leading comment and its
/// `name:` are only meaningful in the script: elsewhere a `name: 'title'` is a form field or a
/// route record, not the component.
fn vue_script(text: &str) -> String {
    const OPEN: &str = "<script";
    const CLOSE: &str = "</script>";
    let mut script = String::new();
    let mut rest = text;
    while let Some(start) = rest.find(OPEN) {
        let after = &rest[start + OPEN.len()..];
        // `<scripts>` or `<script-x>` is some other element.
        let is_script_tag = after.starts_with(|c: char| c.is_whitespace() || c == '>');
        let Some(tag_end) = after.find('>').filter(|_| is_script_tag) else {
            rest = after;
            continue;
        };
        let body = &after[tag_end + 1..];
        let end = body.find(CLOSE).unwrap_or(body.len());
        script.push_str(&body[..end]);
        script.push('\n');
        rest = &body[end..];
    }
    script
}

/// The `name: 'DatasetList'` a component gives itself, taken only from the top level of its
/// `export default { ... }`, and only as a quoted string.
///
/// The nesting is followed by counting braces line by line, which is enough for the options
/// object of a component; a brace inside a string or comment can throw it off, and then the
/// component is simply listed without a name.
fn vue_component_name(script: &str) -> Option<String> {
    let mut depth = 0_usize;
    let mut inside_default = false;
    for line in script.lines().map(str::trim_start) {
        if !inside_default {
            let Some(rest) = line.strip_prefix("export default") else {
                continue;
            };
            // The opening brace is normally on this line; its options start one level down.
            depth = rest.matches('{').count();
            depth = depth.saturating_sub(rest.matches('}').count());
            inside_default = depth > 0;
            continue;
        }
        if depth == 1
            && let Some(name) = line.strip_prefix("name:").and_then(quoted_name)
        {
            return Some(name);
        }
        depth += line.matches('{').count();
        depth = depth.saturating_sub(line.matches('}').count());
        if depth == 0 {
            return None;
        }
    }
    None
}

/// The identifier in a quoted string at the start of `text` (after any spaces).
fn quoted_name(text: &str) -> Option<String> {
    let quoted = text.trim().strip_prefix(['\'', '"'])?;
    let name = identifier(quoted);
    (!name.is_empty()).then(|| name.to_owned())
}

/// What a JavaScript or TypeScript file, or the script of a component, says about itself.
/// `component_name` is a Vue component's own name, which comes first in its list.
fn script_outline(text: &str, component_name: Option<String>) -> Outline {
    let declared = text.lines().map(str::trim_start).filter_map(|line| {
        let rest = line.strip_prefix("export ")?;
        let rest = rest.strip_prefix("default ").unwrap_or(rest);
        let rest = rest.strip_prefix("async ").unwrap_or(rest);
        let rest = DECLARATIONS
            .iter()
            .find_map(|keyword| rest.strip_prefix(keyword))?;
        let name = identifier(rest);
        (!name.is_empty()).then(|| name.to_owned())
    });
    let symbols = component_name.into_iter().chain(declared).collect();
    finish(leading_comment(text), symbols)
}

/// `a, b, c` for the first [`MAX_LISTED_NAMES`] of `names`, saying how many were left out.
fn list_names<'a>(names: impl Iterator<Item = &'a str>) -> String {
    let all: Vec<&str> = names.collect();
    let shown = all
        .iter()
        .take(MAX_LISTED_NAMES)
        .copied()
        .collect::<Vec<_>>()
        .join(", ");
    match all.len().checked_sub(MAX_LISTED_NAMES) {
        Some(left) if left > 0 => format!("{shown} (+{left} more)"),
        _ => shown,
    }
}

/// The package name of a requirement such as `requests>=2.0; python_version < "3.12"`.
fn requirement_name(requirement: &str) -> &str {
    let end = requirement
        .find(|c: char| !(c.is_alphanumeric() || c == '-' || c == '_' || c == '.'))
        .unwrap_or(requirement.len());
    &requirement[..end]
}

fn pyproject_summary(text: &str) -> Option<String> {
    let table: toml::Table = toml::from_str(text).ok()?;
    let project = table.get("project")?.as_table()?;
    let mut parts = Vec::new();
    for (key, label) in [
        ("name", "name"),
        ("description", "description"),
        ("requires-python", "Python"),
    ] {
        if let Some(value) = project.get(key).and_then(toml::Value::as_str) {
            parts.push(format!("{label}: {value}"));
        }
    }
    if let Some(dependencies) = project.get("dependencies").and_then(toml::Value::as_array) {
        // A package can be listed twice, for two Python versions or two extras.
        let mut seen = HashSet::new();
        let names = list_names(
            dependencies
                .iter()
                .filter_map(toml::Value::as_str)
                .map(requirement_name)
                .filter(|name| seen.insert(*name)),
        );
        if !names.is_empty() {
            parts.push(format!("dependencies: {names}"));
        }
    }
    if let Some(scripts) = project.get("scripts").and_then(toml::Value::as_table) {
        let names = list_names(scripts.keys().map(String::as_str));
        if !names.is_empty() {
            parts.push(format!("commands: {names}"));
        }
    }
    (!parts.is_empty()).then(|| parts.join("; "))
}

fn package_json_summary(text: &str) -> Option<String> {
    let json: serde_json::Value = serde_json::from_str(text).ok()?;
    let mut parts = Vec::new();
    for key in ["name", "description"] {
        if let Some(value) = json.get(key).and_then(serde_json::Value::as_str) {
            parts.push(format!("{key}: {value}"));
        }
    }
    for key in ["scripts", "dependencies"] {
        if let Some(object) = json.get(key).and_then(serde_json::Value::as_object) {
            let names = list_names(object.keys().map(String::as_str));
            if !names.is_empty() {
                parts.push(format!("{key}: {names}"));
            }
        }
    }
    (!parts.is_empty()).then(|| parts.join("; "))
}

/// The name, description and inputs of a GitHub Action, read line by line: its few top-level keys
/// are all that is needed, which is not worth a YAML parser.
fn action_summary(text: &str) -> Option<String> {
    let mut parts = Vec::new();
    let mut inputs = Vec::new();
    let mut in_inputs = false;
    for line in text.lines() {
        if !line.starts_with(char::is_whitespace) && !line.trim().is_empty() {
            in_inputs = line.trim_end() == "inputs:";
            for key in ["name", "description"] {
                if let Some(value) = line.strip_prefix(key).and_then(|r| r.strip_prefix(':')) {
                    parts.push(format!("{key}: {}", value.trim().trim_matches(['\'', '"'])));
                }
            }
        } else if in_inputs
            && line.starts_with("  ")
            && !line.starts_with("   ")
            && line.trim_end().ends_with(':')
        {
            inputs.push(line.trim().trim_end_matches(':'));
        }
    }
    if !inputs.is_empty() {
        parts.push(format!("inputs: {}", list_names(inputs.into_iter())));
    }
    (!parts.is_empty()).then(|| parts.join("; "))
}

/// What a manifest says about the package: its name, description, requirements and commands.
/// `None` for a file that is not one of [`MANIFESTS`] or cannot be read as one.
#[must_use]
pub fn manifest_summary(path: &str, text: &str) -> Option<String> {
    let summary = match file_name(path) {
        "pyproject.toml" => pyproject_summary(text),
        "package.json" => package_json_summary(text),
        "action.yml" | "action.yaml" => action_summary(text),
        _ => None,
    }?;
    Some(truncate_chars(&summary, MAX_MANIFEST_CHARS))
}

/// The folders that hold source, with how many source files each holds, those in subfolders
/// included.
///
/// Folders go [`MAX_TREE_DEPTH`] levels deep, and one with fewer than [`MIN_FOLDER_FILES`] files is
/// left out: a client with a folder for every component would otherwise list sixty folders of one
/// file each. Its files still count in the folders above it.
#[must_use]
pub fn folder_summary(tree: &Tree) -> Vec<String> {
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for entry in tree.tree.iter().filter(|entry| is_source(entry)) {
        let parts: Vec<&str> = parent(&entry.path)
            .split('/')
            .filter(|part| !part.is_empty())
            .collect();
        if parts.is_empty() {
            *counts.entry(String::new()).or_default() += 1;
        }
        for depth in 1..=parts.len().min(MAX_TREE_DEPTH) {
            *counts.entry(parts[..depth].join("/")).or_default() += 1;
        }
    }
    counts
        .into_iter()
        .filter(|(_, count)| *count >= MIN_FOLDER_FILES)
        .take(MAX_FOLDERS)
        .map(|(folder, count)| {
            let name = if folder.is_empty() {
                "(root)".to_owned()
            } else {
                format!("{folder}/")
            };
            format!(
                "- {name}: {count} source file{}",
                if count == 1 { "" } else { "s" }
            )
        })
        .collect()
}

fn describe(path: &str, outline: &Outline) -> String {
    let mut parts = Vec::new();
    if let Some(purpose) = &outline.purpose {
        parts.push(format!("{}.", purpose.trim_end_matches('.')));
    }
    if !outline.symbols.is_empty() {
        let more = if outline.more > 0 {
            format!(" (+{} more)", outline.more)
        } else {
            String::new()
        };
        parts.push(format!("Defines {}{more}.", outline.symbols.join(", ")));
    }
    if parts.is_empty() {
        format!("- {path}")
    } else {
        format!("- {path}: {}", parts.join(" "))
    }
}

/// Whether a file has nothing to say about itself: no docstring or comment, and no names.
const fn is_bare(outline: &Outline) -> bool {
    outline.purpose.is_none() && outline.symbols.is_empty()
}

/// A file with nothing to say, as a folder and a name: its file name without the extension, or for
/// an `index` file the name of the folder that holds it (`views/Login/index.vue` is `Login`).
/// `None` for a file that tells nothing, an empty `__init__.py` or a tool's config file.
fn bare_entry(path: &str) -> Option<(&str, &str)> {
    let name = file_name(path);
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    let folder = parent(path);
    if stem == "__init__" || stem.ends_with(".config") {
        None
    } else if stem == "index" && !folder.is_empty() {
        Some((parent(folder), file_name(folder)))
    } else {
        Some((folder, stem))
    }
}

/// One line for each folder: the names of its files that have nothing to say about themselves,
/// which still tell what the product has (`Login`, `Schemas`, `ApiKeys`).
fn bare_lines<'a>(paths: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut by_folder: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for (folder, name) in paths.filter_map(bare_entry) {
        by_folder.entry(folder).or_default().push(name);
    }
    by_folder
        .into_iter()
        .map(|(folder, names)| {
            let folder = if folder.is_empty() {
                "(root)".to_owned()
            } else {
                format!("{folder}/")
            };
            format!("- {folder}: {}", names.join(", "))
        })
        .collect()
}

/// The map as Markdown, within `budget` characters. `None` when there is nothing to show.
///
/// The manifests and the folder list come first, as the cheapest way to see what the code is;
/// then a line for each file that has something to say, and last the files that have not, a line
/// for each folder, until the budget is used, with the number left out.
#[must_use]
pub fn render(
    manifests: &[(String, String)],
    tree: &Tree,
    outlines: &[(String, Outline)],
    budget: usize,
) -> Option<String> {
    let folders = folder_summary(tree);
    if manifests.is_empty() && folders.is_empty() && outlines.is_empty() {
        return None;
    }
    let mut blocks = vec![format!("{HEADING}\n\n{INTRO}")];
    if tree.truncated {
        blocks.push(PARTIAL_NOTE.to_owned());
    }
    if !manifests.is_empty() {
        let lines: Vec<String> = manifests
            .iter()
            .map(|(path, summary)| format!("- {path}: {summary}"))
            .collect();
        blocks.push(format!("### Packages\n\n{}", lines.join("\n")));
    }
    if !folders.is_empty() {
        blocks.push(format!("### Folders\n\n{}", folders.join("\n")));
    }
    let (described, bare): (Vec<_>, Vec<_>) =
        outlines.iter().partition(|(_, outline)| !is_bare(outline));
    let mut entries: Vec<String> = described
        .iter()
        .map(|(path, outline)| describe(path, outline))
        .collect();
    let first_bare = entries.len();
    entries.extend(bare_lines(bare.iter().map(|(path, _)| path.as_str())));
    if entries.is_empty() {
        return Some(fit(&blocks.join("\n\n"), budget));
    }
    let mut head = format!("{}\n\n", blocks.join("\n\n"));
    if first_bare > 0 {
        head.push_str("### Files\n\n");
    }
    let mut used = head.chars().count();
    let mut lines = Vec::new();
    for (index, entry) in entries.iter().enumerate() {
        let line = if index == first_bare {
            // The first line of the files that have nothing to say opens their own list.
            let gap = if first_bare > 0 { "\n" } else { "" };
            format!("{gap}{BARE_FILES_HEADING}\n\n{entry}")
        } else {
            entry.clone()
        };
        // One more for the line break after it.
        let cost = line.chars().count() + 1;
        if used + cost + OMITTED_NOTE_RESERVE > budget {
            break;
        }
        used += cost;
        lines.push(line);
    }
    if lines.len() < entries.len() {
        lines.push(format!(
            "- … {} more not shown",
            entries.len() - lines.len()
        ));
    }
    Some(fit(&format!("{head}{}", lines.join("\n")), budget))
}

/// `text` within `max` characters, the last of them `…` when something was cut.
fn fit(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_owned();
    }
    truncate_chars(text, max.saturating_sub(1))
}

#[cfg(test)]
// A failed unwrap or expect in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn entry(path: &str, size: u64) -> TreeEntry {
        TreeEntry {
            path: path.to_owned(),
            kind: TREE_BLOB.to_owned(),
            size,
        }
    }

    fn tree(paths: &[&str]) -> Tree {
        Tree {
            tree: paths.iter().map(|path| entry(path, 100)).collect(),
            truncated: false,
        }
    }

    fn picked(tree: &Tree) -> Vec<&str> {
        source_files(tree)
            .into_iter()
            .map(|entry| entry.path.as_str())
            .collect()
    }

    #[test]
    fn only_the_products_own_source_is_picked() {
        let tree = tree(&[
            "src/app/main.py",
            "src/app/test_main.py",
            "src/app/util.test.ts",
            "tests/test_all.py",
            "node_modules/lib/index.js",
            "outputs/generated/model.py",
            "docs/guide.md",
            "src/app/data.json",
            "src/ui/Page.vue",
        ]);
        assert_eq!(picked(&tree), ["src/app/main.py", "src/ui/Page.vue"]);
    }

    #[test]
    fn a_file_too_large_to_be_hand_written_is_skipped() {
        let mut tree = tree(&["a/small.py"]);
        tree.tree.push(entry("a/huge.py", MAX_SOURCE_BYTES + 1));
        assert_eq!(picked(&tree), ["a/small.py"]);
    }

    #[test]
    fn a_folder_that_is_not_a_blob_is_never_picked() {
        let mut tree = tree(&[]);
        tree.tree.push(TreeEntry {
            path: "src/pkg.py".to_owned(),
            kind: "tree".to_owned(),
            size: 0,
        });
        assert!(picked(&tree).is_empty());
    }

    #[test]
    fn the_cap_is_shared_between_folders_so_none_is_left_out() {
        let many: Vec<String> = (0..MAX_SOURCE_FILES + 20)
            .map(|n| format!("src/api/f{n:03}.js"))
            .collect();
        let mut paths: Vec<&str> = many.iter().map(String::as_str).collect();
        paths.push("src/views/Home.vue");
        let tree = tree(&paths);

        let chosen = picked(&tree);

        assert_eq!(chosen.len(), MAX_SOURCE_FILES);
        assert!(chosen.contains(&"src/views/Home.vue"));
        assert!(chosen.contains(&"src/api/f000.js"));
    }

    #[test]
    fn manifests_are_only_those_in_the_root() {
        let tree = tree(&[
            "pyproject.toml",
            "sub/package.json",
            "package.json",
            "README.md",
        ]);
        assert_eq!(manifest_paths(&tree), ["pyproject.toml", "package.json"]);
    }

    #[test]
    fn a_python_file_says_what_it_is_and_what_it_defines() {
        let text = "\"\"\"Reads a dataset out of XNAT.\n\nMore detail.\n\"\"\"\nimport os\n\n\
class Reader:\n    def read(self):\n        pass\n\ndef load(path):\n    pass\n\n\
async def fetch():\n    pass\n\ndef _private():\n    pass\n";
        let outline = outline("src/reader.py", text);
        assert_eq!(
            outline.purpose.as_deref(),
            Some("Reads a dataset out of XNAT.")
        );
        assert_eq!(outline.symbols, ["Reader", "load", "fetch"]);
        assert_eq!(outline.more, 0);
    }

    #[test]
    fn a_docstring_may_start_on_the_line_after_the_quotes() {
        let outline = outline(
            "a.py",
            "#!/usr/bin/env python\n\"\"\"\nConverts a file.\n\"\"\"\n",
        );
        assert_eq!(outline.purpose.as_deref(), Some("Converts a file."));
    }

    #[test]
    fn a_python_file_that_starts_with_code_has_no_purpose() {
        let outline = outline("a.py", "import os\n\"\"\"not a docstring\"\"\"\n");
        assert_eq!(outline.purpose, None);
    }

    #[test]
    fn names_beyond_the_limit_are_counted_not_listed() {
        let text = (0..MAX_SYMBOLS + 3)
            .map(|n| format!("def f{n}():\n    pass\n"))
            .collect::<Vec<_>>()
            .concat();
        let outline = outline("a.py", &text);
        assert_eq!(outline.symbols.len(), MAX_SYMBOLS);
        assert_eq!(outline.more, 3);
    }

    #[test]
    fn a_purpose_is_cut_to_a_line_of_sensible_length() {
        let long = "x".repeat(MAX_PURPOSE_CHARS * 2);
        let outline = outline("a.py", &format!("\"\"\"{long}\"\"\"\n"));
        let purpose = outline.purpose.expect("has one");
        assert_eq!(purpose.chars().count(), MAX_PURPOSE_CHARS + 1);
        assert!(purpose.ends_with('…'));
    }

    #[test]
    fn a_script_file_says_what_it_is_from_its_leading_comment_and_exports() {
        let text = "/**\n * Talks to the dataset API.\n */\nexport async function loadDatasets() {}\n\
export const BASE = 1;\nexport default class Client {}\nfunction internal() {}\n";
        let outline = outline("src/api/datasets.js", text);
        assert_eq!(
            outline.purpose.as_deref(),
            Some("Talks to the dataset API.")
        );
        assert_eq!(outline.symbols, ["loadDatasets", "BASE", "Client"]);
    }

    #[test]
    fn an_empty_block_comment_does_not_pass_the_next_line_of_code_off_as_its_text() {
        let outline = outline(
            "a.ts",
            "/* */\nimport _ from 'lodash';\nexport function f() {}\n",
        );
        assert_eq!(outline.purpose, None);
        let outline = super::outline("b.ts", "/*\nimport _ from 'lodash';\n*/\n");
        assert_eq!(outline.purpose, None);
    }

    #[test]
    fn a_line_comment_counts_as_a_leading_comment() {
        let outline = outline("a.ts", "// Formats dates.\nexport function fmt() {}\n");
        assert_eq!(outline.purpose.as_deref(), Some("Formats dates."));
    }

    #[test]
    fn a_vue_component_is_known_by_its_name() {
        let text = "<template><div/></template>\n<script>\nexport default {\n  name: 'DatasetList',\n};\n</script>\n";
        let outline = outline("src/views/DatasetList.vue", text);
        assert_eq!(outline.purpose, None);
        assert_eq!(outline.symbols, ["DatasetList"]);
    }

    #[test]
    fn a_vue_file_that_starts_with_its_template_still_gets_the_purpose_from_its_script() {
        let text = "<template>\n  <div>// not a purpose</div>\n</template>\n\n\
<script>\n// Lists the datasets of a catalog.\nexport default {\n  name: 'DatasetList',\n};\n</script>\n";
        let outline = outline("src/views/DatasetList.vue", text);
        assert_eq!(
            outline.purpose.as_deref(),
            Some("Lists the datasets of a catalog.")
        );
    }

    #[test]
    fn only_the_components_own_name_is_listed_not_a_name_field_elsewhere() {
        let text = "<template>\n  <form />\n</template>\n\
<script>\n\
const fields = [\n  { name: 'title' },\n];\n\
export default {\n  data() {\n    return { form: {\n      name: 'email',\n    } };\n  },\n  \
name: 'Login',\n  routes: [\n    { name: 'home' },\n  ],\n};\n</script>\n";
        assert_eq!(outline("Login.vue", text).symbols, ["Login"]);

        // `name:` in the template or in a nested object is never taken for the component.
        let no_name = "<template>\n  name: 'x'\n</template>\n\
<script>\nexport default {\n  data() {\n    return { name: 'title' };\n  },\n};\n</script>\n";
        assert!(outline("Form.vue", no_name).symbols.is_empty());
    }

    #[test]
    fn a_vue_file_without_a_script_block_gives_an_empty_outline() {
        assert_eq!(
            outline("A.vue", "<template><div name: 'x' /></template>"),
            Outline::default()
        );
    }

    #[test]
    fn a_language_without_an_outline_gives_an_empty_one() {
        assert_eq!(outline("main.rs", "pub fn main() {}"), Outline::default());
    }

    #[test]
    fn a_pyproject_gives_name_requirements_and_commands() {
        let text = "[project]\nname = \"img2catalog\"\ndescription = \"XNAT to FDP\"\n\
requires-python = \">=3.10\"\ndependencies = [\"requests>=2.0\", \"rdflib\", \"pydantic[email]>=2; python_version<'3.12'\"]\n\
[project.scripts]\nimg2catalog = \"img2catalog.cli:main\"\n";
        let summary = manifest_summary("pyproject.toml", text).expect("readable");
        assert_eq!(
            summary,
            "name: img2catalog; description: XNAT to FDP; Python: >=3.10; \
dependencies: requests, rdflib, pydantic; commands: img2catalog"
        );
    }

    #[test]
    fn a_package_json_gives_name_scripts_and_dependencies() {
        let text = r#"{"name":"fdp-client","description":"The client","scripts":{"build":"x","serve":"y"},"dependencies":{"vue":"2"}}"#;
        let summary = manifest_summary("package.json", text).expect("readable");
        assert_eq!(
            summary,
            "name: fdp-client; description: The client; scripts: build, serve; dependencies: vue"
        );
    }

    #[test]
    fn a_github_action_gives_name_description_and_inputs() {
        let text = "name: 'Metadata automation'\ndescription: Builds shapes\ninputs:\n  excel:\n    description: the file\n  output:\n    required: true\nruns:\n  using: docker\n  image: x\n";
        let summary = manifest_summary("action.yml", text).expect("readable");
        assert_eq!(
            summary,
            "name: Metadata automation; description: Builds shapes; inputs: excel, output"
        );
    }

    #[test]
    fn a_manifest_that_cannot_be_read_gives_nothing() {
        assert_eq!(
            manifest_summary("pyproject.toml", "this is not toml ["),
            None
        );
        assert_eq!(manifest_summary("package.json", "{nope"), None);
        assert_eq!(
            manifest_summary("pyproject.toml", "[tool.x]\na = 1\n"),
            None
        );
        assert_eq!(manifest_summary("Makefile", "all:"), None);
    }

    #[test]
    fn folders_are_listed_down_to_three_levels_counting_their_subfolders() {
        let tree = tree(&[
            "setup.py",
            "src/app/a.py",
            "src/app/b.py",
            "src/app/deep/er/c.py",
            "src/app/deep/er/d.py",
            "src/app/deep/er/e.py",
            "tests/test_x.py",
        ]);
        assert_eq!(
            folder_summary(&tree),
            [
                "- src/: 5 source files",
                "- src/app/: 5 source files",
                "- src/app/deep/: 3 source files",
            ]
        );
    }

    #[test]
    fn a_folder_of_one_or_two_files_is_not_a_line_of_its_own() {
        // A client with a folder for every component: sixty lines of one file say nothing.
        let paths: Vec<String> = (0..60)
            .map(|n| format!("src/components/C{n}/index.vue"))
            .collect();
        let paths: Vec<&str> = paths.iter().map(String::as_str).collect();

        assert_eq!(
            folder_summary(&tree(&paths)),
            [
                "- src/: 60 source files",
                "- src/components/: 60 source files"
            ]
        );
    }

    #[test]
    fn a_name_field_is_only_a_component_name_in_a_vue_file_and_when_quoted() {
        let typescript = "export interface Shape {\n  name: string;\n  label: string;\n}\n";
        assert_eq!(outline("a.ts", typescript).symbols, ["Shape"]);

        let vue = "<script>\nexport default {\n  name: 'Login',\n  props: { name: String },\n};\n</script>\n";
        assert_eq!(outline("Login.vue", vue).symbols, ["Login"]);
        assert!(
            outline("Other.vue", "<script>\n  name: string,\n</script>")
                .symbols
                .is_empty()
        );
    }

    #[test]
    fn a_name_defined_twice_is_listed_once() {
        let outline = outline("a.ts", "export type Id = string;\nexport const Id = 1;\n");
        assert_eq!(outline.symbols, ["Id"]);
    }

    #[test]
    fn a_dependency_listed_twice_is_named_once() {
        let text = "[project]\nname = \"x\"\ndependencies = [\"requests>=2; python_version<'3.9'\", \"requests>=3\", \"click\"]\n";
        let summary = manifest_summary("pyproject.toml", text).expect("readable");
        assert_eq!(summary, "name: x; dependencies: requests, click");
    }

    #[test]
    fn files_with_nothing_to_say_are_one_line_for_each_folder_by_name() {
        let tree = tree(&["a.py"]);
        let bare = Outline::default();
        let outlines = [
            ("src/views/Login/index.vue".to_owned(), Outline::default()),
            ("src/views/Schemas/index.vue".to_owned(), Outline::default()),
            ("src/views/Notes.vue".to_owned(), Outline::default()),
            ("src/__init__.py".to_owned(), Outline::default()),
            ("babel.config.js".to_owned(), bare),
            (
                "src/api.ts".to_owned(),
                Outline {
                    purpose: Some("Talks to the server".to_owned()),
                    symbols: vec![],
                    more: 0,
                },
            ),
        ];

        let map = render(&[], &tree, &outlines, 10_000).expect("has content");

        assert!(
            map.contains("### Files\n\n- src/api.ts: Talks to the server."),
            "{map}"
        );
        assert!(map.contains(BARE_FILES_HEADING));
        assert!(map.contains("- src/views/: Login, Schemas, Notes"), "{map}");
        assert!(!map.contains("__init__"));
        assert!(!map.contains("babel"));
        assert!(!map.contains("index.vue"));
    }

    #[test]
    fn when_no_file_has_anything_to_say_the_list_is_only_the_folder_lines() {
        let outlines = [("src/Login.vue".to_owned(), Outline::default())];
        let map = render(&[], &tree(&["a.py"]), &outlines, 10_000).expect("has content");
        assert!(!map.contains("### Files"));
        assert!(
            map.contains(&format!("{BARE_FILES_HEADING}\n\n- src/: Login")),
            "{map}"
        );
    }

    fn outlines(count: usize) -> Vec<(String, Outline)> {
        (0..count)
            .map(|n| {
                (
                    format!("src/m{n}.py"),
                    Outline {
                        purpose: Some(format!("Does thing {n}")),
                        symbols: vec!["run".to_owned()],
                        more: 0,
                    },
                )
            })
            .collect()
    }

    #[test]
    fn the_map_lists_packages_folders_and_files_in_that_order() {
        let tree = tree(&["src/m0.py", "src/m1.py", "src/m2.py"]);
        let manifests = [("pyproject.toml".to_owned(), "name: x".to_owned())];

        let map = render(&manifests, &tree, &outlines(1), 10_000).expect("has content");

        let packages = map.find("### Packages").expect("packages");
        let folders = map.find("### Folders").expect("folders");
        let files = map.find("### Files").expect("files");
        assert!(packages < folders && folders < files);
        assert!(map.contains("- src/m0.py: Does thing 0. Defines run."));
        assert!(map.starts_with("## Code map"));
    }

    #[test]
    fn the_map_stays_within_its_budget_and_counts_what_it_left_out() {
        let tree = tree(&[]);

        let map = render(&[], &tree, &outlines(50), 600).expect("has content");

        assert!(map.chars().count() <= 600, "{}", map.chars().count());
        assert!(map.contains("more not shown"));
        assert!(map.contains("src/m0.py"));
        assert!(!map.contains("src/m49.py"));
    }

    #[test]
    fn a_partial_tree_says_so() {
        let mut partial = tree(&["a.py", "b.py", "c.py"]);
        partial.truncated = true;
        let map = render(&[], &partial, &[], 10_000).expect("has content");
        assert!(map.contains(PARTIAL_NOTE));
    }

    #[test]
    fn a_repository_with_nothing_to_show_has_no_map() {
        assert_eq!(render(&[], &tree(&["README.md"]), &[], 10_000), None);
    }

    #[test]
    fn github_s_tree_answer_parses() {
        let json = r#"{"sha":"x","tree":[{"path":"a.py","type":"blob","size":3,"url":"u"},{"path":"src","type":"tree"}],"truncated":true}"#;
        let tree: Tree = serde_json::from_str(json).expect("parses");
        assert!(tree.truncated);
        assert_eq!(tree.tree.len(), 2);
        assert_eq!(tree.tree[0].size, 3);
        assert_eq!(tree.tree[1].size, 0);
    }
}
