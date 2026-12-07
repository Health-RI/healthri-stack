//! Reads a repository's source with [Repomix](https://github.com/yamadashy/repomix), run as a
//! child process, to get a compressed outline of its code.
//!
//! Repomix is a Node tool, so the container image carries a pinned Node and a pinned install of it
//! (see the `Dockerfile` and `docs/po-box-containers.md`); the server is told where both are
//! (`NODE_BIN`, `REPOMIX_ENTRY`) and never looks them up itself after start-up. Its configuration
//! asks for `compress: true`: its Tree-sitter parser then keeps the classes, signatures and
//! docstrings of a source file and drops the function bodies, which is what tells the assistant what
//! the code is about at a fraction of the size. Which of those files fit the prompt is decided in
//! `digest`, not here.
//!
//! The repository is untrusted input, so the run is held tight:
//!
//! - Repomix reads the files as text and never runs them.
//! - It is given its own configuration file, written outside the repository. Without that it would
//!   load the repository's `repomix.config.json`, which could switch off its secret scan. (A test
//!   that runs the real Repomix over such a repository proves it does not: `tests/real_repomix.rs`.)
//! - Its secret scan stays on: a file it flags is left out of the output.
//! - Its environment holds only a `HOME` inside its scratch folder and Node's heap limit; the
//!   server's API keys are never visible to it.
//! - It has a time limit, a limit on Node's JavaScript heap (not on its total memory, so the
//!   container still needs headroom), and is killed when the limit is hit or the request that
//!   wanted it goes away.
//! - What it prints is never logged or kept: the repository's file names and code do not go to the
//!   logs. Its standard error is read, bounded, only to say what kind of failure it was (out of
//!   memory, a missing library) and how much it printed.

use std::{
    collections::BTreeMap,
    ffi::OsStr,
    fmt,
    io::{Error, ErrorKind},
    path::{Path, PathBuf},
    process::{ExitStatus, Stdio},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tokio::{
    io::AsyncReadExt,
    process::{ChildStderr, Command},
};

/// What one run may use, beyond which it is stopped or its output refused.
#[derive(Debug, Clone, Copy)]
struct Limits {
    /// How long one run may take before it is killed.
    time: Duration,
    /// The most of Repomix's output that is read back.
    output_bytes: u64,
}

const LIMITS: Limits = Limits {
    time: Duration::from_secs(180),
    output_bytes: 30_000_000,
};
/// Node's own heap limit for the run, so one large repository cannot take the container's memory.
const NODE_OPTIONS: &str = "--max-old-space-size=768";
/// A source file larger than this is left out: it is more likely generated than written.
const MAX_SOURCE_BYTES: u64 = 60_000;
/// How much of Repomix's standard error is kept to classify a failure. It is read to the end
/// anyway, so Repomix never blocks on a full pipe.
const MAX_STDERR_KEPT: usize = 64 * 1024;
/// How long, after Repomix has ended, to wait for its standard error to close.
const STDERR_GRACE: Duration = Duration::from_secs(2);
const OUTPUT_FILE: &str = "packed.json";
const CONFIG_FILE: &str = "repomix.config.json";
/// The output format: a JSON object of file path to text, which is parsed, not split as text.
const OUTPUT_STYLE: &str = "json";
/// What the files are called that hold the product's own source, by extension.
const SOURCE_GLOBS: &[&str] = &[
    "**/*.py", "**/*.js", "**/*.mjs", "**/*.jsx", "**/*.ts", "**/*.tsx", "**/*.vue", "**/*.rs",
];
/// Folders that do not hold the product's own source: dependencies, build output, tests, data,
/// samples and tooling. Matched at any depth.
const SKIPPED_DIRS: &[&str] = &[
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

/// What a failed run's standard error says went wrong, judged from a few known phrases. The text
/// itself is never kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Diagnosis {
    /// Node ran out of heap (see [`NODE_OPTIONS`]): the repository is too large for the limit.
    OutOfMemory,
    /// The Node binary needs a library the image lacks (a different libc or `libstdc++`).
    MissingSharedLibrary,
    /// Node could not find Repomix or one of its packages: the install is broken.
    MissingModule,
    Unknown,
}

impl Diagnosis {
    fn of(stderr: &[u8]) -> Self {
        let says = |phrase: &str| {
            stderr
                .windows(phrase.len())
                .any(|window| window == phrase.as_bytes())
        };
        if says("JavaScript heap out of memory") {
            Self::OutOfMemory
        } else if says("error while loading shared libraries") {
            Self::MissingSharedLibrary
        } else if says("Cannot find module") {
            Self::MissingModule
        } else {
            Self::Unknown
        }
    }
}

impl fmt::Display for Diagnosis {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::OutOfMemory => "Node ran out of memory",
            Self::MissingSharedLibrary => "Node is missing a shared library",
            Self::MissingModule => "Node could not find Repomix or one of its packages",
            Self::Unknown => "no known cause",
        })
    }
}

