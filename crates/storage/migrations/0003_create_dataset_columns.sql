-- The schema of each dataset version (spec 8.3). A version delete removes its columns.
CREATE TABLE dataset_columns (
    dataset_version_id TEXT NOT NULL REFERENCES dataset_versions (id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    data_type TEXT NOT NULL,
    PRIMARY KEY (dataset_version_id, position)
) STRICT;
