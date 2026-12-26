//! SQLite implementation of [`ConnectionRepository`].

use datara_domain::connection::{Connection, ConnectionRepository};
use datara_domain::error::DomainError;
use datara_shared::ids::ConnectionId;
use sqlx::SqlitePool;
use sqlx::sqlite::SqliteRow;

use super::visual_repository::{json, parse, text};
use super::{format_timestamp, parse_timestamp, storage_error};

/// Stores connections in the `connections` table.
#[derive(Debug, Clone)]
pub struct SqliteConnectionRepository {
    pool: SqlitePool,
}

impl SqliteConnectionRepository {
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

impl ConnectionRepository for SqliteConnectionRepository {
    async fn save(&self, connection: &Connection) -> Result<(), DomainError> {
        let server = serde_json::to_string(&connection.server).map_err(|e| storage_error(&e))?;
        sqlx::query(
            "INSERT INTO connections (id, name, server, created_at) VALUES (?, ?, ?, ?) \
             ON CONFLICT (id) DO UPDATE SET name = excluded.name, server = excluded.server",
        )
        .bind(connection.id.to_string())
        .bind(&connection.name)
        .bind(server)
        .bind(format_timestamp(connection.created_at))
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn get(&self, id: ConnectionId) -> Result<Option<Connection>, DomainError> {
        sqlx::query("SELECT id, name, server, created_at FROM connections WHERE id = ?")
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| storage_error(&e))?
            .as_ref()
            .map(from_row)
            .transpose()
    }

    async fn list(&self) -> Result<Vec<Connection>, DomainError> {
        sqlx::query(
            "SELECT id, name, server, created_at FROM connections ORDER BY name COLLATE NOCASE, id",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?
        .iter()
        .map(from_row)
        .collect()
    }

    async fn delete(&self, id: ConnectionId) -> Result<(), DomainError> {
        sqlx::query("DELETE FROM connections WHERE id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await
            .map_err(|e| storage_error(&e))?;
        Ok(())
    }
}

fn from_row(row: &SqliteRow) -> Result<Connection, DomainError> {
    Ok(Connection {
        id: parse(row, "id")?,
        name: text(row, "name")?,
        server: json(row, "server")?,
        created_at: parse_timestamp(&text(row, "created_at")?)?,
    })
}

#[cfg(test)]
mod tests {
    use datara_domain::connection::{DatabaseKind, Security, Server};
    use jiff::Timestamp;

    use super::*;

    #[tokio::test]
    async fn a_connection_is_saved_changed_and_deleted() {
        let pool = super::super::open_in_memory().await.unwrap();
        let connections = SqliteConnectionRepository::new(pool);
        let server = Server {
            kind: DatabaseKind::SqlServer,
            host: "db.local".into(),
            port: Some(1433),
            database: "shop".into(),
            user: String::new(),
            security: Security::Encrypt,
        };
        let id = ConnectionId::new();
        let mut connection = Connection::new(id, "Sales", server, Timestamp::UNIX_EPOCH).unwrap();
        connections.save(&connection).await.unwrap();
        connection.name = "Sales 2".into();
        connections.save(&connection).await.unwrap();
        assert_eq!(connections.get(id).await.unwrap(), Some(connection.clone()));
        assert_eq!(connections.list().await.unwrap(), [connection]);
        connections.delete(id).await.unwrap();
        assert_eq!(connections.get(id).await.unwrap(), None);
    }
}
