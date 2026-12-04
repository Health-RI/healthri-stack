//! Unpacks the `.tar.gz` GitHub's codeload serves for a repository, safely.
//!
//! The archive comes from a repository, so every entry in it is untrusted. Unpacking therefore
//! only ever creates plain files, in folders it creates itself, inside the destination:
//!
//! - a regular file whose path has `..`, is absolute or has a drive prefix refuses the whole
//!   archive ([`ArchiveError::UnsafePath`]), never a file outside the destination. Entries that are
//!   not regular files are never looked at for their path;
//! - symbolic and hard links, devices and anything else that is not a regular file are skipped, so
//!   no file can point at one outside the destination and be written through;
//! - the archive may unpack to at most [`Limits::unpacked_bytes`] and hold at most
//!   [`Limits::entries`] entries, so a small download cannot fill the disk (a "zip bomb"). Going
//!   over either refuses the whole archive: a tree cut short at the limit would look like a smaller
//!   repository, and the text built from it would be wrong without saying so;
//! - a file over [`Limits::file_bytes`] is skipped, because at that size it is data, not source.
//!   The caller is told which, so it can say so when a file it wanted was one of them.
//!
//! Codeload wraps everything in one folder, `<owner>-<repo>-<sha>/`; that folder is dropped, so the
//! destination holds the repository's own layout.

use std::{
    cell::Cell,
    fs::{self, File},
    io::{self, Read, Write},
    path::{Component, Path, PathBuf},
    rc::Rc,
};

use flate2::read::GzDecoder;
use tar::{Archive, EntryType};

/// What an archive may be, beyond which it is refused or, for one file, skipped.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// The most the archive may unpack to, all entries together.
    pub unpacked_bytes: u64,
    /// The most entries (files and folders) the archive may hold.
    pub entries: usize,
    /// A file larger than this is left out.
    pub file_bytes: u64,
}

/// The limits used for a product's repository.
pub const LIMITS: Limits = Limits {
    unpacked_bytes: 200_000_000,
    entries: 20_000,
    file_bytes: 1_000_000,
};

#[derive(Debug, thiserror::Error)]
pub enum ArchiveError {
    #[error("the archive could not be read: {0}")]
    Unreadable(#[source] io::Error),
    #[error("the archive unpacks to more than {0} bytes")]
    TooLarge(u64),
    #[error("the archive holds more than {0} entries")]
    TooManyEntries(usize),
    #[error("the archive holds a path that leaves the folder it is unpacked into")]
    UnsafePath,
    #[error("{} could not be written: {source}", .path.display())]
    Write {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
}

/// What was left out of the unpacked tree.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Skipped {
    /// Files over [`Limits::file_bytes`], by their path in the repository.
    pub too_large: Vec<PathBuf>,
}

/// A reader that stops after `limit` bytes with an error, not with the end of the data, when there
/// is more: a plain `Read::take` would end the tar stream as if it had finished, and an archive cut
/// at an entry's edge would unpack without complaint as a smaller repository.
struct Capped<R> {
    inner: R,
    remaining: u64,
    /// Set when the cap stopped the read, so the error that follows can be told from a broken file.
    exceeded: Rc<Cell<bool>>,
}

impl<R: Read> Read for Capped<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.remaining == 0 {
            // At the cap: the data may simply end here, which is fine, or go on, which is not.
            let mut probe = [0_u8; 1];
            return if self.inner.read(&mut probe)? == 0 {
                Ok(0)
            } else {
                self.exceeded.set(true);
                Err(io::Error::other("the archive is over its size limit"))
            };
        }
        let room = usize::try_from(self.remaining).map_or(buf.len(), |r| r.min(buf.len()));
        let read = self.inner.read(&mut buf[..room])?;
        self.remaining -= read as u64;
        Ok(read)
    }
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

/// Unpacks the archive at `archive` into the existing folder `dest`, within [`LIMITS`].
///
/// Blocking: it reads and writes files, so call it from `spawn_blocking`.
///
/// # Errors
///
/// [`ArchiveError`] when the archive is broken, too large or hostile; what was written before is
/// left for the caller to remove with the folder.
pub fn extract(archive: &Path, dest: &Path) -> Result<Skipped, ArchiveError> {
    extract_within(archive, dest, &LIMITS)
}

