-- How the file of a source was read, as JSON (spec 11.18). A refresh reads the file again with it.
-- NULL for a source that an older version of Datara imported.
ALTER TABLE data_sources ADD COLUMN read_options TEXT;
