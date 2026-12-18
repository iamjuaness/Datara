# datara-storage

## Responsibility

Persistence and repositories for metadata (SQLite) and datasets (Parquet).

## Allowed dependencies

- `datara-domain`, `datara-shared`, `sqlx` (SQLite), `chrono`.

## Forbidden dependencies

- `datara-application`, `datara-infrastructure`.
- Tauri.

## Public contracts

- `sqlite::open(path)`: opens or creates the metadata database and applies the migrations.
- `sqlite::open_in_memory()`: an in-memory database for tests.
- `sqlite::SqliteProjectRepository`: implements `ProjectRepository`.

## Database rules

- Migrations are in `migrations/`. Name a new file `NNNN_description.sql`. Never change a migration after it is merged.
- Tables are `STRICT`. Foreign keys are on. The file database uses WAL.
- Timestamps are RFC 3339 text in UTC with microseconds.
- Database errors become `STORAGE_ERROR`. The database text goes only to the log.

## Tests

Run `cargo test -p datara-storage`.

## Related decisions

- `docs/architecture/dependency-rules.md`