fn extract_within(archive: &Path, dest: &Path, limits: &Limits) -> Result<Skipped, ArchiveError> {
    let file = File::open(archive).map_err(ArchiveError::Unreadable)?;
    let exceeded = Rc::new(Cell::new(false));
    let decoder = Capped {
        inner: GzDecoder::new(file),
        remaining: limits.unpacked_bytes,
        exceeded: Rc::clone(&exceeded),
    };
    // Whatever failed while reading, if the cap is what stopped it, the cap is the reason.
    let unreadable = |error: io::Error| {
        if exceeded.get() {
            ArchiveError::TooLarge(limits.unpacked_bytes)
        } else {
            ArchiveError::Unreadable(error)
        }
    };

    let mut tar = Archive::new(decoder);
    let mut skipped = Skipped::default();
    let mut entries = 0_usize;
    for entry in tar.entries().map_err(unreadable)? {
        let mut entry = entry.map_err(unreadable)?;
        entries += 1;
        if entries > limits.entries {
            return Err(ArchiveError::TooManyEntries(limits.entries));
        }
        // Only regular files are written. Folders are created as their files need them, and links,
        // devices and codeload's global header are not repository content.
        if entry.header().entry_type() != EntryType::Regular {
            continue;
        }
        let entry_path = entry.path().map_err(unreadable)?.into_owned();
        let Some(inside) = repository_path(&entry_path)? else {
            continue;
        };
        if entry.size() > limits.file_bytes {
            skipped.too_large.push(inside);
            continue;
        }
        let target = dest.join(&inside);
        let write_failed = |source: io::Error| ArchiveError::Write {
            path: inside.clone(),
            source,
        };
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(write_failed)?;
        }
        // `create_new` never opens an existing file, so a path met twice cannot be written
        // through a link or over an earlier file.
        let mut out = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(write_failed)?;
        // Copied by hand so a failed read and a failed write are not the same error.
        let mut buffer = [0_u8; 8192];
        loop {
            let read = entry.read(&mut buffer).map_err(unreadable)?;
            if read == 0 {
                break;
            }
            out.write_all(&buffer[..read]).map_err(write_failed)?;
        }
    }
    Ok(skipped)
}

#[cfg(test)]
// A failed unwrap in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used)]
mod tests {
    use flate2::{Compression, write::GzEncoder};
    use tar::{Builder, Header};

    use super::*;

    const WRAPPER: &str = "acme-alpha-0123456789abcdef0123456789abcdef01234567";

    /// The tar of `(raw path, type, content)` entries. The path is written as given, unlike
    /// `Builder::append_data`, which refuses `..`.
    fn tar_of(entries: &[(&str, EntryType, &str)]) -> Vec<u8> {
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
        builder.into_inner().unwrap()
    }

    fn gzip(dir: &Path, tar: &[u8]) -> PathBuf {
        let path = dir.join("a.tar.gz");
        let mut gz = GzEncoder::new(File::create(&path).unwrap(), Compression::default());
        io::Write::write_all(&mut gz, tar).unwrap();
        gz.finish().unwrap();
        path
    }

    /// A gzipped tar made of `(raw path, type, content)`, written into a scratch folder.
    fn archive_of(dir: &Path, entries: &[(&str, EntryType, &str)]) -> PathBuf {
        gzip(dir, &tar_of(entries))
    }

    /// Limits that nothing in a test comes near, so a test lowers only the one it is about.
    const ROOMY: Limits = Limits {
        unpacked_bytes: 10_000_000,
        entries: 1_000,
        file_bytes: 1_000_000,
    };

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
        let huge = "x".repeat(usize::try_from(LIMITS.file_bytes).unwrap() + 1);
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

    #[test]
    fn a_file_that_was_left_out_for_its_size_is_reported_by_path() {
        let (work, dest) = scratch();
        let big = format!("{WRAPPER}/docs/data.bin");
        let archive = archive_of(work.path(), &[(&big, EntryType::Regular, "xxxxxxxx")]);
        let limits = Limits {
            file_bytes: 4,
            ..ROOMY
        };

        let skipped = extract_within(&archive, &dest, &limits).unwrap();

        assert_eq!(skipped.too_large, [PathBuf::from("docs/data.bin")]);
    }

    #[test]
    fn an_archive_that_unpacks_to_more_than_the_limit_is_refused_in_the_middle_of_an_entry() {
        let (work, dest) = scratch();
        let big = format!("{WRAPPER}/a.txt");
        let archive = archive_of(
            work.path(),
            &[(&big, EntryType::Regular, &"x".repeat(5_000))],
        );
        let limits = Limits {
            unpacked_bytes: 2_000,
            ..ROOMY
        };

        let result = extract_within(&archive, &dest, &limits);

        assert!(matches!(result, Err(ArchiveError::TooLarge(2_000))));
    }

