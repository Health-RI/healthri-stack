//! Reads a repository's source with [Repomix](https://github.com/yamadashy/repomix), run as a
//! child process, to get a compressed outline of its code.
//!
//! Repomix is a Node tool, so the container image carries a pinned Node and a pinned install of it
//! (see the `Dockerfile` and `docs/po-box-containers.md`); the server is told where both are
//! (`NODE_BIN`, `REPOMIX_ENTRY`) and never looks them up itself. It is run with `--compress`: its
//! Tree-sitter parser keeps the classes, signatures and docstrings of a source file and drops the
//! function bodies, which is what tells the assistant what the code is about at a fraction of the
//! size. Which of those files fit the prompt is decided in `digest`, not here.
//!
//! The repository is untrusted input, so the run is held tight:
//!
//! - Repomix reads the files as text and never runs them.
//! - It is given its own configuration file, written outside the repository. Without that it would
//!   load the repository's `repomix.config.json`, which could switch off its secret scan.
//! - Its secret scan stays on: a file it flags is left out of the output.
//! - Its environment is empty. The server's API keys are never visible to it.
//! - It has a time limit and a memory limit, and is killed when the limit is hit or the request
//!   that wanted it goes away.
//! - What it prints is not kept or logged: the repository's file names and code do not go to the
//!   logs. Only how the run ended is.

