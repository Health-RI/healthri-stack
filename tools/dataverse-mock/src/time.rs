//! A UTC timestamp in the form Dataverse writes (`2026-10-30T14:03:11Z`), without a date crate:
//! the mock needs it for exactly one column (`createdon`).

use std::time::{SystemTime, UNIX_EPOCH};

const SECONDS_PER_DAY: u64 = 86_400;
const SECONDS_PER_HOUR: u64 = 3_600;
const SECONDS_PER_MINUTE: u64 = 60;

/// `civil_from_days` (Howard Hinnant's algorithm): days since 1970-01-01 to a calendar date.
fn civil_from_days(days: u64) -> (u64, u64, u64) {
    let shifted = days + 719_468;
    let era = shifted / 146_097;
    let day_of_era = shifted % 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_index + 2) / 5 + 1;
    let month = if month_index < 10 {
        month_index + 3
    } else {
        month_index - 9
    };
    let year = year_of_era + era * 400 + u64::from(month <= 2);
    (year, month, day)
}

/// As [`rfc3339_utc`], with milliseconds, so records created within the same second still sort in
/// the order they were made.
#[must_use]
pub fn rfc3339_utc_millis(at: SystemTime) -> String {
    let millis = at
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.subsec_millis());
    let seconds = rfc3339_utc(at);
    format!("{}.{millis:03}Z", seconds.trim_end_matches('Z'))
}

#[must_use]
pub fn rfc3339_utc(at: SystemTime) -> String {
    let seconds = at
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs());
    let (year, month, day) = civil_from_days(seconds / SECONDS_PER_DAY);
    let of_day = seconds % SECONDS_PER_DAY;
    let hour = of_day / SECONDS_PER_HOUR;
    let minute = of_day % SECONDS_PER_HOUR / SECONDS_PER_MINUTE;
    let second = of_day % SECONDS_PER_MINUTE;
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
}

#[cfg(test)]
// A failed unwrap is the failed assertion in a test.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn formats_the_epoch() {
        assert_eq!(rfc3339_utc(UNIX_EPOCH), "1970-01-01T00:00:00Z");
    }

    #[test]
    fn formats_a_known_instant_including_a_leap_day() {
        // 2024-02-29T12:34:56Z
        let at = UNIX_EPOCH + Duration::from_secs(1_709_210_096);
        assert_eq!(rfc3339_utc(at), "2024-02-29T12:34:56Z");
    }

    #[test]
    fn can_include_milliseconds() {
        let at = UNIX_EPOCH + Duration::from_millis(1_793_368_991_042);
        assert_eq!(rfc3339_utc_millis(at), "2026-10-30T14:03:11.042Z");
    }

    #[test]
    fn formats_a_recent_instant() {
        let at = UNIX_EPOCH + Duration::from_secs(1_793_368_991);
        assert_eq!(rfc3339_utc(at), "2026-10-30T14:03:11Z");
    }
}
