-- Data sources, datasets and dataset versions (spec 8.2, 11.4).
-- A project delete removes its rows here through ON DELETE CASCADE.
CREATE TABLE data_sources (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    source_type TEXT NOT NULL,
    original_name TEXT NOT NULL,
    original_path TEXT,
    content_hash TEXT,
    imported_at TEXT NOT NULL
) STRICT;

CREATE INDEX idx_data_sources_project ON data_sources (project_id);

-- current_version_id has no foreign key: the circular reference waits for a later migration (spec 11.4 note).
CREATE TABLE datasets (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    source_id TEXT NOT NULL REFERENCES data_sources (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    row_count INTEGER,
    column_count INTEGER NOT NULL,
    schema_hash TEXT NOT NULL,
    current_version_id TEXT,
    created_at TEXT NOT NULL
) STRICT;

CREATE INDEX idx_datasets_project ON datasets (project_id);
CREATE INDEX idx_datasets_source ON datasets (source_id);

CREATE TABLE dataset_versions (
    id TEXT PRIMARY KEY NOT NULL,
    dataset_id TEXT NOT NULL REFERENCES datasets (id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL,
    content_hash TEXT NOT NULL,
    storage_uri TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (dataset_id, version_number)
) STRICT;
