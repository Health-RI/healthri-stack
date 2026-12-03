//! Unpacks the `.tar.gz` GitHub's codeload serves for a repository, safely.
//!
//! The archive comes from a repository, so every entry in it is untrusted. Unpacking therefore
//! only ever creates plain files, in folders it creates itself, inside the destination, and
//! refuses the whole archive at the first sign of a hostile one:
//!
//! - a path with `..`, an absolute path or a drive prefix is an error, never a file outside the
//!   destination;
//! - symbolic and hard links, devices and anything else that is not a regular file are skipped, so
//!   no file can point at one outside the destination and be written through;
//! - the archive may unpack to at most [`MAX_UNPACKED_BYTES`] and hold at most [`MAX_ENTRIES`]
//!   entries, so a small download cannot fill the disk (a "zip bomb");
//! - a file over [`MAX_FILE_BYTES`] is skipped: at that size it is data, not source.
//!
//! Codeload wraps everything in one folder, `<owner>-<repo>-<sha>/`; that folder is dropped, so the
//! destination holds the repository's own layout.

use std::{
    fs::{self, File},
    io::{self, Read},
    path::{Component, Path, PathBuf},
};

use flate2::read::GzDecoder;
use tar::{Archive, EntryType};

/// The most the archive may unpack to, all files together.
pub const MAX_UNPACKED_BYTES: u64 = 200_000_000;
/// The most entries (files and folders) the archive may hold.
pub const MAX_ENTRIES: usize = 20_000;
/// A file larger than this is left out.
pub const MAX_FILE_BYTES: u64 = 1_000_000;

#[derive(Debug, thiserror::Error)]
pub enum ArchiveError {
    #[error(
        "the archive could not be read (it is broken, or unpacks to more than {MAX_UNPACKED_BYTES} bytes): {0}"
    )]
    Unreadable(#[source] io::Error),
    #[error("the archive holds more than {MAX_ENTRIES} entries")]
    TooManyEntries,
    #[error("the archive holds a path that leaves the folder it is unpacked into")]
    UnsafePath,
    #[error("a file could not be written: {0}")]
    Write(#[source] io::Error),
}

/// The path of an entry inside the repository: the entry's path without codeload's wrapping folder,
/// made of plain names only. `None` for the wrapping folder itself.
fn repository_path(entry_path: &Path) -> Result<Option<PathBuf>, ArchiveError> {
    let mut parts = entry_path.components();
    // The wrapping folder. It may be `./owner-repo-sha` or `owner-repo-sha`.
    match parts.next() {
        Some(Component::CurDir) => {
            parts.next();
        }
        Some(Component::Normal(_)) => {}
        _ => return Err(ArchiveError::UnsafePath),
    }
    let mut inside = PathBuf::new();
    for part in parts {
        match part {
            Component::Normal(name) => inside.push(name),
            _ => return Err(ArchiveError::UnsafePath),
        }
    }
    Ok((!inside.as_os_str().is_empty()).then_some(inside))
}

/// Unpacks the archive at `archive` into the existing folder `dest`.
///
/// Blocking: it reads and writes files, so call it from `spawn_blocking`.
///
/// # Errors
///
/// [`ArchiveError`] when the archive is broken, too large or hostile; what was written before is
/// left for the caller to remove with the folder.
pub fn extract(archive: &Path, dest: &Path) -> Result<(), ArchiveError> {
    let file = File::open(archive).map_err(ArchiveError::Unreadable)?;
    // Reading stops at the limit, so a bomb ends as a read error instead of filling the disk.
    let decoder = GzDecoder::new(file).take(MAX_UNPACKED_BYTES);
    let mut tar = Archive::new(decoder);
    let mut entries = 0_usize;
    for entry in tar.entries().map_err(ArchiveError::Unreadable)? {
        let mut entry = entry.map_err(ArchiveError::Unreadable)?;
        entries += 1;
        if entries > MAX_ENTRIES {
            return Err(ArchiveError::TooManyEntries);
        }
        // Only regular files are written. Folders are created as their files need them, and links,
        // devices and codeload's global header are not repository content.
        if entry.header().entry_type() != EntryType::Regular {
            continue;
        }
        let entry_path = entry.path().map_err(ArchiveError::Unreadable)?.into_owned();
        let Some(inside) = repository_path(&entry_path)? else {
            continue;
        };
        if entry.size() > MAX_FILE_BYTES {
            continue;
        }
        let target = dest.join(inside);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(ArchiveError::Write)?;
        }
        // `create_new` never opens an existing file, so a path met twice cannot be written
        // through a link or over an earlier file.
        let mut out = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(ArchiveError::Write)?;
        io::copy(&mut entry, &mut out).map_err(ArchiveError::Unreadable)?;
    }
    Ok(())
}

#[cfg(test)]
// A failed unwrap in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used)]
mod tests {
    use flate2::{Compression, write::GzEncoder};
    use tar::{Builder, Header};

