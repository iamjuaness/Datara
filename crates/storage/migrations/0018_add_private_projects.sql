-- A private project gives its data only to the AI models of the computer (stage 26).

ALTER TABLE projects ADD COLUMN private INTEGER NOT NULL DEFAULT 0 CHECK (private IN (0, 1));
