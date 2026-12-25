//! The port for files in the application data folder (spec 11.3).

use std::path::{Path, PathBuf};

use datara_shared::ids::ProjectId;

use crate::error::DomainError;

/// Gives controlled access to the files in the application data folder.
///
/// The operations are synchronous because they are small. Run long file work
/// outside the async runtime.
pub trait StorageProvider: Send + Sync {
    /// Returns the folder of a project. The folder can be missing.
    fn project_root(&self, project_id: ProjectId) -> PathBuf;

    /// Creates the folder of a project and returns its path.
    ///
    /// # Errors
    ///
    /// `FILE_ACCESS_DENIED` or `STORAGE_ERROR` if the folder cannot be created.
    fn create_project_directory(&self, project_id: ProjectId) -> Result<PathBuf, DomainError>;

    /// Removes the folder of a project and all its files. A missing folder is not an error.
    ///
    /// # Errors
    ///
    /// `FILE_ACCESS_DENIED` or `STORAGE_ERROR` if the folder cannot be removed.
    fn delete_project_directory(&self, project_id: ProjectId) -> Result<(), DomainError>;

    /// Removes a folder in the data folder and all its files. A missing folder is not an error.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if `path` is outside the data folder, else an I/O error code.
    fn delete_directory(&self, path: &Path) -> Result<(), DomainError>;

    /// Removes one file in the data folder. A missing file is not an error.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if `path` is outside the data folder, else an I/O error code.
    fn delete_file(&self, path: &Path) -> Result<(), DomainError>;

    /// Writes a file so that readers see the old contents or the new contents, never a part.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if `path` is outside the data folder, else an I/O error code.
    fn write_atomic(&self, path: &Path, contents: &[u8]) -> Result<(), DomainError>;

    /// Writes an export like [`Self::write_atomic`], to a file that the user selected in the save
    /// dialog. The caller checks the type of the file.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if `path` is not a full path, else an I/O error code.
    fn write_export(&self, path: &Path, contents: &[u8]) -> Result<(), DomainError>;

    /// Returns the SHA-256 hash of a file as `sha256:<lowercase hex>`.
    ///
    /// # Errors
    ///
    /// `FILE_ACCESS_DENIED` or `STORAGE_ERROR` if the file cannot be read.
    fn calculate_hash(&self, path: &Path) -> Result<String, DomainError>;
}
