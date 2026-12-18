-- The profile of each dataset version (spec 11.12), as JSON. A version does not change,
-- so its profile stays valid. A version delete removes its profile.
CREATE TABLE dataset_profiles (
    dataset_version_id TEXT PRIMARY KEY REFERENCES dataset_versions (id) ON DELETE CASCADE,
    profile TEXT NOT NULL
) STRICT;
