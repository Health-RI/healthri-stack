//! The time, in the one unit the records of people use: seconds since 1 January 1970 (UTC).

use std::time::{SystemTime, UNIX_EPOCH};

/// Seconds since the Unix epoch now. A clock set before 1970 reads as 0.
#[must_use]
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}
