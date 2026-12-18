-- The lineage of each dataset version (spec 11.11): the parent version and the recipe that made it.
-- An imported version has no parent and an empty recipe.
ALTER TABLE dataset_versions ADD COLUMN parent_version_id TEXT REFERENCES dataset_versions (id);
ALTER TABLE dataset_versions ADD COLUMN recipe TEXT NOT NULL DEFAULT '[]';
ALTER TABLE dataset_versions ADD COLUMN row_count INTEGER;

UPDATE dataset_versions SET row_count = (
    SELECT row_count FROM datasets WHERE datasets.current_version_id = dataset_versions.id
);
