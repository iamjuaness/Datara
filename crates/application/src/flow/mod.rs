//! Flow use cases (`professional-evolution.md`, stage 15): refresh the tables of a project in the
//! order of their dependencies, try again when a server does not answer, keep a record and run a
//! schedule.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use datara_domain::dataset::{DatasetReader, DatasetRepository};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::flow::{
    self, FlowRepository, KEPT_SCHEDULED_VERSIONS, Link, ProjectSchedule, RefreshRun, RunStatus,
    Schedule,
};
use datara_domain::import::TabularReader;
use datara_domain::project::ProjectRepository;
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, ProjectId};
use jiff::Timestamp;
use jiff::tz::TimeZone;

use crate::connections::RemoteSource;
use crate::datasets::DatasetService;
use crate::jobs::{JobContext, cancelled_error};
use crate::refresh::{PreparedRefresh, Read, RefreshService};

/// The job operation of the refresh of one table and the tables that read it.
pub const REFRESH_OPERATION: &str = "dataset.refresh";

/// The job operation of the refresh of all the tables of a project.
pub const REFRESH_ALL_OPERATION: &str = "project.refresh";

/// The time before each new attempt when a server does not answer.
const WAITS: [Duration; 2] = [Duration::from_secs(5), Duration::from_secs(20)];

/// Runs the refreshes of the projects.
#[derive(Debug, Clone)]
pub struct FlowService<P, D, S, T, R, C, F> {
    refresh: RefreshService<P, D, S, T, R, C>,
    datasets: DatasetService<D, S, R>,
    flows: F,
    waits: [Duration; 2],
    /// A project has one refresh at a time.
    busy: Arc<Mutex<HashMap<ProjectId, Arc<tokio::sync::Mutex<()>>>>>,
}

/// The tables of a project with their dependencies, the record of the refreshes and the schedule.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Flow {
    pub links: Vec<Link>,
    /// Newest first.
    pub runs: Vec<RefreshRun>,
    pub schedule: Option<Schedule>,
    /// The time of the next scheduled refresh.
    pub next: Option<Timestamp>,
}

/// A refresh that [`FlowService::prepare`] checked.
#[derive(Debug, Clone)]
pub struct PreparedFlow {
    project_id: ProjectId,
    label: String,
    /// The table that the user selected. `None` refreshes all the tables.
    root: Option<DatasetId>,
    scheduled: bool,
    /// In the order of the work.
    tables: Vec<PlannedTable>,
}

#[derive(Debug, Clone)]
struct PlannedTable {
    link: Link,
    name: String,
    refresh: PreparedRefresh,
}

impl PreparedFlow {
    #[must_use]
    pub fn project_id(&self) -> ProjectId {
        self.project_id
    }

    #[must_use]
    pub fn label(&self) -> &str {
        &self.label
    }

    #[must_use]
    pub fn operation(&self) -> &'static str {
        if self.root.is_some() {
            REFRESH_OPERATION
        } else {
            REFRESH_ALL_OPERATION
        }
    }
}

