-- The record of each refresh of a table. `changes` is JSON: the columns that the source changed.
CREATE TABLE refresh_runs (
    id INTEGER PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    dataset_id TEXT NOT NULL REFERENCES datasets (id) ON DELETE CASCADE,
    scheduled INTEGER NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL,
    row_count INTEGER,
    message TEXT,
    changes TEXT NOT NULL,
    version_id TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT NOT NULL
) STRICT;

CREATE INDEX idx_refresh_runs_project ON refresh_runs (project_id, id);
CREATE INDEX idx_refresh_runs_dataset ON refresh_runs (dataset_id, id);

-- When Datara refreshes a project. `schedule` is JSON.
CREATE TABLE schedules (
    project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    schedule TEXT NOT NULL,
    last TEXT NOT NULL
) STRICT;
