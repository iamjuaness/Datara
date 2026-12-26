//! Connection use cases (`professional-evolution.md`, stage 14): save a server, see its tables and
//! read a query.

use datara_domain::connection::{
    Connection, ConnectionRepository, DatabaseReader, PasswordStore, RemoteRead, RemoteTable,
    Server, check_query,
};
use datara_domain::error::{DomainError, ErrorCode};
use datara_shared::ids::ConnectionId;

/// Reads a query of a saved connection into a file. The import and the refresh use it.
pub trait RemoteSource: Send + Sync {
    /// Returns the name of the connection. A project of another computer has an id that this computer
    /// does not know. Then the only connection with this `name` reads the query.
    fn fetch(
        &self,
        id: ConnectionId,
        name: Option<&str>,
        read: RemoteRead<'_>,
    ) -> impl Future<Output = Result<String, DomainError>> + Send;
}

/// Runs the connection use cases.
#[derive(Debug, Clone)]
pub struct ConnectionService<C, K, W> {
    connections: C,
    passwords: K,
    reader: W,
}

impl<C, K, W> ConnectionService<C, K, W>
where
    C: ConnectionRepository,
    K: PasswordStore,
    W: DatabaseReader,
{
    #[must_use]
    pub fn new(connections: C, passwords: K, reader: W) -> Self {
        Self {
            connections,
            passwords,
            reader,
        }
    }

    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn list(&self) -> Result<Vec<Connection>, DomainError> {
        self.connections.list().await
    }

    /// Connects to the server, and saves the connection only if the server accepts it. With an
    /// `id`, it changes that connection, and no `password` keeps the saved one.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` with the message of the server, `WORKER_UNAVAILABLE` or `STORAGE_ERROR`.
    pub async fn save(
        &self,
        id: Option<ConnectionId>,
        name: &str,
        server: Server,
        password: Option<String>,
    ) -> Result<Connection, DomainError> {
        let saved = match id {
            Some(id) => Some(self.connection(id, None).await?),
            None => None,
        };
        let connection = Connection::new(
            id.unwrap_or_default(),
            name,
            server,
            saved.as_ref().map_or_else(crate::now, |c| c.created_at),
        )?;
        let password = match (password, &saved) {
            (Some(password), _) => Some(password),
            // A saved password goes only to the server and the user that it belongs to.
            (None, Some(old))
                if (&old.server.host, old.server.port, &old.server.user)
                    == (
                        &connection.server.host,
                        connection.server.port,
                        &connection.server.user,
                    ) =>
            {
                self.passwords.get(old.id)?
            }
            (None, Some(_)) => {
                return Err(DomainError::new(
                    ErrorCode::ValidationFailed,
                    "Enter the password again, because the server or the user changed.",
                ));
            }
            (None, None) => None,
        };
        self.reader
            .test(&connection.server, password.as_deref())
            .await?;
        match password.as_deref() {
            Some(password) if !password.is_empty() => {
                self.passwords.set(connection.id, password)?
            }
            _ => self.passwords.delete(connection.id)?,
        }
        if let Err(error) = self.connections.save(&connection).await {
            if saved.is_none() {
                let _ = self.passwords.delete(connection.id);
            }
            return Err(error);
        }
        Ok(connection)
    }

    /// Deletes a connection and its password. The tables that came from it stay in their projects.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn delete(&self, id: ConnectionId) -> Result<(), DomainError> {
        self.passwords.delete(id)?;
        self.connections.delete(id).await
    }

    /// Returns the tables and views of the server.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` with the message of the server, `WORKER_UNAVAILABLE` or `STORAGE_ERROR`.
    pub async fn tables(&self, id: ConnectionId) -> Result<Vec<RemoteTable>, DomainError> {
        let connection = self.connection(id, None).await?;
        let password = self.passwords.get(id)?;
        self.reader
            .tables(&connection.server, password.as_deref())
            .await
    }

    async fn connection(
        &self,
        id: ConnectionId,
        name: Option<&str>,
    ) -> Result<Connection, DomainError> {
        if let Some(connection) = self.connections.get(id).await? {
            return Ok(connection);
        }
        let Some(name) = name else {
            return Err(invalid("The connection is not there."));
        };
        let mut same = self.connections.list().await?;
        same.retain(|c| c.name == name);
        // With two connections of this name, Datara does not guess the server.
        match same.pop() {
            Some(connection) if same.is_empty() => Ok(connection),
            _ => Err(invalid(&format!(
                "The connection of this table is not there. Make one connection with the name \"{name}\", then refresh again."
            ))),
        }
    }
}

