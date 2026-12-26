//! Model use cases (spec 11.15): train a model in a job, keep it, and predict with it.

use std::collections::BTreeMap;

use datara_domain::dataset::transform::Step;
use datara_domain::dataset::{DatasetReader, DatasetRepository, DatasetVersion};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::model::{
    self, Algorithm, MAX_CHECKS, Model, ModelCheck, ModelRepository, ModelSpec, PredictOptions,
};
use datara_domain::statistics::{StatResult, StatisticsEngine};
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, DatasetVersionId, ModelId, ProjectId};

use crate::datasets::{DatasetService, PreparedExtract};
use crate::jobs::{JobContext, cancelled_error};

/// The job operation of a training.
pub const TRAIN_OPERATION: &str = "model.train";

/// The job operation of a prediction.
pub const PREDICT_OPERATION: &str = "model.predict";

/// The job operation of a check with later data.
pub const CHECK_OPERATION: &str = "model.check";

/// Runs the model use cases.
#[derive(Debug, Clone)]
pub struct ModelService<D, S, R, E, M> {
    datasets: DatasetService<D, S, R>,
    engine: E,
    models: M,
}

/// A training that [`ModelService::prepare_train`] checked.
#[derive(Debug, Clone)]
pub struct PreparedTraining {
    extract: PreparedExtract,
    name: String,
    spec: ModelSpec,
    label: String,
}

/// A use of a model on a table that [`ModelService::prepare_use`] checked.
#[derive(Debug, Clone)]
pub struct PreparedPrediction {
    extract: PreparedExtract,
    model: Model,
    label: String,
}

impl PreparedTraining {
    #[must_use]
    pub fn project_id(&self) -> ProjectId {
        self.extract.project_id
    }

    #[must_use]
    pub fn label(&self) -> &str {
        &self.label
    }
}

impl PreparedPrediction {
    #[must_use]
    pub fn project_id(&self) -> ProjectId {
        self.extract.project_id
    }

    #[must_use]
    pub fn label(&self) -> &str {
        &self.label
    }
}