#[derive(Debug, thiserror::Error)]
pub enum RepomixError {
    #[error("Repomix could not be started with {}: {source}", .program.display())]
    Start {
        program: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("waiting for Repomix to end failed: {0}")]
    Wait(#[source] std::io::Error),
    #[error("Repomix did not finish within {} seconds", .0.as_secs())]
    Timeout(Duration),
    #[error(
        "Repomix failed ({status}; {diagnosis}; {stderr_bytes} bytes on standard error, not logged)"
    )]
    Failed {
        status: ExitStatus,
        diagnosis: Diagnosis,
        stderr_bytes: usize,
    },
    #[error("Repomix ended well but wrote no output")]
    NoOutput,
    #[error("Repomix's output could not be read: {0}")]
    Output(#[source] std::io::Error),
    #[error("Repomix's output is larger than {0} bytes")]
    OutputTooLarge(u64),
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

/// Repomix's configuration for one run, as the JSON file it reads. Only the keys used are here, and
/// each is Repomix's own: a key it does not know is silently ignored, so a misspelling here would
/// switch a setting off without a sound (the real-Repomix test checks the ones that matter).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Config<'a> {
    output: OutputConfig<'a>,
    input: InputConfig,
    include: Vec<String>,
    ignore: IgnoreConfig,
    security: SecurityConfig,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct OutputConfig<'a> {
    file_path: &'a Path,
    style: &'static str,
    compress: bool,
    file_summary: bool,
    directory_structure: bool,
    git: GitConfig,
}

/// There is no git history in an archive, and asking for it would run git.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(
    clippy::struct_excessive_bools,
    reason = "Repomix's own settings, one flag each"
)]
struct GitConfig {
    sort_by_changes: bool,
    include_diffs: bool,
    include_logs: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct InputConfig {
    max_file_size: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct IgnoreConfig {
    use_gitignore: bool,
    use_default_patterns: bool,
    custom_patterns: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SecurityConfig {
    enable_security_check: bool,
}

/// Which files Repomix reads: the source globs everywhere, or only inside `scope`'s folders when a
/// repository is outlined for one part of it. The folders are plain paths (see `RepoPath`), so
/// they can only narrow the globs, never widen them or leave the repository.
fn include_globs(scope: &[&str]) -> Vec<String> {
    if scope.is_empty() {
        return SOURCE_GLOBS.iter().map(|glob| (*glob).to_owned()).collect();
    }
    scope
        .iter()
        .flat_map(|dir| SOURCE_GLOBS.iter().map(move |glob| format!("{dir}/{glob}")))
        .collect()
}

fn config<'a>(output: &'a Path, scope: &[&str]) -> Config<'a> {
    Config {
        output: OutputConfig {
            file_path: output,
            style: OUTPUT_STYLE,
            compress: true,
            file_summary: false,
            directory_structure: false,
            git: GitConfig {
                sort_by_changes: false,
                include_diffs: false,
                include_logs: false,
            },
        },
        input: InputConfig {
            max_file_size: MAX_SOURCE_BYTES,
        },
        include: include_globs(scope),
        ignore: IgnoreConfig {
            use_gitignore: true,
            use_default_patterns: true,
            custom_patterns: SKIPPED_DIRS
                .iter()
                .map(|dir| format!("**/{dir}/**"))
                .collect(),
        },
        security: SecurityConfig {
            enable_security_check: true,
        },
    }
}

fn not_a_file(path: &Path) -> Error {
    Error::new(
        ErrorKind::NotFound,
        format!("{} is not a file", path.display()),
    )
}

/// The absolute path of a program. A name that is a path (it has a folder in it) is taken as it is;
/// a bare name such as `node` is looked up in `search_path`, the way a shell would. It has to be
/// done here, once: Repomix runs without a `PATH`, and a child without one cannot find a bare
/// `node`, so every run would fail.
fn resolve_program(name: &Path, search_path: Option<&OsStr>) -> std::io::Result<PathBuf> {
    if name.components().count() > 1 {
        let path = std::path::absolute(name)?;
        return if path.is_file() {
            Ok(path)
        } else {
            Err(not_a_file(&path))
        };
    }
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
        })
}

