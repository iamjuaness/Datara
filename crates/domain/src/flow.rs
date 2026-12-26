//! The flow of a project: the order of its tables, the record of each refresh and its schedule
//! (`professional-evolution.md`, stage 15).

use std::collections::HashSet;

use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId};
use jiff::civil::Time;
use jiff::{Timestamp, ZonedDateTime};
use serde::{Deserialize, Serialize};

use crate::error::{DomainError, ErrorCode};
use crate::import::ColumnInfo;

/// The versions of the scheduled refreshes that a table keeps.
pub const KEPT_SCHEDULED_VERSIONS: u32 = 10;

/// The limits of the time between two scheduled refreshes, in minutes.
const MINUTES: std::ops::RangeInclusive<u32> = 15..=10_080;

/// A table and the tables that it reads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    pub dataset_id: DatasetId,
    pub inputs: Vec<DatasetId>,
}

/// Puts each table after the tables that it reads.
#[must_use]
pub fn order(links: &[Link]) -> Vec<DatasetId> {
    let known: HashSet<DatasetId> = links.iter().map(|l| l.dataset_id).collect();
    let mut left: Vec<&Link> = links.iter().collect();
    // The ids grow with the time, so the oldest table is first.
    left.sort_by_key(|l| l.dataset_id);
    let mut done = Vec::with_capacity(links.len());
    while !left.is_empty() {
        let ready = left.iter().position(|link| {
            link.inputs
                .iter()
                .all(|id| *id == link.dataset_id || !known.contains(id) || done.contains(id))
        });
        // Two tables can read each other with a merge step. The oldest one then goes first.
        done.push(left.remove(ready.unwrap_or(0)).dataset_id);
    }
    done
}

/// The tables that read `root`, directly or through another table.
#[must_use]
pub fn dependents(links: &[Link], root: DatasetId) -> HashSet<DatasetId> {
    let mut found = HashSet::new();
    let mut next = vec![root];
    while let Some(id) = next.pop() {
        for link in links.iter().filter(|l| l.inputs.contains(&id)) {
            if link.dataset_id != root && found.insert(link.dataset_id) {
                next.push(link.dataset_id);
            }
        }
    }
    found
}

/// A difference between the columns of a source and its columns in the last read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "change", rename_all = "snake_case")]
pub enum ColumnChange {
    Added {
        column: String,
    },
    Removed {
        column: String,
    },
    Type {
        column: String,
        from: String,
        to: String,
    },
}

/// Compares the columns of two reads of a source. The order of the columns is not a change.
#[must_use]
pub fn column_changes(old: &[ColumnInfo], new: &[ColumnInfo]) -> Vec<ColumnChange> {
    let find = |all: &[ColumnInfo], name: &str| all.iter().find(|c| c.name == name).cloned();
    let mut changes: Vec<ColumnChange> = old
        .iter()
        .filter_map(|before| match find(new, &before.name) {
            None => Some(ColumnChange::Removed {
                column: before.name.clone(),
            }),
            Some(now) if now.data_type != before.data_type => Some(ColumnChange::Type {
                column: now.name,
                from: before.data_type.clone(),
                to: now.data_type,
            }),
            Some(_) => None,
        })
        .collect();
    changes.extend(
        new.iter()
            .filter(|c| find(old, &c.name).is_none())
            .map(|c| ColumnChange::Added {
                column: c.name.clone(),
            }),
    );
    changes
}

/// The result of the refresh of one table.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RunStatus {
    Completed,
    /// The source has the same data, so there is no new version.
    Unchanged,
    Failed,
    /// A table that this table reads failed.
    Skipped,
    Cancelled,
}

/// The record of the refresh of one table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RefreshRun {
    pub project_id: ProjectId,
    pub dataset_id: DatasetId,
    pub scheduled: bool,
    pub status: RunStatus,
    /// The number of times that Datara read the source.
    pub attempts: u32,
    pub row_count: Option<u64>,
    /// The reason of a failure.
    pub message: Option<String>,
    pub changes: Vec<ColumnChange>,
    /// The version that the refresh made.
    pub version_id: Option<DatasetVersionId>,
    #[serde(serialize_with = "text")]
    pub started_at: Timestamp,
    #[serde(serialize_with = "text")]
    pub finished_at: Timestamp,
}

fn text<S: serde::Serializer>(time: &Timestamp, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.collect_str(time)
}

/// When Datara refreshes a project. The times are local.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "every", rename_all = "snake_case")]
pub enum Schedule {
    Minutes {
        minutes: u32,
    },
    Day {
        /// The hour and the minute, for example `08:30`.
        time: String,
        /// 1 is Monday and 7 is Sunday.
        weekdays: Vec<i8>,
    },
}

impl Schedule {
    /// # Errors
    ///
    /// `VALIDATION_FAILED`.
    pub fn validate(&self) -> Result<(), DomainError> {
        let problem = match self {
            Self::Minutes { minutes } if !MINUTES.contains(minutes) => {
                "Select a time between 15 minutes and 7 days."
            }
            Self::Day { time, .. } if parse_time(time).is_none() => {
                "Write the time as hours and minutes, for example 08:30."
            }
            Self::Day { weekdays, .. }
                if weekdays.is_empty() || weekdays.iter().any(|d| !(1..=7).contains(d)) =>
            {
                "Select one or more days of the week."
            }
            _ => return Ok(()),
        };
        Err(DomainError::new(ErrorCode::ValidationFailed, problem))
    }

