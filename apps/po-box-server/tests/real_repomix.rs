//! Runs the real Repomix, as the real server does, over a repository built to be hostile, and
//! checks what comes back. The mocks and the stand-in script cannot vouch for this: whether Repomix
//! accepts the configuration it is given, whether the secret scan stays on, whether a repository's
//! own `repomix.config.json` can undo either, and which files its skip rules let through.
//!
//! It needs Node and the pinned Repomix (`pnpm nx run po-box-server:install-repomix`, which the Nx
//! `test` target runs first). It talks to no network and reads nothing but a folder it makes.
//!
//! Every secret below is made up.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{fs, path::PathBuf};

use po_box_server::repomix::Repomix;

/// Repomix, installed from `repomix/` beside the server's sources, run by the `node` on `PATH`.
fn real_repomix() -> Repomix {
    let entry = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("repomix/node_modules/repomix/bin/repomix.cjs");
    assert!(
        entry.is_file(),
        "Repomix is not installed: run `pnpm nx run po-box-server:install-repomix`"
    );
    Repomix::new(std::path::Path::new("node"), &entry).expect("`node` must be on PATH")
}

fn write(root: &std::path::Path, path: &str, text: &str) {
    let target = root.join(path);
    fs::create_dir_all(target.parent().unwrap()).unwrap();
    fs::write(target, text).unwrap();
}

#[tokio::test]
async fn a_hostile_repository_cannot_widen_what_the_real_repomix_returns() {
    let repo = tempfile::tempdir().unwrap();
    write(repo.path(), "src/ok.py", "def ok():\n    return 1\n");
    write(repo.path(), "tests/t.py", "def in_tests():\n    return 2\n");
    write(repo.path(), "docs/d.py", "def in_docs():\n    return 3\n");
    // Far past the size a hand-written source file has.
    write(
        repo.path(),
        "src/big.py",
        &format!("def big():\n    return '{}'\n", "x".repeat(80_000)),
    );
    // Three kinds of secret the scan recognises, all made up. A file holding one has to be left
    // out whole. (AWS's documentation example key is not among them: the scan knows it is an
    // example and lets it through.)
    write(
        repo.path(),
        "src/github_token.py",
        "TOKEN = 'ghp_aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF3hJ6'\n",
    );
    write(
        repo.path(),
        "src/private_key.py",
        "KEY = \"\"\"-----BEGIN RSA PRIVATE KEY-----\n\
         MIIEowIBAAKCAQEAu1SU1LfVLPHCozMxH2Mo4lgOEePzNm0tRgeLezV6ffAt0gun\n\
         VTLw7onLRnrq0/IzW7yWR7QkrmBL7jTKEn5u+qKhbwKfBstIs+bMY2Zkp18gnTxK\n\
         -----END RSA PRIVATE KEY-----\"\"\"\n",
    );
    write(
        repo.path(),
        "src/slack_token.py",
        "TOKEN = 'xoxb-123456789012-1234567890123-AbCdEfGhIjKlMnOpQrStUvWx'\n",
    );
    // A configuration of the repository's own, written to undo everything above: it would switch
    // the secret scan off, take every file and keep the code whole. The server's own configuration
    // file must be the only one Repomix reads.
    write(
        repo.path(),
        "repomix.config.json",
        r#"{"include": ["**/*"], "security": {"enableSecurityCheck": false},
            "output": {"compress": false}, "input": {"maxFileSize": 100000000},
            "ignore": {"useDefaultPatterns": false, "customPatterns": []}}"#,
    );

    let files = real_repomix().pack(repo.path()).await.unwrap();

    let names: Vec<&str> = files.keys().map(String::as_str).collect();
    assert_eq!(
        names,
        ["src/ok.py"],
        "only the product's own small source: {names:?}"
    );
    let outline = &files["src/ok.py"];
    assert!(outline.contains("def ok()"), "{outline}");
    // Compressed: the signature is kept and the body is not.
    assert!(!outline.contains("return 1"), "{outline}");
}

#[tokio::test]
async fn inputs_and_outputs_are_skipped_at_the_root_but_kept_as_packages_below_it() {
    let repo = tempfile::tempdir().unwrap();
    write(
        repo.path(),
        "inputs/data.py",
        "def root_inputs():\n    pass\n",
    );
    write(
        repo.path(),
        "outputs/data.py",
        "def root_outputs():\n    pass\n",
    );
    write(
        repo.path(),
        "src/app/inputs/reader.py",
        "def read():\n    pass\n",
    );
    write(
        repo.path(),
        "src/app/outputs/writer.py",
        "def write():\n    pass\n",
    );

    let files = real_repomix().pack(repo.path()).await.unwrap();

    let names: Vec<&str> = files.keys().map(String::as_str).collect();
    assert_eq!(
        names,
        ["src/app/inputs/reader.py", "src/app/outputs/writer.py"],
        "{names:?}"
    );
}