/// The absolute path of Repomix's script, which is always given as a path and never looked up.
fn resolve_script(path: &Path) -> std::io::Result<PathBuf> {
    let path = std::path::absolute(path)?;
    if path.is_file() {
        Ok(path)
    } else {
        Err(not_a_file(&path))
    }
}

/// How to run Repomix: the Node binary and Repomix's entry script.
#[derive(Debug, Clone)]
pub struct Repomix {
    node: PathBuf,
    entry: PathBuf,
    /// The installed version, when it could be read; see [`Repomix::identity`].
    version: Option<String>,
}

/// The version of the Repomix that is installed, read from its `package.json` two folders above
/// the entry script (`<package>/bin/repomix.cjs`). `None` when it cannot be read, as with a
/// stand-in script: it only tells one build from another, so it is not worth failing for.
fn installed_version(entry: &Path) -> Option<String> {
    let package = entry.parent()?.parent()?.join("package.json");
    let text = std::fs::read_to_string(package).ok()?;
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()?
        .get("version")?
        .as_str()
        .map(str::to_owned)
}

/// Reads a pipe to its end, keeping the first [`MAX_STDERR_KEPT`] bytes and counting all of them.
async fn drain(mut stderr: ChildStderr) -> (Vec<u8>, usize) {
    let mut kept = Vec::new();
    let mut total = 0_usize;
    let mut chunk = [0_u8; 8192];
    // A read error ends the drain: what was read so far is all there will be.
    while let Ok(read) = stderr.read(&mut chunk).await {
        if read == 0 {
            break;
        }
        total += read;
        let room = MAX_STDERR_KEPT.saturating_sub(kept.len());
        kept.extend_from_slice(&chunk[..read.min(room)]);
    }
    (kept, total)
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
        let entry = resolve_script(entry).map_err(|e| named("REPOMIX_ENTRY", e))?;
        Ok(Self {
            node: resolve_program(node, search_path).map_err(|e| named("NODE_BIN", e))?,
            version: installed_version(&entry),
            entry,
        })
    }

    /// What decides the text Repomix gives for the same files: its version (when it could be read)
    /// and the configuration it is run with. A build made with another identity is not the same
    /// build, so the text is made again even for the same commit.
    #[must_use]
    pub fn identity(&self) -> String {
        let settings = serde_json::to_string(&config(Path::new(""), &[]))
            .unwrap_or_else(|error| format!("unserializable: {error}"));
        format!(
            "repomix {} {settings}",
            self.version.as_deref().unwrap_or("of unknown version")
        )
    }

    /// The compressed text of each source file in the unpacked repository at `source`, by its
    /// path in the repository.
    ///
    /// # Errors
    ///
    /// [`RepomixError`] when Repomix cannot be started, fails, takes too long or answers with
    /// something that is not the JSON asked for.
    pub async fn pack(
        &self,
        source: &Path,
        scope: &[&str],
    ) -> Result<BTreeMap<String, String>, RepomixError> {
        self.pack_within(source, scope, &LIMITS).await
    }

    async fn pack_within(
        &self,
        source: &Path,
        scope: &[&str],
        limits: &Limits,
    ) -> Result<BTreeMap<String, String>, RepomixError> {
        // Outside the repository's folder, so nothing in the repository can stand in for either.
        let work = tempfile::tempdir().map_err(RepomixError::Scratch)?;
        let output = work.path().join(OUTPUT_FILE);
        let config_path = work.path().join(CONFIG_FILE);
        let settings = serde_json::to_vec(&config(&output, scope))
            .map_err(|error| RepomixError::Scratch(error.into()))?;
        tokio::fs::write(&config_path, settings)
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
            .stderr(Stdio::piped())
            // Dropping the child, on a timeout or when the request is cancelled, ends it.
            .kill_on_drop(true)
            .spawn()
            .map_err(|source| RepomixError::Start {
                program: self.node.clone(),
                source,
            })?;
        let stderr =
            tokio::spawn(drain(child.stderr.take().ok_or_else(|| {
                RepomixError::Wait(Error::other("no standard error pipe"))
            })?));

        let status = tokio::time::timeout(limits.time, child.wait())
            .await
            .map_err(|_| RepomixError::Timeout(limits.time))?
            .map_err(RepomixError::Wait)?;
        if !status.success() {
            let (kept, total) = tokio::time::timeout(STDERR_GRACE, stderr)
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or_default();
            return Err(RepomixError::Failed {
                status,
                diagnosis: Diagnosis::of(&kept),
                stderr_bytes: total,
            });
        }

        let size = match tokio::fs::metadata(&output).await {
            Ok(metadata) => metadata.len(),
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(RepomixError::NoOutput);
            }
            Err(error) => return Err(RepomixError::Output(error)),
        };
        if size > limits.output_bytes {
            return Err(RepomixError::OutputTooLarge(limits.output_bytes));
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

        let files = repomix.pack(work.path(), &[]).await.unwrap();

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

        let files = repomix.pack(work.path(), &[]).await.unwrap();

        assert_eq!(files["leaked"], "");
    }

    #[tokio::test]
    async fn a_failing_run_is_an_error_not_an_empty_result() {
        let work = tempfile::tempdir().unwrap();
        let repomix = fake(work.path(), "exit 3");

        assert!(matches!(
            repomix.pack(work.path(), &[]).await,
            Err(RepomixError::Failed {
                diagnosis: Diagnosis::Unknown,
                ..
            })
        ));
    }

    #[tokio::test]
    async fn output_that_is_not_the_requested_json_is_an_error() {
        let work = tempfile::tempdir().unwrap();
        let repomix = fake(work.path(), r#"printf '<xml/>' > "$out""#);

        assert!(matches!(
            repomix.pack(work.path(), &[]).await,
            Err(RepomixError::Format(_))
        ));
    }

    #[tokio::test]
    async fn a_run_that_never_ends_is_stopped_at_the_limit() {
        let work = tempfile::tempdir().unwrap();
        let repomix = fake(work.path(), "sleep 30");

        let result = repomix
            .pack_within(
                work.path(),
                &[],
                &Limits {
                    time: Duration::from_millis(200),
                    ..LIMITS
                },
            )
            .await;

        assert!(matches!(result, Err(RepomixError::Timeout(_))));
    }

    #[test]
    fn without_a_scope_the_source_globs_apply_everywhere() {
        let globs = include_globs(&[]);

        assert!(globs.contains(&"**/*.py".to_owned()));
        assert!(globs.contains(&"**/*.rs".to_owned()));
    }

    #[test]
    fn a_scope_limits_every_glob_to_its_folders() {
        let globs = include_globs(&["apps/po-box-server", "apps/po-box-client"]);

        assert!(globs.contains(&"apps/po-box-server/**/*.rs".to_owned()));
        assert!(globs.contains(&"apps/po-box-client/**/*.ts".to_owned()));
        assert!(
            globs
                .iter()
                .all(|glob| glob.starts_with("apps/po-box-server/")
                    || glob.starts_with("apps/po-box-client/")),
            "{globs:?}"
        );
    }

    #[test]
    fn the_configuration_uses_the_key_names_repomix_reads() {
        let config = serde_json::to_value(config(Path::new("/scratch/out.json"), &[])).unwrap();

        // Repomix ignores a key it does not know, so a wrong spelling would not fail anywhere.
        assert_eq!(config["output"]["fileSummary"], false);
        assert_eq!(config["output"]["directoryStructure"], false);
        assert_eq!(config["output"]["git"]["includeLogs"], false);
        assert_eq!(config["input"]["maxFileSize"], MAX_SOURCE_BYTES);
        assert_eq!(config["ignore"]["useGitignore"], true);
        assert_eq!(config["ignore"]["useDefaultPatterns"], true);
        assert_eq!(config["include"][0], "**/*.py");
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
        let config = serde_json::to_value(config(Path::new("/scratch/out.json"), &[])).unwrap();

        assert_eq!(config["security"]["enableSecurityCheck"], true);
        assert_eq!(config["output"]["compress"], true);
        assert_eq!(config["output"]["style"], "json");
        assert_eq!(config["output"]["filePath"], "/scratch/out.json");
        let skipped = config["ignore"]["customPatterns"].to_string();
        assert!(skipped.contains("**/node_modules/**") && skipped.contains("**/tests/**"));
    }

    #[tokio::test]
    async fn runs_in_the_source_folder_with_a_configuration_file_outside_it() {
        let source = tempfile::tempdir().unwrap();
        let logs = tempfile::tempdir().unwrap();
        let log = logs.path().join("log");
        let repomix = fake(
            logs.path(),
            &format!(
                "pwd -P > '{log}'\necho \"$3\" >> '{log}'\nprintf '{{\"files\":{{}}}}' > \"$out\"",
                log = log.display()
            ),
        );

        repomix.pack(source.path(), &[]).await.unwrap();

        let logged = fs::read_to_string(log).unwrap();
        let mut lines = logged.lines();
        let cwd = PathBuf::from(lines.next().unwrap());
        let config = PathBuf::from(lines.next().unwrap());
        // A configuration inside the repository is one the repository could have written.
        assert_eq!(cwd, fs::canonicalize(source.path()).unwrap());
        assert!(!config.starts_with(source.path()));
        assert!(!config.starts_with(&cwd));
    }

    #[tokio::test]
    async fn output_over_the_limit_is_refused_unread() {
        let work = tempfile::tempdir().unwrap();
        let repomix = fake(
            work.path(),
            r#"printf '{"files":{"a.py":"def a()"}}' > "$out""#,
        );

        let result = repomix
            .pack_within(
                work.path(),
                &[],
                &Limits {
                    output_bytes: 10,
                    ..LIMITS
                },
            )
            .await;

        assert!(matches!(result, Err(RepomixError::OutputTooLarge(10))));
    }

    #[tokio::test]
    async fn a_run_that_ends_well_without_writing_its_output_is_an_error() {
        let work = tempfile::tempdir().unwrap();
        let repomix = fake(work.path(), "exit 0");

        assert!(matches!(
            repomix.pack(work.path(), &[]).await,
            Err(RepomixError::NoOutput)
        ));
    }

    #[tokio::test]
    async fn a_failure_is_told_apart_by_its_cause_without_keeping_what_was_printed() {
        let work = tempfile::tempdir().unwrap();
        // The file name in the message stands for repository content that must not be logged.
        let repomix = fake(
            work.path(),
            "echo 'FATAL ERROR: JavaScript heap out of memory while reading customer-records.py' >&2\nexit 134",
        );

        let error = repomix.pack(work.path(), &[]).await.unwrap_err();

        assert!(matches!(
            error,
            RepomixError::Failed {
                diagnosis: Diagnosis::OutOfMemory,
                ..
            }
        ));
        let shown = format!("{error} {error:?}");
        assert!(!shown.contains("customer-records"), "{shown}");
        assert!(shown.contains("Node ran out of memory"), "{shown}");
    }

    #[test]
    fn known_phrases_tell_the_causes_apart() {
        let said = |text: &str| Diagnosis::of(text.as_bytes());

        assert_eq!(
            said("node: error while loading shared libraries: libstdc++.so.6"),
            Diagnosis::MissingSharedLibrary
        );
        assert_eq!(
            said("Error: Cannot find module '/opt/repomix/bin/repomix.cjs'"),
            Diagnosis::MissingModule
        );
        assert_eq!(said("something else"), Diagnosis::Unknown);
        assert_eq!(said(""), Diagnosis::Unknown);
    }

    #[tokio::test]
    async fn a_lot_of_standard_error_does_not_block_the_run() {
        let work = tempfile::tempdir().unwrap();
        // More than a pipe holds: an undrained pipe would hang the run until the time limit.
        let repomix = fake(
            work.path(),
            r"head -c 300000 /dev/zero | tr '\0' x >&2
exit 2",
        );

        let result = tokio::time::timeout(Duration::from_secs(20), repomix.pack(work.path(), &[]))
            .await
            .unwrap();

        assert!(
            matches!(
                result,
                Err(RepomixError::Failed {
                    stderr_bytes: 300_000,
                    ..
                })
            ),
            "{result:?}"
        );
    }

    #[tokio::test]
    async fn a_program_that_cannot_be_run_names_itself_in_the_error() {
        let work = tempfile::tempdir().unwrap();
        // A file that is there but not executable passes start-up and fails when it is run.
        let not_runnable = work.path().join("node");
        fs::write(&not_runnable, "").unwrap();
        let script = work.path().join("repomix.cjs");
        fs::write(&script, "").unwrap();
        let repomix = Repomix::new(&not_runnable, &script).unwrap();

        let error = repomix.pack(work.path(), &[]).await.unwrap_err();

        assert!(matches!(error, RepomixError::Start { .. }));
        assert!(error.to_string().contains("/node"), "{error}");
    }

    #[test]
    fn the_identity_has_the_installed_version_and_the_settings() {
        let package = tempfile::tempdir().unwrap();
        fs::create_dir(package.path().join("bin")).unwrap();
        fs::write(
            package.path().join("package.json"),
            r#"{"version": "1.19.0"}"#,
        )
        .unwrap();
        let entry = package.path().join("bin/repomix.cjs");
        fs::write(&entry, "").unwrap();

        let identity = Repomix::new(Path::new("/bin/sh"), &entry)
            .unwrap()
            .identity();

        assert!(identity.starts_with("repomix 1.19.0 {"), "{identity}");
        assert!(identity.contains("\"enableSecurityCheck\":true"));
    }

    #[test]
    fn the_identity_does_not_depend_on_where_a_run_writes_its_output() {
        let work = tempfile::tempdir().unwrap();
        let script = work.path().join("repomix.cjs");
        fs::write(&script, "").unwrap();
        let repomix = Repomix::new(Path::new("/bin/sh"), &script).unwrap();

        // Two builds differ in their scratch folder, which must not make them different builds.
        assert_eq!(repomix.identity(), repomix.identity());
        assert!(
            repomix
                .identity()
                .starts_with("repomix of unknown version {")
        );
    }
}
