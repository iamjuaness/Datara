-- Trained models (spec 11.15). `spec`, `steps` and `result` are JSON.
-- The model file is models/<id>.joblib in the project folder. A model keeps its dataset
-- ids without a foreign key: the model can predict on other datasets after a dataset delete.
CREATE TABLE models (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    dataset_id TEXT NOT NULL,
    version_id TEXT NOT NULL,
    name TEXT NOT NULL,
    spec TEXT NOT NULL,
    steps TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at TEXT NOT NULL
) STRICT;

CREATE INDEX models_by_project ON models (project_id, created_at);
