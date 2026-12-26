//! Connection commands: `connection_list`, `connection_save`, `connection_delete`,
//! `connection_tables`, `connection_preview` and `connection_import`
//! (`professional-evolution.md`, stage 14).

use datara_application::connections::ConnectionService;
use datara_application::imports::{IMPORT_OPERATION, RemoteImport};
use datara_domain::connection::{Connection, Incremental, RemoteTable, Server};
use datara_infrastructure::python::PythonWorker;
use datara_shared::ids::{ConnectionId, ProjectId};
use datara_storage::sqlite::SqliteConnectionRepository;
use serde::Serialize;
use tauri::State;

use crate::commands::imports::{Imports, PreviewDto};
use crate::commands::jobs::{JobDto, Jobs};
use crate::error::IpcError;

#[cfg(not(test))]
type Passwords = datara_infrastructure::ai::KeyringStore;
#[cfg(not(test))]
type Reader = PythonWorker;
// The tests never use a server or the credential store of the computer.
#[cfg(test)]
type Passwords = fakes::MemoryPasswords;
#[cfg(test)]
type Reader = fakes::FileServer;

/// The connection service that the app keeps in its state.
pub type Connections = ConnectionService<SqliteConnectionRepository, Passwords, Reader>;

/// Makes the connection service of the app.
#[must_use]
pub fn service(connections: SqliteConnectionRepository, worker: PythonWorker) -> Connections {
    #[cfg(not(test))]
    let (passwords, reader) = (Passwords::new("datara"), worker);
    #[cfg(test)]
    let (passwords, reader, _) = (Passwords::default(), Reader::default(), worker);
    ConnectionService::new(connections, passwords, reader)
}

/// A saved connection. It never has the password.
#[derive(Debug, Serialize)]
pub struct ConnectionDto {
    pub id: String,
    pub name: String,
    #[serde(flatten)]
    pub server: Server,
}

impl From<Connection> for ConnectionDto {
    fn from(connection: Connection) -> Self {
        Self {
            id: connection.id.to_string(),
            name: connection.name,
            server: connection.server,
        }
    }
}

/// Returns the connections in name order.
#[tauri::command]
pub async fn connection_list(
    connections: State<'_, Connections>,
) -> Result<Vec<ConnectionDto>, IpcError> {
    let all = connections.list().await?;
    Ok(all.into_iter().map(ConnectionDto::from).collect())
}

/// Connects to a server, and saves the connection if the server accepts it. With `connection_id`,
/// it changes that connection. A `null` password keeps the saved one.
#[tauri::command]
pub async fn connection_save(
    connections: State<'_, Connections>,
    connection_id: Option<ConnectionId>,
    name: String,
    server: Server,
    password: Option<String>,
) -> Result<ConnectionDto, IpcError> {
    Ok(connections
        .save(connection_id, &name, server, password)
        .await?
        .into())
}

/// Deletes a connection and its password. The tables that came from it stay.
#[tauri::command]
pub async fn connection_delete(
    connections: State<'_, Connections>,
    connection_id: ConnectionId,
) -> Result<(), IpcError> {
    Ok(connections.delete(connection_id).await?)
}

/// Returns the tables and views of a server, each with the query that reads it.
#[tauri::command]
pub async fn connection_tables(
    connections: State<'_, Connections>,
    connection_id: ConnectionId,
) -> Result<Vec<RemoteTable>, IpcError> {
    Ok(connections.tables(connection_id).await?)
}

/// Runs a query on a server and returns its first rows.
#[tauri::command]
pub async fn connection_preview(
    connections: State<'_, Connections>,
    imports: State<'_, Imports>,
    project_id: ProjectId,
    connection_id: ConnectionId,
    query: String,
) -> Result<PreviewDto, IpcError> {
    Ok(imports
        .preview_remote(connections.inner(), project_id, connection_id, &query)
        .await?
        .into())
}