impl<D, S, R, E, M> ModelService<D, S, R, E, M>
where
    D: DatasetRepository,
    S: StorageProvider + Clone + 'static,
    R: DatasetReader,
    E: StatisticsEngine,
    M: ModelRepository,
{
    #[must_use]
    pub fn new(datasets: DatasetService<D, S, R>, engine: E, models: M) -> Self {
        Self {
            datasets,
            engine,
            models,
        }
    }

    /// Checks a training before its job starts. `None` uses the current version.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`, `DATASET_NOT_FOUND`, or `STORAGE_ERROR`.
    pub async fn prepare_train(
        &self,
        dataset_id: DatasetId,
        version: Option<DatasetVersionId>,
        steps: &[Step],
        name: &str,
        spec: ModelSpec,
    ) -> Result<PreparedTraining, DomainError> {
        let name = model::parse_name(name)?;
        model::validate(&spec, steps)?;
        let extract = self
            .datasets
            .prepare_extract(dataset_id, version, steps)
            .await?;
        let label = format!(
            "Train {name} on {} version {}",
            extract.dataset_name, extract.version_number
        );
        Ok(PreparedTraining {
            extract,
            name,
            spec,
            label,
        })
    }

    /// Trains the model and saves it. Runs in a job. A failure leaves no model file.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for data that do not fit, `JOB_CANCELLED`, `WORKER_UNAVAILABLE`,
    /// or `STORAGE_ERROR`.
    pub async fn train(
        &self,
        request: PreparedTraining,
        job: &JobContext,
    ) -> Result<Model, DomainError> {
        let id = ModelId::new();
        let root = self.datasets.project_root(request.extract.project_id);
        let file = root.join(Model::file(id));
        job.report(0.05, "Preparing the data");
        let select = Step::Select {
            columns: request.spec.columns(),
        };
        let data = self
            .datasets
            .write_extract(&request.extract, &[select], &id.to_string())
            .await?;
        let result = async {
            job.report(
                0.2,
                match request.spec.algorithm {
                    Algorithm::Auto if request.spec.task.has_target() => "Comparing the models",
                    _ => "Training the model",
                },
            );
            let result = tokio::select! {
                result = self.engine.train(&data, &request.spec, &file) => result?,
                () = job.cancelled() => return Err(cancelled_error()),
            };
            job.report(0.9, "Saving the model");
            let model = Model {
                id,
                project_id: request.extract.project_id,
                dataset_id: request.extract.dataset_id,
                version_id: request.extract.version_id,
                name: request.name,
                spec: request.spec,
                steps: request.extract.steps,
                result,
                created_at: crate::now(),
            };
            self.models.save(&model).await?;
            Ok(model)
        }
        .await;
        self.datasets.remove_file(&data);
        if result.is_err() {
            self.datasets.remove_file(&file);
        }
        result
    }

    /// Returns the models of a project, newest first.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn list(&self, project_id: ProjectId) -> Result<Vec<Model>, DomainError> {
        self.models.list(project_id).await
    }

    /// Deletes the model record, then its file.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn delete(&self, id: ModelId) -> Result<(), DomainError> {
        if let Some(model) = self.models.get(id).await? {
            self.models.delete(id).await?;
            let root = self.datasets.project_root(model.project_id);
            self.datasets.remove_file(&root.join(Model::file(id)));
        }
        Ok(())
    }

    /// Uses a model with one row that the user wrote. A feature without a value is blank.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`, `WORKER_UNAVAILABLE`, or `STORAGE_ERROR`.
    pub async fn predict_one(
        &self,
        id: ModelId,
        values: &BTreeMap<String, String>,
    ) -> Result<StatResult, DomainError> {
        let model = self.model(id).await?;
        let file = self
            .datasets
            .project_root(model.project_id)
            .join(Model::file(id));
        self.engine.predict_one(&file, values).await
    }

    async fn model(&self, id: ModelId) -> Result<Model, DomainError> {
        self.models.get(id).await?.ok_or_else(|| {
            DomainError::new(ErrorCode::ValidationFailed, "The model does not exist.")
        })
    }

    /// Checks the use of a model before its job starts. `verb` starts the label of the job. The
    /// model and the dataset must be in the same project. `None` uses the current version.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`, `DATASET_NOT_FOUND`, or `STORAGE_ERROR`.
    pub async fn prepare_use(
        &self,
        verb: &str,
        model_id: ModelId,
        dataset_id: DatasetId,
        version: Option<DatasetVersionId>,
        steps: &[Step],
    ) -> Result<PreparedPrediction, DomainError> {
        let model = self.model(model_id).await?;
        let extract = self
            .datasets
            .prepare_extract(dataset_id, version, steps)
            .await?;
        if extract.project_id != model.project_id {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The model is in another project.",
            ));
        }
        let label = format!(
            "{verb} {} on {} version {}",
            model.name, extract.dataset_name, extract.version_number
        );
        Ok(PreparedPrediction {
            extract,
            model,
            label,
        })
    }

    /// Compares the table with the training data and keeps the result in the model. Runs in a job.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if the dataset does not have the model columns or the model is of an
    /// earlier version, `JOB_CANCELLED`, `WORKER_UNAVAILABLE`, or `STORAGE_ERROR`.
    pub async fn check(
        &self,
        request: PreparedPrediction,
        job: &JobContext,
    ) -> Result<(), DomainError> {
        let id = request.model.id;
        let root = self.datasets.project_root(request.extract.project_id);
        job.report(0.05, "Preparing the data");
        let data = self
            .datasets
            .write_extract(&request.extract, &[], &format!("{}-check", ModelId::new()))
            .await?;
        job.report(0.3, "Comparing the rows");
        let file = root.join(Model::file(id));
        let result = tokio::select! {
            result = self.engine.check(&data, &file) => result,
            () = job.cancelled() => Err(cancelled_error()),
        };
        self.datasets.remove_file(&data);
        let check = ModelCheck {
            created_at: crate::now().to_string(),
            dataset_name: request.extract.dataset_name,
            version_number: request.extract.version_number,
            result: result?,
        };
        // Another check can end at the same time, so the model comes from the store again.
        let mut model = self.model(id).await?;
        if let Some(report) = &mut model.result.report {
            report.checks.insert(0, check);
            report.checks.truncate(MAX_CHECKS);
        }
        self.models.save(&model).await
    }

    /// Adds the columns of the model and saves the result as the new current version.
    /// Runs in a job. The temporary files are always removed.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if the dataset does not have the model columns, `JOB_CANCELLED`,
    /// `WORKER_UNAVAILABLE`, or a storage error code.
    pub async fn predict(
        &self,
        request: PreparedPrediction,
        options: PredictOptions,
        job: &JobContext,
    ) -> Result<DatasetVersion, DomainError> {
        let name = ModelId::new().to_string();
        let root = self.datasets.project_root(request.extract.project_id);
        let model = root.join(Model::file(request.model.id));
        job.report(0.05, "Preparing the data");
        let input = self
            .datasets
            .write_extract(&request.extract, &[], &format!("{name}-in"))
            .await?;
        let output = root.join("tmp").join(format!("{name}-out.parquet"));
        let result = async {
            job.report(0.2, "Predicting");
            tokio::select! {
                result = self.engine.predict(&input, &model, &output, options) => result?,
                () = job.cancelled() => return Err(cancelled_error()),
            };
            self.datasets
                .save_extract_result(&request.extract, &output, job)
                .await
        }
        .await;
        self.datasets.remove_file(&input);
        self.datasets.remove_file(&output);
        result
    }
}
