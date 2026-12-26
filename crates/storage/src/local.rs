//! [`StorageProvider`] on the local file system.

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::storage::StorageProvider;
use datara_shared::ids::ProjectId;
use sha2::{Digest, Sha256};

/// Keeps project files in `<root>/projects/<project id>/` (spec 8.1).
#[derive(Debug, Clone)]
pub struct LocalStorageProvider {
    root: PathBuf,
}

impl LocalStorageProvider {
    /// `root` is the application data folder.
    #[must_use]
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// Removes the temporary files of all the projects. Call it only when no job runs.
    pub fn clear_temporary_files(&self) {
        let projects = fs::read_dir(self.root.join("projects"));
        for project in projects.into_iter().flatten().flatten() {
            // A file that another program reads stays until the next start.
            let _ = fs::remove_dir_all(project.path().join("tmp"));
        }
    }

    /// Accepts only paths in the data folder, with no `..` components.
    fn check_inside_root(&self, path: &Path) -> Result<(), DomainError> {
        let has_parent = path.components().any(|c| c == Component::ParentDir);
        if has_parent || !path.starts_with(&self.root) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The file path is outside the application data folder.",
            )
            .with_detail(path.display().to_string()));
        }
        Ok(())
    }
}

impl StorageProvider for LocalStorageProvider {
    fn project_root(&self, project_id: ProjectId) -> PathBuf {
        self.root.join("projects").join(project_id.to_string())
    }

    fn create_project_directory(&self, project_id: ProjectId) -> Result<PathBuf, DomainError> {
        let path = self.project_root(project_id);
        fs::create_dir_all(&path).map_err(|e| io_error(&path, &e))?;
        Ok(path)
    }

    fn delete_project_directory(&self, project_id: ProjectId) -> Result<(), DomainError> {
        self.delete_directory(&self.project_root(project_id))
    }

    fn delete_directory(&self, path: &Path) -> Result<(), DomainError> {
        self.check_inside_root(path)?;
        match fs::remove_dir_all(path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(io_error(path, &e)),
            _ => Ok(()),
        }
    }

    fn delete_file(&self, path: &Path) -> Result<(), DomainError> {
        self.check_inside_root(path)?;
        match fs::remove_file(path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(io_error(path, &e)),
            _ => Ok(()),
        }
    }

    fn write_atomic(&self, path: &Path, contents: &[u8]) -> Result<(), DomainError> {
        self.check_inside_root(path)?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| io_error(parent, &e))?;
        }
        replace_file(path, contents)
    }

    fn write_export(&self, path: &Path, contents: &[u8]) -> Result<(), DomainError> {
        let has_parent = path.components().any(|c| c == Component::ParentDir);
        if has_parent || !path.is_absolute() {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Select a full file path.",
            ));
        }
        replace_file(path, contents)
    }

    fn calculate_hash(&self, path: &Path) -> Result<String, DomainError> {
        hash(path)
    }
}

pub(crate) fn hash(path: &Path) -> Result<String, DomainError> {
    let mut file = File::open(path).map_err(|e| io_error(path, &e))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0; 64 * 1024];
    loop {
        let count = file.read(&mut buffer).map_err(|e| io_error(path, &e))?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    let hex: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Ok(format!("sha256:{hex}"))
}

/// Writes a temporary file in the same folder, then renames it. A rename on one volume is atomic.
fn replace_file(path: &Path, contents: &[u8]) -> Result<(), DomainError> {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            "The file path is not valid.",
        ));
    };
    let temp = parent.join(format!(
        ".{}.{}.tmp",
        name.to_string_lossy(),
        uuid::Uuid::now_v7()
    ));
    let result = (|| {
        let mut file = File::create(&temp)?;
        file.write_all(contents)?;
        file.sync_all()?;
        fs::rename(&temp, path)
    })();
    result.map_err(|e| {
        // Ignore a failed cleanup: the write error is the error to report.
        let _ = fs::remove_file(&temp);
        io_error(path, &e)
    })
}

pub(crate) fn io_error(path: &Path, err: &io::Error) -> DomainError {
    let error = if err.kind() == io::ErrorKind::PermissionDenied {
        DomainError::new(ErrorCode::FileAccessDenied, "Datara cannot access a file.")
    } else {
        DomainError::new(
            ErrorCode::StorageError,
            "A file could not be read or saved.",
        )
    };
    error.with_detail(format!("{}: {err}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn provider() -> (tempfile::TempDir, LocalStorageProvider) {
        let dir = tempfile::tempdir().unwrap();
        let provider = LocalStorageProvider::new(dir.path());
        (dir, provider)
    }

    #[test]
    fn project_directory_is_created_and_deleted() {
        let (dir, storage) = provider();
        let id = ProjectId::new();
        let path = storage.create_project_directory(id).unwrap();
        assert_eq!(path, dir.path().join("projects").join(id.to_string()));
        assert!(path.is_dir());

        storage.delete_project_directory(id).unwrap();
        assert!(!path.exists());
        // A second delete finds no folder and is not an error.
        storage.delete_project_directory(id).unwrap();
    }

    #[test]
    fn only_the_temporary_files_are_removed() {
        let (dir, storage) = provider();
        let root = storage.create_project_directory(ProjectId::new()).unwrap();
        fs::create_dir_all(root.join("tmp/web-1")).unwrap();
        fs::write(root.join("tmp/web-1/a.csv"), "a").unwrap();
        fs::write(root.join("data.parquet"), "a").unwrap();
        storage.clear_temporary_files();
        assert!(!root.join("tmp").exists());
        assert!(root.join("data.parquet").exists());
        drop(dir);
    }

    #[test]
    fn write_atomic_creates_and_replaces_a_file() {
        let (dir, storage) = provider();
        let path = dir.path().join("projects").join("a").join("project.json");
        storage.write_atomic(&path, b"first").unwrap();
        storage.write_atomic(&path, b"second").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"second");
        // No temporary file stays in the folder.
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn write_atomic_rejects_paths_outside_the_root() {
        let (dir, storage) = provider();
        for path in [
            dir.path().join("..").join("escape.txt"),
            std::env::temp_dir().join("escape.txt"),
        ] {
            let err = storage.write_atomic(&path, b"x").unwrap_err();
            assert_eq!(err.code(), ErrorCode::ValidationFailed);
            let err = storage.delete_directory(&path).unwrap_err();
            assert_eq!(err.code(), ErrorCode::ValidationFailed);
        }
    }

    #[test]
    fn write_export_accepts_a_full_path_outside_the_root() {
        let (_dir, storage) = provider();
        let user = tempfile::tempdir().unwrap();
        let path = user.path().join("report.html");
        storage.write_export(&path, b"first").unwrap();
        storage.write_export(&path, b"second").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"second");
        assert_eq!(fs::read_dir(user.path()).unwrap().count(), 1);

        for path in [
            PathBuf::from("report.html"),
            user.path().join("..").join("x.html"),
        ] {
            let err = storage.write_export(&path, b"x").unwrap_err();
            assert_eq!(err.code(), ErrorCode::ValidationFailed);
        }
    }

    #[test]
    fn hash_is_sha256_hex() {
        let (dir, storage) = provider();
        let path = dir.path().join("abc.txt");
        fs::write(&path, b"abc").unwrap();
        assert_eq!(
            storage.calculate_hash(&path).unwrap(),
            "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn hash_of_a_missing_file_is_a_storage_error() {
        let (dir, storage) = provider();
        let err = storage
            .calculate_hash(&dir.path().join("missing"))
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::StorageError);
        assert!(err.detail().unwrap().contains("missing"));
    }
}
