//! Connections to database servers (`professional-evolution.md`, stage 14).

use std::path::Path;

use datara_shared::ids::ConnectionId;
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::error::{DomainError, ErrorCode};

/// The maximum number of characters in each text of a connection.
const MAX_CHARS: usize = 200;

/// The maximum number of characters in a query.
const MAX_QUERY_CHARS: usize = 100_000;

/// The type of a database server.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DatabaseKind {
    Postgres,
    /// MySQL and MariaDB.
    MySql,
    SqlServer,
    Oracle,
}

/// How a connection protects the data on the network.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Security {
    /// Encrypt, and check the certificate of the server.
    Verify,
    /// Encrypt, and do not check the certificate.
    Encrypt,
    Off,
}

/// The address of a server and its user. The password is in the [`PasswordStore`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Server {
    pub kind: DatabaseKind,
    pub host: String,
    /// `None` uses the usual port of the server.
    pub port: Option<u16>,
    /// The database, or the service name of Oracle.
    pub database: String,
    /// Empty for the Windows account in SQL Server.
    pub user: String,
    pub security: Security,
}

/// A server that the user saved. All projects can use it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Connection {
    pub id: ConnectionId,
    pub name: String,
    pub server: Server,
    pub created_at: Timestamp,
}

impl Connection {
    /// Checks and trims the texts.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if a necessary text is empty, too long, or has control characters.
    pub fn new(
        id: ConnectionId,
        name: &str,
        server: Server,
        created_at: Timestamp,
    ) -> Result<Self, DomainError> {
        let text = |label: &str, value: &str, necessary: bool| {
            let value = value.trim();
            if value.is_empty() && necessary {
                return Err(invalid(format!("Enter the {label}.")));
            }
            if value.chars().count() > MAX_CHARS || value.chars().any(char::is_control) {
                return Err(invalid(format!("The {label} is not valid.")));
            }
            Ok(value.to_owned())
        };
        let kind = server.kind;
        Ok(Self {
            id,
            name: text("name", name, true)?,
            server: Server {
                host: text("server", &server.host, true)?,
                database: text(
                    "database",
                    &server.database,
                    matches!(kind, DatabaseKind::Postgres | DatabaseKind::Oracle),
                )?,
                user: text("user", &server.user, kind != DatabaseKind::SqlServer)?,
                ..server
            },
            created_at,
        })
    }
}

/// How a refresh finds the new rows of a query.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Incremental {
    /// A column that grows in each new row or change, for example the date of the last change.
    pub column: String,
    /// The column that identifies a row. A new row takes the place of the old row with the same
    /// key. `None` for a table that only gets new rows.
    pub key: Option<String>,
}

/// One table or view of a server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RemoteTable {
    pub schema: String,
    pub name: String,
    /// The query that reads the complete table.
    pub query: String,
}

/// A read of a query into a Parquet file.
#[derive(Debug)]
pub struct RemoteRead<'a> {
    pub query: &'a str,
    /// The maximum number of rows, for a preview.
    pub limit: Option<usize>,
    pub sync: Option<&'a Incremental>,
    /// The result of the last read. With `sync`, the reader gets only the new rows.
    pub previous: Option<&'a Path>,
    pub output: &'a Path,
}

/// Checks the size of a query. The worker checks that it only reads.
///
/// # Errors
///
/// `VALIDATION_FAILED`.
pub fn check_query(query: &str) -> Result<(), DomainError> {
    if query.trim().is_empty() {
        return Err(invalid("Select a table or write a query.".to_owned()));
    }
    if query.chars().count() > MAX_QUERY_CHARS {
        return Err(invalid("The query is too long.".to_owned()));
    }
    Ok(())
}

fn invalid(message: String) -> DomainError {
    DomainError::new(ErrorCode::ValidationFailed, message)
}

/// Stores the connections, without their passwords.
pub trait ConnectionRepository: Send + Sync {
    /// Adds a connection, or replaces the connection with the same id.
    fn save(&self, connection: &Connection)
    -> impl Future<Output = Result<(), DomainError>> + Send;

    fn get(
        &self,
        id: ConnectionId,
    ) -> impl Future<Output = Result<Option<Connection>, DomainError>> + Send;

    /// Returns the connections in name order.
    fn list(&self) -> impl Future<Output = Result<Vec<Connection>, DomainError>> + Send;

    fn delete(&self, id: ConnectionId) -> impl Future<Output = Result<(), DomainError>> + Send;
}

/// Keeps the passwords in the credential store of the operating system.
pub trait PasswordStore: Send + Sync {
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the store cannot be read.
    fn get(&self, id: ConnectionId) -> Result<Option<String>, DomainError>;

    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    fn set(&self, id: ConnectionId, password: &str) -> Result<(), DomainError>;

    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    fn delete(&self, id: ConnectionId) -> Result<(), DomainError>;
}

/// Reads a database server. It never changes the server.
pub trait DatabaseReader: Send + Sync {
    /// Connects and returns the version text of the server.
    fn test(
        &self,
        server: &Server,
        password: Option<&str>,
    ) -> impl Future<Output = Result<String, DomainError>> + Send;

    /// Returns the tables and views that the user can read.
    fn tables(
        &self,
        server: &Server,
        password: Option<&str>,
    ) -> impl Future<Output = Result<Vec<RemoteTable>, DomainError>> + Send;

    /// Reads a query into a Parquet file.
    fn read(
        &self,
        server: &Server,
        password: Option<&str>,
        read: RemoteRead<'_>,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server(kind: DatabaseKind, database: &str, user: &str) -> Server {
        Server {
            kind,
            host: " db.local ".into(),
            port: None,
            database: database.into(),
            user: user.into(),
            security: Security::Verify,
        }
    }

    #[test]
    fn a_connection_needs_the_texts_of_its_server() {
        let new = |name: &str, server| {
            Connection::new(ConnectionId::new(), name, server, Timestamp::UNIX_EPOCH)
        };
        let good = new("Sales", server(DatabaseKind::Postgres, "shop", "ana")).unwrap();
        assert_eq!(good.server.host, "db.local");
        // SQL Server can use the Windows account and the default database.
        assert!(new("Sales", server(DatabaseKind::SqlServer, "", "")).is_ok());
        for bad in [
            new(" ", server(DatabaseKind::Postgres, "shop", "ana")),
            new("Sales", server(DatabaseKind::Postgres, "", "ana")),
            new("Sales", server(DatabaseKind::MySql, "shop", "")),
            new("Sales", server(DatabaseKind::Oracle, "a\nb", "ana")),
        ] {
            assert_eq!(bad.unwrap_err().code(), ErrorCode::ValidationFailed);
        }
        assert!(check_query(" ").is_err());
    }
}
