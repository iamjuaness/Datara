-- The report and the data model of a project (spec 11.20). `body` is JSON that the frontend owns.
CREATE TABLE project_documents (
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('model', 'report')),
    body TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, kind)
) STRICT;

-- 1 for a version that its recipe cannot make again, for example with a column of predictions.
ALTER TABLE dataset_versions ADD COLUMN opaque INTEGER NOT NULL DEFAULT 0;
