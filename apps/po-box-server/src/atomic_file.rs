//! Writing a file so that a reader, or the next start, never finds half of it.

use std::path::Path;

/// Appended to a file's name for the copy that is written first and then renamed into place.
const TEMP_SUFFIX: &str = ".tmp";

/// Writes `text` to `target` whole or not at all.
///
/// A half-written file is never what the next start reads. It goes to a copy beside it first (the
/// same folder, so the rename cannot cross a filesystem), which is removed again when the write
/// does not end.
///
/// The copy has a fixed name, so two writes to the same `target` at once would share it: callers
/// that can write the same file concurrently take a lock around the call.
///
/// # Errors
///
/// When the copy cannot be written or renamed into place, for instance because the folder is
/// read-only. `target` is then as it was.
pub async fn write_atomically(target: &Path, text: &str) -> std::io::Result<()> {
    let mut name = target.file_name().unwrap_or_default().to_os_string();
    name.push(TEMP_SUFFIX);
    let temp = target.with_file_name(name);
    let written = async {
        tokio::fs::write(&temp, text).await?;
        tokio::fs::rename(&temp, target).await
    }
    .await;
    if written.is_err() {
        // Best effort: the write already failed, and this only keeps its leftover from piling up.
        tokio::fs::remove_file(&temp).await.ok();
    }
    written
}

#[cfg(test)]
// A failed `unwrap` in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used)]
mod tests {
    use std::fs;

    use super::*;

    #[tokio::test]
    async fn a_write_that_fails_leaves_no_temporary_file_behind() {
        let dir = tempfile::tempdir().unwrap();
        // A folder where the file should go, so the rename at the end fails.
        let target = dir.path().join("a.md");
        fs::create_dir(&target).unwrap();

        let result = write_atomically(&target, "text").await;

        assert!(result.is_err());
        assert!(!dir.path().join("a.md.tmp").exists());
    }

    #[tokio::test]
    async fn a_write_replaces_the_file_whole_and_leaves_no_temporary_file() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("a.build.json");
        fs::write(&target, "old").unwrap();

        write_atomically(&target, "new").await.unwrap();

        assert_eq!(fs::read_to_string(&target).unwrap(), "new");
        assert!(!dir.path().join("a.build.json.tmp").exists());
    }
}
