-- The data dictionary of each dataset, as JSON. A dataset delete removes its dictionary.
CREATE TABLE dataset_catalogs (
    dataset_id TEXT PRIMARY KEY NOT NULL REFERENCES datasets (id) ON DELETE CASCADE,
    catalog TEXT NOT NULL
) STRICT;