    #[test]
    fn an_archive_cut_by_the_limit_between_two_entries_is_refused_not_unpacked_as_a_smaller_one() {
        let (work, dest) = scratch();
        let first = format!("{WRAPPER}/a.txt");
        let second = format!("{WRAPPER}/b.txt");
        let tar = tar_of(&[
            (&first, EntryType::Regular, "one"),
            (&second, EntryType::Regular, "two"),
        ]);
        let archive = gzip(work.path(), &tar);
        // A header block and the block of the first file's data: the first entry is whole and the
        // limit falls exactly on the second entry's header.
        let limits = Limits {
            unpacked_bytes: 1_024,
            ..ROOMY
        };

        let result = extract_within(&archive, &dest, &limits);

        assert!(matches!(result, Err(ArchiveError::TooLarge(_))));
    }

    #[test]
    fn an_archive_exactly_at_the_limit_is_fine() {
        let (work, dest) = scratch();
        let file = format!("{WRAPPER}/a.txt");
        let tar = tar_of(&[(&file, EntryType::Regular, "one")]);
        let archive = gzip(work.path(), &tar);
        let limits = Limits {
            unpacked_bytes: tar.len() as u64,
            ..ROOMY
        };

        extract_within(&archive, &dest, &limits).unwrap();

        assert!(dest.join("a.txt").exists());
    }

    #[test]
    fn an_archive_with_too_many_entries_is_refused() {
        let (work, dest) = scratch();
        let names: Vec<String> = (0..4).map(|n| format!("{WRAPPER}/f{n}")).collect();
        let entries: Vec<(&str, EntryType, &str)> = names
            .iter()
            .map(|name| (name.as_str(), EntryType::Regular, "x"))
            .collect();
        let archive = archive_of(work.path(), &entries);
        let limits = Limits {
            entries: 3,
            ..ROOMY
        };

        let result = extract_within(&archive, &dest, &limits);

        assert!(matches!(result, Err(ArchiveError::TooManyEntries(3))));
    }

    #[test]
    fn codeloads_global_header_is_not_an_entry_that_is_unpacked() {
        let (work, dest) = scratch();
        let file = format!("{WRAPPER}/a.txt");
        // Codeload starts its archives with a pax global header carrying the commit id.
        let comment = "comment=0123456789abcdef0123456789abcdef01234567";
        let header = format!("{} {comment}\n", comment.len() + 4);
        let archive = archive_of(
            work.path(),
            &[
                ("pax_global_header", EntryType::XGlobalHeader, &header),
                (&file, EntryType::Regular, "kept"),
            ],
        );

        extract(&archive, &dest).unwrap();

        assert_eq!(fs::read_to_string(dest.join("a.txt")).unwrap(), "kept");
        assert!(!dest.join("pax_global_header").exists());
    }

    #[test]
    fn a_path_longer_than_a_tar_header_holds_is_unpacked_whole() {
        let (work, dest) = scratch();
        let folder = "deeply-nested-folder-name/".repeat(5);
        let path = format!("{WRAPPER}/{folder}file.txt");
        assert!(path.len() > 100);
        let mut builder = Builder::new(Vec::new());
        let mut header = Header::new_gnu();
        header.set_size(4);
        header.set_entry_type(EntryType::Regular);
        header.set_cksum();
        builder
            .append_data(&mut header, &path, &b"data"[..])
            .unwrap();
        let archive = gzip(work.path(), &builder.into_inner().unwrap());

        extract(&archive, &dest).unwrap();

        assert_eq!(
            fs::read_to_string(dest.join(format!("{folder}file.txt"))).unwrap(),
            "data"
        );
    }

    #[test]
    fn a_file_that_cannot_be_written_is_a_write_error_that_names_the_path() {
        let (work, dest) = scratch();
        let file = format!("{WRAPPER}/a.txt/b.txt");
        let blocker = format!("{WRAPPER}/a.txt");
        // `a.txt` is a file by the time `a.txt/b.txt` needs it to be a folder.
        let archive = archive_of(
            work.path(),
            &[
                (&blocker, EntryType::Regular, "x"),
                (&file, EntryType::Regular, "y"),
            ],
        );

        let result = extract(&archive, &dest);

        assert!(
            matches!(&result, Err(ArchiveError::Write { path, .. }) if path == Path::new("a.txt/b.txt")),
            "{result:?}"
        );
    }
}
