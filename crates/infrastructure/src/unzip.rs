//! Reads the files of a ZIP file. The paths in the ZIP never become paths on the disk.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, BufReader, Read};
use std::path::{Path, PathBuf};

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::import::ZipEntry;
use zip::ZipArchive;
use zip::result::ZipError;

/// The names and the sizes of the files, in the order of the ZIP. It leaves out the folders, and
/// the hidden files that macOS adds.
pub(crate) fn files(path: &Path) -> Result<Vec<ZipEntry>, DomainError> {
    let mut zip = open(path)?;
    let mut files = Vec::new();
    for index in 0..zip.len() {
        let entry = zip.by_index_raw(index).map_err(|e| damaged(&e))?;
        let name = entry.name().map_err(|e| damaged(&e))?.into_owned();
        let hidden = name.split(['/', '\\']).any(|part| {
            (part.starts_with('.') && !part.trim_matches('.').is_empty()) || part == "__MACOSX"
        });
        if entry.is_dir() || hidden {
            continue;
        }
        if entry.encrypted() {
            return Err(failed(
                "The ZIP file has a password. Extract it with its password, and import the files.",
            ));
        }
        files.push(ZipEntry {
            size: entry.size(),
            name,
        });
    }
    Ok(files)
}

/// Writes the files with these names into `folder`, and returns their paths in the same order.
pub(crate) fn unpack(
    path: &Path,
    names: &[String],
    folder: &Path,
) -> Result<Vec<PathBuf>, DomainError> {
    let mut zip = open(path)?;
    fs::create_dir_all(folder).map_err(|e| not_saved(&e))?;
    let mut paths = Vec::with_capacity(names.len());
    for (name, file) in names.iter().zip(file_names(names)) {
        let mut entry = zip.by_name(name).map_err(|e| damaged(&e))?;
        let size = entry.size();
        let target = folder.join(file);
        let mut output = File::create(&target).map_err(|e| not_saved(&e))?;
        // A ZIP that hides its real size can fill the disk.
        let written =
            io::copy(&mut entry.by_ref().take(size + 1), &mut output).map_err(|e| not_saved(&e))?;
        if written != size {
            return Err(failed("The ZIP file is damaged. Download it again."));
        }
        paths.push(target);
    }
    Ok(paths)
}

/// One different file name for each name. Files with an equal name in different folders get the
/// name of their folder, for example `train_VS.csv` and `test_VS.csv`.
fn file_names(names: &[String]) -> Vec<String> {
    let parts = |name: &str| {
        let mut parts = name.rsplit(['/', '\\']).filter(|p| !p.is_empty());
        let file = parts.next().unwrap_or("file").to_owned();
        (file, parts.next().map(str::to_owned))
    };
    let stem = |file: &str| {
        let file = Path::new(file).file_stem().unwrap_or_default();
        file.to_string_lossy().to_lowercase()
    };
    let stems: Vec<String> = names.iter().map(|n| stem(&parts(n).0)).collect();
    let mut used = HashSet::new();
    names
        .iter()
        .zip(&stems)
        .map(|(name, own)| {
            let (file, folder) = parts(name);
            let equal = stems.iter().filter(|s| *s == own).count() > 1;
            let base = match folder {
                Some(folder) if equal => format!("{folder}_{file}"),
                _ => file,
            };
            let base: String = base
                .chars()
                .map(|c| {
                    if c.is_control() || r#"<>:"|?*"#.contains(c) {
                        '_'
                    } else {
                        c
                    }
                })
                .collect();
            (1..)
                .map(|n| {
                    if n == 1 {
                        base.clone()
                    } else {
                        format!("{n}_{base}")
                    }
                })
                .find(|name| used.insert(name.to_lowercase()))
                .unwrap_or_default()
        })
        .collect()
}

fn open(path: &Path) -> Result<ZipArchive<BufReader<File>>, DomainError> {
    let file = File::open(path).map_err(|e| crate::polars::open_error(path, &e))?;
    ZipArchive::new(BufReader::new(file)).map_err(|e| damaged(&e))
}

