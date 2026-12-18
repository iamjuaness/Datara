-- Background jobs and their history (spec 5.6, 8.3). A project delete removes its jobs.
CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    operation TEXT NOT NULL,
    label TEXT NOT NULL,
    status TEXT NOT NULL,
    progress REAL,
    message TEXT,
    error_code TEXT,
    result_ref TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
) STRICT;

CREATE INDEX idx_jobs_project_status ON jobs (project_id, status);