    /// The first time of the schedule after `after`. `None` if the schedule is not correct.
    #[must_use]
    pub fn next(&self, after: &ZonedDateTime) -> Option<ZonedDateTime> {
        match self {
            Self::Minutes { minutes } => after
                .checked_add(jiff::Span::new().minutes(i64::from(*minutes)))
                .ok(),
            Self::Day { time, weekdays } => {
                let time = parse_time(time)?;
                let mut date = after.date();
                // The same day of the next week is the last candidate.
                for _ in 0..=7 {
                    if weekdays.contains(&date.weekday().to_monday_one_offset()) {
                        // An hour that the clock change removes moves to the next valid hour.
                        let at = date.to_datetime(time);
                        let at = at.to_zoned_datetime(after.time_zone().clone()).ok()?;
                        if at > *after {
                            return Some(at);
                        }
                    }
                    date = date.tomorrow().ok()?;
                }
                None
            }
        }
    }
}

fn parse_time(text: &str) -> Option<Time> {
    let (hour, minute) = text.split_once(':')?;
    Time::new(hour.parse().ok()?, minute.parse().ok()?, 0, 0).ok()
}

/// The schedule of a project with the time of its last start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectSchedule {
    pub project_id: ProjectId,
    pub schedule: Schedule,
    /// The time of the last scheduled refresh, or of the last change of the schedule.
    pub last: Timestamp,
}

/// Stores the record of the refreshes and the schedules.
pub trait FlowRepository: Send + Sync {
    fn save_run(&self, run: &RefreshRun) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Returns the newest runs of a project, newest first.
    fn runs(
        &self,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<Vec<RefreshRun>, DomainError>> + Send;

    /// Deletes the records of the versions that the scheduled refreshes of a table made, except
    /// the newest `keep` versions. It keeps a version that another record uses. Returns the paths of
    /// their files, relative to the project folder.
    fn remove_scheduled_versions(
        &self,
        dataset_id: DatasetId,
        keep: u32,
    ) -> impl Future<Output = Result<Vec<String>, DomainError>> + Send;

    fn schedule(
        &self,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<Option<ProjectSchedule>, DomainError>> + Send;

    fn schedules(&self) -> impl Future<Output = Result<Vec<ProjectSchedule>, DomainError>> + Send;

    fn save_schedule(
        &self,
        schedule: &ProjectSchedule,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;

    fn delete_schedule(
        &self,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link(dataset_id: DatasetId, inputs: &[DatasetId]) -> Link {
        Link {
            dataset_id,
            inputs: inputs.to_vec(),
        }
    }

    #[test]
    fn a_table_goes_after_the_tables_that_it_reads() {
        let [a, b, c, d] = std::array::from_fn(|_| DatasetId::new());
        // The oldest table reads the newest one. A table that is not in the project has no effect.
        let links = [
            link(a, &[c, DatasetId::new()]),
            link(b, &[a]),
            link(c, &[d]),
            link(d, &[]),
        ];
        assert_eq!(order(&links), [d, c, a, b]);
        assert_eq!(dependents(&links, d), HashSet::from([c, a, b]));
        assert_eq!(dependents(&links, b), HashSet::new());

        let circle = [link(a, &[b]), link(b, &[a]), link(c, &[c])];
        assert_eq!(order(&circle), [c, a, b]);
        assert_eq!(dependents(&circle, a), HashSet::from([b]));
    }

    #[test]
    fn the_changes_of_the_columns_are_found() {
        let column = |name: &str, data_type: &str| ColumnInfo {
            name: name.into(),
            data_type: data_type.into(),
        };
        let old = [
            column("id", "Int64"),
            column("city", "String"),
            column("total", "Int64"),
        ];
        let new = [
            column("total", "Float64"),
            column("id", "Int64"),
            column("note", "String"),
        ];
        let text = serde_json::to_string(&column_changes(&old, &new)).unwrap();
        assert_eq!(
            text,
            r#"[{"change":"removed","column":"city"},{"change":"type","column":"total","from":"Int64","to":"Float64"},{"change":"added","column":"note"}]"#
        );
        assert_eq!(column_changes(&old, &old), []);
    }

    #[test]
    fn a_schedule_gives_its_next_time() {
        // 2026-12-25 is a Friday.
        let at =
            |text: &str| -> ZonedDateTime { format!("{text}[America/Bogota]").parse().unwrap() };
        let day = |weekdays: &[i8]| Schedule::Day {
            time: "08:30".into(),
            weekdays: weekdays.to_vec(),
        };
        let next = |s: &Schedule, after: &str| s.next(&at(after)).unwrap();
        let all = [1, 2, 3, 4, 5, 6, 7];
        assert_eq!(next(&day(&all), "2026-12-25T07:00"), at("2026-12-25T08:30"));
        assert_eq!(next(&day(&all), "2026-12-25T08:30"), at("2026-12-26T08:30"));
        assert_eq!(next(&day(&[1]), "2026-12-25T07:00"), at("2026-12-28T08:30"));
        assert_eq!(next(&day(&[5]), "2026-12-25T09:00"), at("2027-01-01T08:30"));
        let hourly = Schedule::Minutes { minutes: 60 };
        assert_eq!(next(&hourly, "2026-12-25T23:30"), at("2026-12-26T00:30"));

        assert!(day(&all).validate().is_ok());
        for bad in [
            day(&[]),
            day(&[8]),
            Schedule::Minutes { minutes: 1 },
            Schedule::Day {
                time: "25:00".into(),
                weekdays: vec![1],
            },
        ] {
            assert_eq!(
                bad.validate().unwrap_err().code(),
                ErrorCode::ValidationFailed
            );
        }
    }
}