fn failed(message: &str) -> DomainError {
    DomainError::new(ErrorCode::ImportFailed, message)
}

fn damaged(error: &ZipError) -> DomainError {
    failed("Datara cannot read the ZIP file. It is damaged, or it uses a compression that Datara does not read.")
        .with_detail(error.to_string())
}

fn not_saved(error: &io::Error) -> DomainError {
    failed("Datara cannot extract the ZIP file. Examine the free space of the disk, or download the file again.")
        .with_detail(error.to_string())
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use zip::ZipWriter;
    use zip::write::SimpleFileOptions;

    use super::*;

    fn zip(folder: &Path, files: &[(&str, &str)]) -> PathBuf {
        let path = folder.join("data.zip");
        let mut zip = ZipWriter::new(File::create(&path).unwrap());
        for (name, text) in files {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        path
    }

    #[test]
    fn files_with_equal_names_get_the_name_of_their_folder() {
        let folder = tempfile::tempdir().unwrap();
        let path = zip(
            folder.path(),
            &[
                ("train.csv", "a"),
                ("train/VS.csv", "b"),
                ("test/VS.csv", "c"),
                ("__MACOSX/._train.csv", "x"),
                ("test/.DS_Store", "x"),
            ],
        );
        let names: Vec<String> = files(&path).unwrap().into_iter().map(|f| f.name).collect();
        assert_eq!(names, ["train.csv", "train/VS.csv", "test/VS.csv"]);
        let out = folder.path().join("out");
        let paths = unpack(&path, &names, &out).unwrap();
        let read: Vec<String> = paths
            .iter()
            .map(|p| fs::read_to_string(p).unwrap())
            .collect();
        assert_eq!(read, ["a", "b", "c"]);
        let of = |p: &PathBuf| p.file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(
            paths.iter().map(of).collect::<Vec<_>>(),
            ["train.csv", "train_VS.csv", "test_VS.csv"]
        );
    }

    #[test]
    fn a_path_of_the_zip_never_leaves_the_folder() {
        let names = [
            "../../evil.csv",
            "C:\\Windows\\evil.csv",
            "a/../evil.csv",
            "x:y?.csv",
        ];
        let names: Vec<String> = names.iter().map(|n| (*n).to_owned()).collect();
        let files = file_names(&names);
        assert!(
            files.iter().all(|f| !f.contains(['/', '\\', ':'])),
            "{files:?}"
        );
        assert_eq!(files.iter().collect::<HashSet<_>>().len(), 4, "{files:?}");

        let folder = tempfile::tempdir().unwrap();
        let path = zip(folder.path(), &[("../evil.csv", "x")]);
        let out = folder.path().join("out");
        let paths = unpack(&path, &["../evil.csv".to_owned()], &out).unwrap();
        assert_eq!(paths, [out.join("evil.csv")]);
        assert!(!folder.path().join("evil.csv").exists());
    }

    #[test]
    fn a_zip_with_a_password_gives_a_message() {
        let folder = tempfile::tempdir().unwrap();
        let path = zip(folder.path(), &[("a.csv", "a")]);
        let mut bytes = fs::read(&path).unwrap();
        // The first bit of the flags in the central directory tells that the file has a password.
        let entry = bytes.windows(4).rposition(|w| w == b"PK\x01\x02").unwrap();
        bytes[entry + 8] |= 1;
        fs::write(&path, bytes).unwrap();
        let error = files(&path).unwrap_err();
        assert!(error.to_string().contains("password"), "{error}");
    }

    #[test]
    fn a_file_that_is_not_a_zip_gives_a_message() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("bad.zip");
        fs::write(&path, "not a zip").unwrap();
        let error = files(&path).unwrap_err();
        assert_eq!(error.code(), ErrorCode::ImportFailed);
        assert!(files(&folder.path().join("none.zip")).is_err());
    }
}