    use super::*;

    const WRAPPER: &str = "acme-alpha-0123456789abcdef0123456789abcdef01234567";

    /// A gzipped tar made of `(raw path, type, content)`, written into a scratch folder. The path
    /// is written as given, unlike `Builder::append_data`, which refuses `..`.
    fn archive_of(dir: &Path, entries: &[(&str, EntryType, &str)]) -> PathBuf {
        let mut builder = Builder::new(Vec::new());
        for (path, kind, content) in entries {
            let mut header = Header::new_gnu();
            header.as_gnu_mut().unwrap().name[..path.len()].copy_from_slice(path.as_bytes());
            header.set_entry_type(*kind);
            header.set_size(content.len() as u64);
            if *kind == EntryType::Symlink {
                header.set_link_name("/etc/passwd").unwrap();
            }
            header.set_cksum();
            builder.append(&header, content.as_bytes()).unwrap();
        }
        let tar = builder.into_inner().unwrap();
        let path = dir.join("a.tar.gz");
        let mut gz = GzEncoder::new(File::create(&path).unwrap(), Compression::default());
        io::Write::write_all(&mut gz, &tar).unwrap();
        gz.finish().unwrap();
        path
    }

    /// A scratch folder holding an empty `out` folder to unpack into.
    fn scratch() -> (tempfile::TempDir, PathBuf) {
        let work = tempfile::tempdir().unwrap();
        let dest = work.path().join("out");
        fs::create_dir(&dest).unwrap();
        (work, dest)
    }

    #[test]
    fn unpacks_the_repository_without_codeloads_wrapping_folder() {
        let (work, dest) = scratch();
        let readme = format!("{WRAPPER}/README.md");
        let source = format!("{WRAPPER}/src/pkg/a.py");
        let archive = archive_of(
            work.path(),
            &[
                (&format!("{WRAPPER}/"), EntryType::Directory, ""),
                (&readme, EntryType::Regular, "hello"),
                (&source, EntryType::Regular, "print(1)"),
            ],
        );

        extract(&archive, &dest).unwrap();

        assert_eq!(fs::read_to_string(dest.join("README.md")).unwrap(), "hello");
        assert_eq!(
            fs::read_to_string(dest.join("src/pkg/a.py")).unwrap(),
            "print(1)"
        );
    }

    #[test]
    fn a_path_that_climbs_out_of_the_destination_refuses_the_whole_archive() {
        let (work, dest) = scratch();
        let evil = format!("{WRAPPER}/../../escaped.txt");
        let archive = archive_of(work.path(), &[(&evil, EntryType::Regular, "owned")]);

        let result = extract(&archive, &dest);

        assert!(matches!(result, Err(ArchiveError::UnsafePath)));
        assert!(!work.path().join("escaped.txt").exists());
    }

    #[test]
    fn an_absolute_path_is_refused() {
        let (work, dest) = scratch();
        let archive = archive_of(
            work.path(),
            &[("/tmp/escaped.txt", EntryType::Regular, "x")],
        );

        assert!(matches!(
            extract(&archive, &dest),
            Err(ArchiveError::UnsafePath)
        ));
    }

    #[test]
    fn links_are_skipped_so_nothing_can_be_written_through_one() {
        let (work, dest) = scratch();
        let link = format!("{WRAPPER}/link");
        // The file after the link has the link's name: had the link been made, the payload would
        // have been written through it, to /etc/passwd.
        let archive = archive_of(
            work.path(),
            &[
                (&link, EntryType::Symlink, ""),
                (&link, EntryType::Regular, "payload"),
            ],
        );

        extract(&archive, &dest).unwrap();

        let written = dest.join("link");
        assert!(!written.is_symlink());
        assert_eq!(fs::read_to_string(written).unwrap(), "payload");
    }

    #[test]
    fn a_file_too_large_to_be_source_is_left_out_and_the_rest_is_kept() {
        let (work, dest) = scratch();
        let big = format!("{WRAPPER}/data.bin");
        let small = format!("{WRAPPER}/a.py");
        let huge = "x".repeat(usize::try_from(MAX_FILE_BYTES).unwrap() + 1);
        let archive = archive_of(
            work.path(),
            &[
                (&big, EntryType::Regular, &huge),
                (&small, EntryType::Regular, "1"),
            ],
        );

        extract(&archive, &dest).unwrap();

        assert!(!dest.join("data.bin").exists());
        assert!(dest.join("a.py").exists());
    }

    #[test]
    fn something_that_is_not_an_archive_is_unreadable() {
        let (work, dest) = scratch();
        let path = work.path().join("a.tar.gz");
        fs::write(&path, "<html>not an archive</html>").unwrap();

        assert!(matches!(
            extract(&path, &dest),
            Err(ArchiveError::Unreadable(_))
        ));
    }
}
