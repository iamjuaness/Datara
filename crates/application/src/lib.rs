//! Use cases and orchestration of the Datara application.

pub mod datasets;
pub mod imports;
pub mod jobs;
pub mod projects;

use jiff::Timestamp;

/// The current time in microseconds, the precision that storage keeps.
/// A value that a command returns is then equal to the value that a later read returns.
fn now() -> Timestamp {
    let now = Timestamp::now();
    Timestamp::from_microsecond(now.as_microsecond()).unwrap_or(now)
}