impl<C, K, W> RemoteSource for ConnectionService<C, K, W>
where
    C: ConnectionRepository,
    K: PasswordStore,
    W: DatabaseReader,
{
    async fn fetch(
        &self,
        id: ConnectionId,
        name: Option<&str>,
        read: RemoteRead<'_>,
    ) -> Result<String, DomainError> {
        check_query(read.query)?;
        let connection = self.connection(id, name).await?;
        let password = self.passwords.get(connection.id)?;
        self.reader
            .read(&connection.server, password.as_deref(), read)
            .await?;
        Ok(connection.name)
    }
}

fn invalid(message: &str) -> DomainError {
    DomainError::new(ErrorCode::ValidationFailed, message)
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    use datara_domain::connection::{DatabaseKind, Security};

    use super::*;

    #[derive(Default, Clone)]
    struct Memory(
        Arc<Mutex<HashMap<ConnectionId, Connection>>>,
        Arc<Mutex<HashMap<ConnectionId, String>>>,
    );

    impl ConnectionRepository for Memory {
        async fn save(&self, connection: &Connection) -> Result<(), DomainError> {
            let mut all = self.0.lock().unwrap();
            all.insert(connection.id, connection.clone());
            Ok(())
        }
        async fn get(&self, id: ConnectionId) -> Result<Option<Connection>, DomainError> {
            Ok(self.0.lock().unwrap().get(&id).cloned())
        }
        async fn list(&self) -> Result<Vec<Connection>, DomainError> {
            Ok(self.0.lock().unwrap().values().cloned().collect())
        }
        async fn delete(&self, id: ConnectionId) -> Result<(), DomainError> {
            self.0.lock().unwrap().remove(&id);
            Ok(())
        }
    }

    impl PasswordStore for Memory {
        fn get(&self, id: ConnectionId) -> Result<Option<String>, DomainError> {
            Ok(self.1.lock().unwrap().get(&id).cloned())
        }
        fn set(&self, id: ConnectionId, password: &str) -> Result<(), DomainError> {
            self.1.lock().unwrap().insert(id, password.to_owned());
            Ok(())
        }
        fn delete(&self, id: ConnectionId) -> Result<(), DomainError> {
            self.1.lock().unwrap().remove(&id);
            Ok(())
        }
    }

    /// A server that accepts one password.
    #[derive(Clone)]
    struct OnePassword;

    impl DatabaseReader for OnePassword {
        async fn test(&self, _: &Server, password: Option<&str>) -> Result<String, DomainError> {
            match password {
                Some("good") => Ok("Test 1.0".into()),
                _ => Err(DomainError::new(ErrorCode::ValidationFailed, "refused")),
            }
        }
        async fn tables(
            &self,
            _: &Server,
            _: Option<&str>,
        ) -> Result<Vec<RemoteTable>, DomainError> {
            Ok(vec![])
        }
        async fn read(
            &self,
            _: &Server,
            _: Option<&str>,
            _: RemoteRead<'_>,
        ) -> Result<(), DomainError> {
            Ok(())
        }
    }

    fn server(host: &str) -> Server {
        Server {
            kind: DatabaseKind::Postgres,
            host: host.into(),
            port: None,
            database: "shop".into(),
            user: "ana".into(),
            security: Security::Verify,
        }
    }

    #[tokio::test]
    async fn only_a_connection_that_works_is_saved() {
        let memory = Memory::default();
        let service = ConnectionService::new(memory.clone(), memory.clone(), OnePassword);
        let bad = service
            .save(None, "Sales", server("a"), Some("bad".into()))
            .await;
        assert_eq!(bad.unwrap_err().message(), "refused");
        assert!(memory.0.lock().unwrap().is_empty() && memory.1.lock().unwrap().is_empty());

        let saved = service
            .save(None, "Sales", server("a"), Some("good".into()))
            .await
            .unwrap();
        // A new name keeps the password. Another server must not get it.
        let id = Some(saved.id);
        let renamed = service.save(id, "Shop", server("a"), None).await.unwrap();
        assert_eq!((renamed.id, renamed.name.as_str()), (saved.id, "Shop"));
        let moved = service.save(id, "Shop", server("evil"), None).await;
        assert!(moved.unwrap_err().message().contains("password again"));

        service.delete(saved.id).await.unwrap();
        assert!(memory.0.lock().unwrap().is_empty() && memory.1.lock().unwrap().is_empty());
        assert!(service.tables(saved.id).await.is_err());
    }
}
