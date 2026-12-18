-- Projects: the analytic workspaces of the user.
-- Timestamps are RFC 3339 text in UTC with microseconds, so text order is time order.
CREATE TABLE projects (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX idx_projects_created_at ON projects (created_at);
