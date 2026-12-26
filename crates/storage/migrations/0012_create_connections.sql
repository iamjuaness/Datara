-- The connections to database servers. All projects use them. The password is never here: it stays in
-- the credential store of the operating system. `server` is JSON.
CREATE TABLE connections (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    server TEXT NOT NULL,
    created_at TEXT NOT NULL
) STRICT;