/// Starts a job that reads a query into a new dataset. The job result is the dataset ID.
#[expect(
    clippy::too_many_arguments,
    reason = "each argument is a field of the request"
)]
#[tauri::command]
pub async fn connection_import(
    connections: State<'_, Connections>,
    imports: State<'_, Imports>,
    jobs: State<'_, Jobs>,
    project_id: ProjectId,
    connection_id: ConnectionId,
    name: String,
    query: String,
    incremental: Option<Incremental>,
) -> Result<JobDto, IpcError> {
    let request = imports
        .prepare_remote(RemoteImport {
            project_id,
            connection_id,
            name,
            query,
            incremental,
        })
        .await?;
    let label = format!("Import {}", request.name);
    let (service, remote) = (imports.inner().clone(), connections.inner().clone());
    let job = jobs
        .submit(
            project_id,
            IMPORT_OPERATION,
            &label,
            move |job| async move {
                let dataset = service.run_remote(&remote, request, &job).await?;
                Ok(Some(dataset.id.to_string()))
            },
        )
        .await?;
    Ok(job.into())
}

#[cfg(test)]
pub mod fakes {
    use std::collections::HashMap;
    use std::path::Path;
    use std::sync::{Arc, Mutex};

    use datara_domain::connection::{
        DatabaseReader, PasswordStore, RemoteRead, RemoteTable, Server,
    };
    use datara_domain::error::{DomainError, ErrorCode};
    use datara_shared::ids::ConnectionId;

    #[derive(Debug, Clone, Default)]
    pub struct MemoryPasswords(Arc<Mutex<HashMap<ConnectionId, String>>>);

    impl PasswordStore for MemoryPasswords {
        fn get(&self, id: ConnectionId) -> Result<Option<String>, DomainError> {
            Ok(self.0.lock().unwrap().get(&id).cloned())
        }
        fn set(&self, id: ConnectionId, password: &str) -> Result<(), DomainError> {
            self.0.lock().unwrap().insert(id, password.to_owned());
            Ok(())
        }
        fn delete(&self, id: ConnectionId) -> Result<(), DomainError> {
            self.0.lock().unwrap().remove(&id);
            Ok(())
        }
    }

    /// A server in place of the worker. Its host is a Parquet file, and each read gives that file.
    #[derive(Debug, Clone, Default)]
    pub struct FileServer {
        /// For each read, `true` if it had a previous result.
        pub reads: Arc<Mutex<Vec<bool>>>,
        /// The errors of the next reads.
        pub errors: Arc<Mutex<Vec<ErrorCode>>>,
    }

    impl DatabaseReader for FileServer {
        async fn test(&self, _: &Server, password: Option<&str>) -> Result<String, DomainError> {
            match password {
                Some("test-1") => Ok("Test 1.0".into()),
                _ => Err(DomainError::new(
                    ErrorCode::ValidationFailed,
                    "PostgreSQL: password authentication failed.",
                )),
            }
        }

        async fn tables(
            &self,
            _: &Server,
            _: Option<&str>,
        ) -> Result<Vec<RemoteTable>, DomainError> {
            Ok(vec![RemoteTable {
                schema: "public".into(),
                name: "orders".into(),
                query: "SELECT * FROM \"public\".\"orders\"".into(),
            }])
        }

        async fn read(
            &self,
            server: &Server,
            _: Option<&str>,
            read: RemoteRead<'_>,
        ) -> Result<(), DomainError> {
            assert!(read.previous.is_none_or(Path::is_file));
            self.reads.lock().unwrap().push(read.previous.is_some());
            if let Some(code) = self.errors.lock().unwrap().pop() {
                return Err(DomainError::new(code, "PostgreSQL: no answer."));
            }
            std::fs::create_dir_all(read.output.parent().unwrap()).unwrap();
            std::fs::copy(&server.host, read.output).unwrap();
            Ok(())
        }
    }
}
