# datara-storage

## Responsibility

Persistence and repositories for metadata (SQLite) and datasets (Parquet).

## Allowed dependencies

- `datara-domain`, `datara-shared`, `sqlx` (SQLite), `jiff`.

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

## Local storage

`local::LocalStorageProvider` implements the `StorageProvider` port (spec 11.3). The root is the application data folder.

- A project folder is `<root>/projects/<project id>/`.
- `write_atomic` writes a temporary file in the same folder, then renames it. It accepts only paths in the root, with no `..` components.
- `calculate_hash` returns `sha256:<lowercase hex>`. It reads the file in 64 KiB blocks.
- The port returns `DomainError`, not a separate `StorageError` type. A permission error becomes `FILE_ACCESS_DENIED`. Other I/O errors become `STORAGE_ERROR`. The path goes in the log detail only.