impl<P, D, S, T, R, C, F> FlowService<P, D, S, T, R, C, F>
where
    P: ProjectRepository,
    D: DatasetRepository,
    S: StorageProvider + Clone + 'static,
    T: TabularReader,
    R: DatasetReader,
    C: RemoteSource,
    F: FlowRepository,
{
    #[must_use]
    pub fn new(
        refresh: RefreshService<P, D, S, T, R, C>,
        datasets: DatasetService<D, S, R>,
        flows: F,
    ) -> Self {
        Self {
            refresh,
            datasets,
            flows,
            waits: WAITS,
            busy: Arc::default(),
        }
    }

    /// Changes the time before each new attempt. Use it in tests.
    #[must_use]
    pub fn with_waits(self, waits: [Duration; 2]) -> Self {
        Self { waits, ..self }
    }

    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn flow(&self, project_id: ProjectId) -> Result<Flow, DomainError> {
        let schedule = self.flows.schedule(project_id).await?;
        Ok(Flow {
            links: self.links(project_id).await?,
            runs: self.flows.runs(project_id).await?,
            next: schedule.as_ref().and_then(next_time),
            schedule: schedule.map(|s| s.schedule),
        })
    }

    /// Plans the refresh of `root` and of the tables that read it, or of all the tables.
    /// `complete` also reads the rows of an incremental `root` that Datara already has.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND`, `VALIDATION_FAILED` if the source of `root` cannot be read again, or
    /// `STORAGE_ERROR`.
    pub async fn prepare(
        &self,
        project_id: ProjectId,
        root: Option<(DatasetId, bool)>,
        scheduled: bool,
    ) -> Result<PreparedFlow, DomainError> {
        let links = self.links(project_id).await?;
        let wanted: Option<HashSet<DatasetId>> = root.map(|(id, _)| {
            flow::dependents(&links, id)
                .into_iter()
                .chain([id])
                .collect()
        });
        let mut label = if scheduled {
            "Scheduled refresh"
        } else {
            "Refresh all the tables"
        }
        .to_owned();
        let mut tables = Vec::new();
        for id in flow::order(&links) {
            if wanted.as_ref().is_some_and(|wanted| !wanted.contains(&id)) {
                continue;
            }
            let refresh = match root {
                Some((root, complete)) if root == id => {
                    let read = if complete {
                        Read::Complete
                    } else {
                        Read::Source
                    };
                    let refresh = self.refresh.prepare(id, read).await?;
                    refresh.label().clone_into(&mut label);
                    refresh
                }
                Some(_) => self.refresh.prepare(id, Read::Saved).await?,
                // A table without a source, for example of an old version, still applies its steps.
                None => match self.refresh.prepare(id, Read::Source).await {
                    Err(e) if e.code() == ErrorCode::ValidationFailed => {
                        self.refresh.prepare(id, Read::Saved).await?
                    }
                    other => other?,
                },
            };
            let inputs = links
                .iter()
                .find(|l| l.dataset_id == id)
                .map(|l| l.inputs.clone())
                .unwrap_or_default();
            tables.push(PlannedTable {
                name: self.datasets.get(id).await?.dataset.name,
                link: Link {
                    dataset_id: id,
                    inputs,
                },
                refresh,
            });
        }
        Ok(PreparedFlow {
            project_id,
            label,
            root: root.map(|(id, _)| id),
            scheduled,
            tables,
        })
    }

    /// Refreshes the tables one after the other. Runs in a job. If a table fails, the tables that
    /// read it do not change, and the other tables continue. Returns the version of the table that
    /// the user selected.
    ///
    /// # Errors
    ///
    /// The error of the table if there is only one, `VALIDATION_FAILED` with the first error of many
    /// tables, or `JOB_CANCELLED`.
    pub async fn run(
        &self,
        flow: PreparedFlow,
        job: &JobContext,
    ) -> Result<Option<String>, DomainError> {
        let lock = self.lock(flow.project_id);
        job.report(0.0, "Waiting for the other refresh of this project");
        let _one_at_a_time = tokio::select! {
            guard = lock.lock() => guard,
            () = job.cancelled() => return Err(cancelled_error()),
        };
        #[expect(clippy::cast_precision_loss, reason = "a project has few tables")]
        let size = 1.0 / flow.tables.len().max(1) as f32;
        let mut stopped: HashMap<DatasetId, &str> = HashMap::new();
        let mut errors: Vec<(&str, DomainError)> = Vec::new();
        for (index, table) in flow.tables.iter().enumerate() {
            let id = table.link.dataset_id;
            if let Some(input) = table.link.inputs.iter().find_map(|id| stopped.get(id)) {
                let text = format!("Datara did not refresh this table, because `{input}` failed.");
                stopped.insert(id, &table.name);
                let now = crate::now();
                self.record(&RefreshRun {
                    project_id: flow.project_id,
                    dataset_id: id,
                    scheduled: flow.scheduled,
                    status: RunStatus::Skipped,
                    attempts: 0,
                    row_count: None,
                    message: Some(text),
                    changes: Vec::new(),
                    version_id: None,
                    started_at: now,
                    finished_at: now,
                })
                .await;
                continue;
            }
            let prefix = if flow.tables.len() == 1 {
                String::new()
            } else {
                format!("{}: ", table.name)
            };
            #[expect(clippy::cast_precision_loss, reason = "a project has few tables")]
            let part = job.part(index as f32 * size, size, &prefix);
            if let Err(error) = self.refresh_table(&flow, table, &part).await {
                if error.code() == ErrorCode::JobCancelled {
                    return Err(error);
                }
                stopped.insert(id, &table.name);
                errors.push((&table.name, error));
            }
        }
        if flow.tables.len() == 1
            && let Some((_, error)) = errors.pop()
        {
            return Err(error);
        }
        if let Some((name, error)) = errors.first() {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                format!(
                    "{} of {} tables failed. {name}: {}",
                    errors.len(),
                    flow.tables.len(),
                    error.message()
                ),
            ));
        }
        match flow.root {
            Some(id) => Ok(Some(self.datasets.get(id).await?.version.id.to_string())),
            None => Ok(None),
        }
    }

    async fn refresh_table(
        &self,
        flow: &PreparedFlow,
        table: &PlannedTable,
        job: &JobContext,
    ) -> Result<(), DomainError> {
        let started_at = crate::now();
        let mut changes = Vec::new();
        let mut attempts = 0;
        let mut waits = self.waits.iter();
        let result = loop {
            attempts += 1;
            changes.clear();
            let result = self.refresh.run(&table.refresh, job, &mut changes).await;
            let unavailable = matches!(&result, Err(e) if e.code() == ErrorCode::SourceUnavailable);
            let Some(wait) = waits.next().filter(|_| unavailable) else {
                break result;
            };
            let seconds = wait.as_secs();
            job.report(
                0.05,
                format!("The server does not answer. Datara tries again in {seconds} seconds"),
            );
            tokio::select! {
                () = tokio::time::sleep(*wait) => {}
                () = job.cancelled() => break Err(cancelled_error()),
            }
        };
        let id = table.link.dataset_id;
        let status = match &result {
            Ok(Some(_)) => RunStatus::Completed,
            Ok(None) => RunStatus::Unchanged,
            Err(e) if e.code() == ErrorCode::JobCancelled => RunStatus::Cancelled,
            Err(_) => RunStatus::Failed,
        };
        let version = result.as_ref().ok().and_then(Option::as_ref);
        self.record(&RefreshRun {
            project_id: flow.project_id,
            dataset_id: id,
            scheduled: flow.scheduled,
            status,
            attempts,
            row_count: match (version, &result) {
                (Some(version), _) => version.row_count,
                (None, Ok(_)) => self.datasets.get(id).await?.dataset.row_count,
                _ => None,
            },
            message: result.as_ref().err().map(|e| e.message().to_owned()),
            changes,
            version_id: version.map(|v| v.id),
            started_at,
            finished_at: crate::now(),
        })
        .await;
        result?;
        if flow.scheduled {
            self.remove_old_versions(flow.project_id, id).await;
        }
        Ok(())
    }

    /// A schedule makes versions without the user, so it must also remove them. A failure only uses
    /// disk space, so it does not stop the refresh.
    async fn remove_old_versions(&self, project_id: ProjectId, id: DatasetId) {
        let removed = self
            .flows
            .remove_scheduled_versions(id, KEPT_SCHEDULED_VERSIONS)
            .await;
        match removed {
            Ok(files) => {
                let root = self.datasets.project_root(project_id);
                for file in files {
                    self.datasets.remove_file(&root.join(file));
                }
            }
            Err(err) => log("the old versions could not be removed", &err),
        }
    }

    /// The record is information. A failure to save it must not stop the refresh.
    async fn record(&self, run: &RefreshRun) {
        if let Err(err) = self.flows.save_run(run).await {
            log("the record of a refresh could not be saved", &err);
        }
    }

    /// Changes the schedule of a project. `None` removes it.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` or `STORAGE_ERROR`.
    pub async fn save_schedule(
        &self,
        project_id: ProjectId,
        schedule: Option<Schedule>,
    ) -> Result<(), DomainError> {
        let Some(schedule) = schedule else {
            return self.flows.delete_schedule(project_id).await;
        };
        schedule.validate()?;
        self.flows
            .save_schedule(&ProjectSchedule {
                project_id,
                schedule,
                last: crate::now(),
            })
            .await
    }

    /// Returns the projects whose scheduled time passed, and starts their next period. A time that
    /// passed while Datara was closed counts one time.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn take_due(&self, now: Timestamp) -> Result<Vec<ProjectId>, DomainError> {
        let mut due = Vec::new();
        for mut schedule in self.flows.schedules().await? {
            // A refresh that takes more time than the period must not make a queue.
            let free = self.lock(schedule.project_id).try_lock().is_ok();
            if free && next_time(&schedule).is_some_and(|next| next <= now) {
                schedule.last = now;
                self.flows.save_schedule(&schedule).await?;
                due.push(schedule.project_id);
            }
        }
        Ok(due)
    }

    async fn links(&self, project_id: ProjectId) -> Result<Vec<Link>, DomainError> {
        let mut links = Vec::new();
        for dataset in self.datasets.list(project_id).await? {
            let detail = self.datasets.get(dataset.id).await?;
            links.push(Link {
                dataset_id: dataset.id,
                inputs: self.datasets.inputs(&detail).await?,
            });
        }
        Ok(links)
    }

    fn lock(&self, project_id: ProjectId) -> Arc<tokio::sync::Mutex<()>> {
        // The map stays valid if a thread panics while it holds the lock.
        let mut busy = self.busy.lock().unwrap_or_else(PoisonError::into_inner);
        Arc::clone(busy.entry(project_id).or_default())
    }
}

fn next_time(schedule: &ProjectSchedule) -> Option<Timestamp> {
    let last = schedule.last.to_zoned_datetime(TimeZone::system());
    schedule.schedule.next(&last).map(|next| next.timestamp())
}

fn log(text: &str, err: &DomainError) {
    let detail = err.detail().unwrap_or_else(|| err.message());
    tracing::warn!(%detail, "{text}");
}