use std::{
    collections::BTreeMap,
    ffi::OsStr,
    io::{Error, ErrorKind},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

use serde::Deserialize;
use serde_json::{Value, json};
use tokio::process::Command;

/// How long one run may take before it is killed.
const PACK_TIMEOUT: Duration = Duration::from_secs(180);
/// Node's own heap limit for the run, so one large repository cannot take the container's memory.
const NODE_OPTIONS: &str = "--max-old-space-size=768";
/// The most of Repomix's output that is read back.
const MAX_OUTPUT_BYTES: u64 = 30_000_000;
/// A source file larger than this is left out: it is more likely generated than written.
const MAX_SOURCE_BYTES: u64 = 60_000;
const OUTPUT_FILE: &str = "packed.json";
const CONFIG_FILE: &str = "repomix.config.json";
/// The output format: a JSON object of file path to text, which is parsed, not split as text.
const OUTPUT_STYLE: &str = "json";
/// What the files are called that hold the product's own source, by extension.
const SOURCE_GLOBS: [&str; 7] = [
    "**/*.py", "**/*.js", "**/*.mjs", "**/*.jsx", "**/*.ts", "**/*.tsx", "**/*.vue",
];
/// Folders that do not hold the product's own source: dependencies, build output, tests, data,
/// samples and tooling. Matched at any depth.
const SKIPPED_DIRS: [&str; 24] = [
    "node_modules",
    "dist",
    "build",
    "target",
    "vendor",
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
    "dev-setup",
    "docs",
    "migrations",
];

#[derive(Debug, thiserror::Error)]
pub enum RepomixError {
    #[error("Repomix could not be started: {0}")]
    Start(#[source] std::io::Error),
    #[error("Repomix did not finish within {} seconds", .0.as_secs())]
    Timeout(Duration),
    #[error("Repomix failed ({0})")]
    Failed(String),
    #[error("Repomix's output could not be read: {0}")]
    Output(#[source] std::io::Error),
    #[error("Repomix's output is larger than {MAX_OUTPUT_BYTES} bytes")]
    OutputTooLarge,
    #[error("Repomix's output is not what was asked for: {0}")]
    Format(#[from] serde_json::Error),
    #[error("scratch space for Repomix could not be made: {0}")]
    Scratch(#[source] std::io::Error),
}

/// What Repomix writes with `style: json`, of which only the files are used.
#[derive(Debug, Deserialize)]
struct Packed {
    files: BTreeMap<String, String>,
}

/// How to run Repomix: the Node binary and Repomix's entry script.
#[derive(Debug, Clone)]
pub struct Repomix {
    node: PathBuf,
    entry: PathBuf,
}

/// Repomix's configuration for one run, as the JSON it reads.
///
/// Every key here is Repomix's own; an unknown one would make it refuse to start.
fn config(output: &Path) -> Value {
    let skipped: Vec<String> = SKIPPED_DIRS
        .iter()
        .map(|dir| format!("**/{dir}/**"))
        .collect();
    json!({
        "output": {
            "filePath": output,
            "style": OUTPUT_STYLE,
            "compress": true,
            "fileSummary": false,
            "directoryStructure": false,
            // There is no git history in an archive, and asking for it would run git.
            "git": { "sortByChanges": false, "includeDiffs": false, "includeLogs": false },
        },
        "input": { "maxFileSize": MAX_SOURCE_BYTES },
        "include": SOURCE_GLOBS,
        "ignore": { "useGitignore": true, "useDefaultPatterns": true, "customPatterns": skipped },
        "security": { "enableSecurityCheck": true },
    })
}

/// The absolute path of the file `name` stands for. A name that is a path (it has a folder in it)
/// is taken as it is; a bare name such as `node` is looked up in `search_path`, the way a shell
/// would. It has to be done here, once: Repomix runs with an empty environment, and a child
/// without a `PATH` cannot find a bare `node`, so the run would fail on every build.
fn resolve(name: &Path, search_path: Option<&OsStr>) -> std::io::Result<PathBuf> {
    let found = if name.components().count() > 1 {
        std::path::absolute(name)?
    } else {
        search_path
            .into_iter()
            .flat_map(std::env::split_paths)
            .map(|dir| dir.join(name))
            .find(|candidate| candidate.is_file())
            .ok_or_else(|| {
                Error::new(
                    ErrorKind::NotFound,
                    format!("{} was not found in PATH", name.display()),
                )
            })?
    };
    if found.is_file() {
        Ok(found)
    } else {
        Err(Error::new(
            ErrorKind::NotFound,
            format!("{} is not a file", found.display()),
        ))
    }
}

impl Repomix {
    /// `node` is the Node binary and `entry` Repomix's script (`bin/repomix.cjs`). Both are looked
    /// for now, so a wrong setting stops the server at start-up with a message that names it,
    /// instead of every build failing quietly later. The paths are made absolute because the run
    /// happens inside the repository's folder.
    ///
    /// # Errors
    ///
    /// When either is not an existing file.
    pub fn new(node: &Path, entry: &Path) -> std::io::Result<Self> {
        let search_path = std::env::var_os("PATH");
        Self::locate(node, entry, search_path.as_deref())
    }

    fn locate(node: &Path, entry: &Path, search_path: Option<&OsStr>) -> std::io::Result<Self> {
        let named = |what: &str, error: Error| Error::new(error.kind(), format!("{what}: {error}"));
        Ok(Self {
            node: resolve(node, search_path).map_err(|e| named("NODE_BIN", e))?,
            entry: resolve(entry, None).map_err(|e| named("REPOMIX_ENTRY", e))?,
        })
    }

    /// The compressed text of each source file in the unpacked repository at `source`, by its
    /// path in the repository.
    ///
    /// # Errors
    ///
    /// [`RepomixError`] when Repomix cannot be started, fails, takes too long or answers with
    /// something that is not the JSON asked for.
    pub async fn pack(&self, source: &Path) -> Result<BTreeMap<String, String>, RepomixError> {
        self.pack_within(source, PACK_TIMEOUT).await
    }

    async fn pack_within(
        &self,
        source: &Path,
        limit: Duration,
    ) -> Result<BTreeMap<String, String>, RepomixError> {
        // Outside the repository's folder, so nothing in the repository can stand in for either.
        let work = tempfile::tempdir().map_err(RepomixError::Scratch)?;
        let output = work.path().join(OUTPUT_FILE);
        let config_path = work.path().join(CONFIG_FILE);
        tokio::fs::write(&config_path, serde_json::to_vec(&config(&output))?)
            .await
            .map_err(RepomixError::Scratch)?;

        let mut child = Command::new(&self.node)
            .arg(&self.entry)
            .arg(".")
            .arg("--config")
            .arg(&config_path)
            .arg("--quiet")
            .current_dir(source)
            .env_clear()
            // Node and Repomix look for a home folder for their own files; this is a folder that
            // is removed with the run.
            .env("HOME", work.path())
            .env("NODE_OPTIONS", NODE_OPTIONS)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            // Dropping the child, on a timeout or when the request is cancelled, ends it.
            .kill_on_drop(true)
            .spawn()
            .map_err(RepomixError::Start)?;

        let status = tokio::time::timeout(limit, child.wait())
            .await
            .map_err(|_| RepomixError::Timeout(limit))?
            .map_err(RepomixError::Start)?;
        if !status.success() {
            return Err(RepomixError::Failed(status.to_string()));
        }

        let size = tokio::fs::metadata(&output)
            .await
            .map_err(RepomixError::Output)?
            .len();
        if size > MAX_OUTPUT_BYTES {
            return Err(RepomixError::OutputTooLarge);
        }
        let bytes = tokio::fs::read(&output)
            .await
            .map_err(RepomixError::Output)?;
        Ok(serde_json::from_slice::<Packed>(&bytes)?.files)
    }
}

#[cfg(test)]
// A failed unwrap in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used)]
mod tests {
    use std::fs;

    use super::*;

    /// A stand-in for Repomix, run by `sh` instead of Node. It finds the output path in the
    /// configuration file it is given (`$3`: the arguments are `. --config <file> --quiet`) and
    /// then runs `body`, which writes to `$out`.
    fn fake(dir: &Path, body: &str) -> Repomix {
        let script = dir.join("fake.sh");
        fs::write(
            &script,
            format!("out=$(sed -n 's/.*\"filePath\":\"\\([^\"]*\\)\".*/\\1/p' \"$3\")\n{body}\n"),
        )
        .unwrap();
        Repomix::new(Path::new("/bin/sh"), &script).unwrap()
    }

    #[tokio::test]
    async fn returns_the_files_repomix_packed() {
        let work = tempfile::tempdir().unwrap();
        let repomix = fake(
            work.path(),
            r#"printf '{"files":{"src/a.py":"def a()","b.py":"def b()"}}' > "$out""#,
        );

        let files = repomix.pack(work.path()).await.unwrap();

        assert_eq!(files["src/a.py"], "def a()");
        assert_eq!(files.len(), 2);
    }

    #[tokio::test]
    async fn runs_with_an_empty_environment_so_no_secret_of_the_server_reaches_it() {
        let work = tempfile::tempdir().unwrap();
        // `cargo test` sets this variable for the test process; an empty environment has no such.
        let repomix = fake(
            work.path(),
            r#"printf '{"files":{"leaked":"%s"}}' "$CARGO_MANIFEST_DIR" > "$out""#,
        );

        let files = repomix.pack(work.path()).await.unwrap();

        assert_eq!(files["leaked"], "");
    }

    #[tokio::test]
    async fn a_failing_run_is_an_error_not_an_empty_result() {
        let work = tempfile::tempdir().unwrap();
        let repomix = fake(work.path(), "exit 3");

        assert!(matches!(
            repomix.pack(work.path()).await,
            Err(RepomixError::Failed(_))
        ));
    }

    #[tokio::test]
    async fn output_that_is_not_the_requested_json_is_an_error() {
        let work = tempfile::tempdir().unwrap();
        let repomix = fake(work.path(), r#"printf '<xml/>' > "$out""#);

        assert!(matches!(
            repomix.pack(work.path()).await,
            Err(RepomixError::Format(_))
        ));
    }

    #[tokio::test]
    async fn a_run_that_never_ends_is_stopped_at_the_limit() {
        let work = tempfile::tempdir().unwrap();
        let repomix = fake(work.path(), "sleep 30");

        let result = repomix
            .pack_within(work.path(), Duration::from_millis(200))
            .await;

        assert!(matches!(result, Err(RepomixError::Timeout(_))));
    }

    #[test]
    fn a_bare_program_name_is_found_in_the_search_path_and_made_absolute() {
        let bin = tempfile::tempdir().unwrap();
        fs::write(bin.path().join("node"), "").unwrap();
        let script = bin.path().join("repomix.cjs");
        fs::write(&script, "").unwrap();
        let search = std::env::join_paths([Path::new("/nonexistent"), bin.path()]).unwrap();

        let repomix = Repomix::locate(Path::new("node"), &script, Some(&search)).unwrap();

        assert_eq!(repomix.node, bin.path().join("node"));
    }

    #[test]
    fn a_program_or_script_that_is_not_there_stops_start_up_and_names_the_setting() {
        let script = tempfile::tempdir().unwrap().path().join("repomix.cjs");
        let here = Path::new("/bin/sh");

        let no_node = Repomix::locate(Path::new("node"), here, Some(OsStr::new("/nonexistent")));
        let wrong_node = Repomix::locate(Path::new("/nonexistent/node"), here, None);
        let no_script = Repomix::locate(here, &script, None);

        assert!(
            no_node
                .unwrap_err()
                .to_string()
                .starts_with("NODE_BIN: node was not found")
        );
        assert!(wrong_node.unwrap_err().to_string().starts_with("NODE_BIN:"));
        assert!(
            no_script
                .unwrap_err()
                .to_string()
                .starts_with("REPOMIX_ENTRY:")
        );
    }

    #[test]
    fn the_configuration_keeps_the_secret_scan_on_and_asks_for_compressed_json() {
        let config = config(Path::new("/scratch/out.json"));

        assert_eq!(config["security"]["enableSecurityCheck"], true);
        assert_eq!(config["output"]["compress"], true);
        assert_eq!(config["output"]["style"], "json");
        assert_eq!(config["output"]["filePath"], "/scratch/out.json");
        let skipped = config["ignore"]["customPatterns"].to_string();
        assert!(skipped.contains("**/node_modules/**") && skipped.contains("**/tests/**"));
    }
}
