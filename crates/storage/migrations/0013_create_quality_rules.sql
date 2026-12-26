-- The quality rules of each dataset, as a JSON list. A dataset delete removes its rules.
CREATE TABLE quality_rules (
    dataset_id TEXT PRIMARY KEY NOT NULL REFERENCES datasets (id) ON DELETE CASCADE,
    rules TEXT NOT NULL
) STRICT;
