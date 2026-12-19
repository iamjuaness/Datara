-- Saved statistics analyses (spec 11.14). `test`, `steps` and `result` are JSON.
-- A dataset delete removes its analyses.
CREATE TABLE analyses (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    dataset_id TEXT NOT NULL REFERENCES datasets (id) ON DELETE CASCADE,
    version_id TEXT NOT NULL,
    test TEXT NOT NULL,
    steps TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at TEXT NOT NULL
) STRICT;

CREATE INDEX analyses_by_dataset ON analyses (dataset_id, created_at);
