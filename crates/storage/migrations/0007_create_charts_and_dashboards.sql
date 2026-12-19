-- Saved charts and dashboards (spec 11.13). `spec` and `layout` are JSON.
-- A chart keeps its dataset and version ids without a foreign key: a deleted version
-- makes the chart show an error, and the chart stays.
CREATE TABLE charts (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    dataset_id TEXT NOT NULL,
    version_id TEXT NOT NULL,
    name TEXT NOT NULL,
    spec TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX charts_by_project ON charts (project_id, updated_at);

CREATE TABLE dashboards (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    layout TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX dashboards_by_project ON dashboards (project_id, updated_at);
