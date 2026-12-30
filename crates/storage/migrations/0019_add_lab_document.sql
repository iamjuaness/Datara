-- The lab of a project: the journal, the steps that are not applied and the research (stage 29).
-- SQLite cannot change a CHECK, so the table is made again.
CREATE TABLE project_documents_new (
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('model', 'report', 'notebook', 'notebook_outputs', 'experiments', 'lab')),
    body TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, kind)
) STRICT;

INSERT INTO project_documents_new (project_id, kind, body, updated_at)
SELECT project_id, kind, body, updated_at FROM project_documents;

DROP TABLE project_documents;

ALTER TABLE project_documents_new RENAME TO project_documents;
