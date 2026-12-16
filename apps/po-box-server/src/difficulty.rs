//! The team's difficulty matrix: the story-point values a story can have, and how many moving
//! parts each one stands for.
//!
//! Story points measure complexity, not time. Complexity is counted in moving parts: the systems
//! or repositories a story touches, or the modules or subcomponents of a system it changes. Each
//! level of the matrix covers a range of those counts (`4` to `5` moving parts is 5 points), and
//! the ranges together cover every count from one upwards, the last one open-ended, so every story
//! with at least one moving part has exactly one value ([`DifficultyMatrix::points_for`]).
//!
//! It is configuration, not code: read once at startup from a committed file
//! (`DIFFICULTY_MATRIX_FILE`) and checked, so a broken matrix stops the server instead of surfacing
//! when the first story is estimated. Nothing here knows which values the team uses; the file says.
//! The assistant names a story's moving parts and the server turns their number into points, the
//! client lists only the point values (through `GET /difficulty-matrix`; the ranges stay here) so
//! a Product Owner can change the points, and a draft whose points are not in it cannot be created.

use std::{collections::HashSet, fs, path::Path};

use serde::Deserialize;

#[derive(Debug, thiserror::Error)]
pub enum DifficultyError {
    #[error("could not read the difficulty matrix file {path}: {source}")]
    Read {
        path: String,
        source: std::io::Error,
    },
    /// Also what a level without `points` or `moving_parts`, or with a misspelt key, ends up as:
    /// the message names the missing or unknown field.
    #[error("the difficulty matrix is not valid: {0}")]
    Parse(#[from] serde_json::Error),
    #[error("the difficulty matrix lists no point values")]
    Empty,
    #[error("the difficulty matrix has a point value of zero")]
    ZeroPoints,
    #[error("the difficulty matrix lists {0} points more than once")]
    Duplicate(u32),
    #[error(
        "the difficulty matrix gives {0} points a range of moving parts that ends before it starts"
    )]
    BackwardsRange(u32),
    /// The ranges, taken from the fewest points to the most, must start at one moving part and
    /// each start right after the previous one ends: a gap would leave a count with no points, an
    /// overlap a count with two, and fewer points for more moving parts would invert the scale.
    #[error(
        "the difficulty matrix's moving parts for {points} points start at {found}, not {expected}: \
         the ranges must follow on from one moving part without a gap or overlap"
    )]
    NotContiguous {
        points: u32,
        expected: u32,
        found: u32,
    },
    /// A `max` so large that no count could follow it; the next level could never start.
    #[error("the difficulty matrix gives {0} points a range of moving parts that is too large")]
    RangeTooLarge(u32),
    #[error("only the difficulty matrix's highest value may be open-ended, not {0} points")]
    OpenBeforeLast(u32),
    #[error("the difficulty matrix's highest value, {0} points, must be open-ended (no `max`)")]
    ClosedLast(u32),
}

/// How many moving parts a level stands for: from `min` to `max`, both included, or `min` and
/// more when `max` is absent (only the highest level).
///
/// Internal to the estimate: the client is never told the ranges, only the point values.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MovingParts {
    pub min: u32,
    #[serde(default)]
    pub max: Option<u32>,
}

impl MovingParts {
    fn contains(self, count: u32) -> bool {
        count >= self.min && self.max.is_none_or(|max| count <= max)
    }
}

/// One point value and the moving parts it stands for.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DifficultyLevel {
    /// The story points.
    pub points: u32,
    /// The number of moving parts that makes a story this many points.
    pub moving_parts: MovingParts,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct MatrixFile {
    levels: Vec<DifficultyLevel>,
}

/// The validated matrix, its levels from the fewest points to the most.
#[derive(Debug, Clone)]
pub struct DifficultyMatrix {
    levels: Vec<DifficultyLevel>,
}

impl DifficultyMatrix {
    /// # Errors
    ///
    /// When the file cannot be read, is not valid JSON of the expected shape, or breaks a rule in
    /// [`DifficultyError`]. The server refuses to start on any of them.
    pub fn load(path: &Path) -> Result<Self, DifficultyError> {
        let text = fs::read_to_string(path).map_err(|source| DifficultyError::Read {
            path: path.display().to_string(),
            source,
        })?;
        Self::from_json(&text)
    }

    /// Parses and validates a matrix document.
    ///
    /// # Errors
    ///
    /// See [`DifficultyMatrix::load`].
    pub fn from_json(text: &str) -> Result<Self, DifficultyError> {
        let mut levels = serde_json::from_str::<MatrixFile>(text)?.levels;
        if levels.is_empty() {
            return Err(DifficultyError::Empty);
        }
        let mut seen = HashSet::new();
        for level in &levels {
            if level.points == 0 {
                return Err(DifficultyError::ZeroPoints);
            }
            if !seen.insert(level.points) {
                return Err(DifficultyError::Duplicate(level.points));
            }
        }
        levels.sort_by_key(|level| level.points);
        check_ranges(&levels)?;
        Ok(Self { levels })
    }

    /// Every level, from the fewest points to the most.
    #[must_use]
    pub fn levels(&self) -> &[DifficultyLevel] {
        &self.levels
    }

    /// Whether `points` is one of the matrix's values.
    #[must_use]
    pub fn contains(&self, points: u32) -> bool {
        self.levels.iter().any(|level| level.points == points)
    }

    /// The story points for a story with `moving_parts` moving parts; `None` for zero, as a story
    /// that touches nothing cannot be estimated. Every other count has exactly one level, which
    /// [`DifficultyMatrix::from_json`] made sure of.
    #[must_use]
    pub fn points_for(&self, moving_parts: u32) -> Option<u32> {
        self.levels
            .iter()
            .find(|level| level.moving_parts.contains(moving_parts))
            .map(|level| level.points)
    }
}

/// Checks that `levels`, sorted by points, cover every count of moving parts from one upwards
/// exactly once, with more moving parts never giving fewer points.
fn check_ranges(levels: &[DifficultyLevel]) -> Result<(), DifficultyError> {
    let mut expected = 1;
    let last = levels.len() - 1;
    for (index, level) in levels.iter().enumerate() {
        let MovingParts { min, max } = level.moving_parts;
        if min != expected {
            return Err(DifficultyError::NotContiguous {
                points: level.points,
                expected,
                found: min,
            });
        }
        match max {
            Some(_) if index == last => return Err(DifficultyError::ClosedLast(level.points)),
            None if index != last => return Err(DifficultyError::OpenBeforeLast(level.points)),
            Some(max) if max < min => return Err(DifficultyError::BackwardsRange(level.points)),
            Some(max) => {
                expected = max
                    .checked_add(1)
                    .ok_or(DifficultyError::RangeTooLarge(level.points))?;
            }
            None => {}
        }
    }
    Ok(())
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    const VALID: &str = r#"{"levels": [
        {"points": 3, "moving_parts": {"min": 2, "max": 4}},
        {"points": 1, "moving_parts": {"min": 1, "max": 1}},
        {"points": 7, "moving_parts": {"min": 5}}
    ]}"#;

    fn error_of(text: &str) -> String {
        DifficultyMatrix::from_json(text)
            .expect_err("the matrix is refused")
            .to_string()
    }

    #[test]
    fn a_valid_matrix_is_loaded_with_its_levels_from_the_fewest_points_to_the_most() {
        let matrix = DifficultyMatrix::from_json(VALID).expect("valid");
        let points: Vec<u32> = matrix.levels().iter().map(|level| level.points).collect();
        assert_eq!(points, [1, 3, 7]);
        assert_eq!(
            matrix.levels()[2].moving_parts,
            MovingParts { min: 5, max: None }
        );
    }

    #[test]
    fn the_committed_matrix_is_the_fibonacci_scale_up_to_21_by_moving_parts() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("difficulty-matrix.json");
        let matrix = DifficultyMatrix::load(&path).expect("the shipped matrix is valid");
        let points: Vec<u32> = matrix.levels().iter().map(|level| level.points).collect();
        assert_eq!(points, [1, 2, 3, 5, 8, 13, 21]);
        // 1 moving part is 1 point, 2 is 2, 3 is 3, 4-5 are 5, 6-8 are 8, 9-13 are 13 and 14 or
        // more are 21.
        let by_count: Vec<Option<u32>> = (0..=30).map(|n| matrix.points_for(n)).collect();
        let mut expected = vec![None, Some(1), Some(2), Some(3), Some(5), Some(5)];
        expected.extend([Some(8); 3]);
        expected.extend([Some(13); 5]);
        expected.extend([Some(21); 17]);
        assert_eq!(by_count, expected);
    }

    #[test]
    fn it_knows_which_values_it_holds() {
        let matrix = DifficultyMatrix::from_json(VALID).expect("valid");
        assert!(matrix.contains(7));
        assert!(!matrix.contains(5));
        assert!(!matrix.contains(0));
    }

    #[test]
    fn points_follow_the_ranges_and_the_last_one_has_no_end() {
        let matrix = DifficultyMatrix::from_json(VALID).expect("valid");
        assert_eq!(matrix.points_for(0), None);
        assert_eq!(matrix.points_for(1), Some(1));
        assert_eq!(matrix.points_for(2), Some(3));
        assert_eq!(matrix.points_for(4), Some(3));
        assert_eq!(matrix.points_for(5), Some(7));
        assert_eq!(matrix.points_for(500), Some(7));
    }

    #[test]
    fn a_level_without_points_or_moving_parts_or_with_a_misspelt_key_is_refused() {
        assert!(
            error_of(r#"{"levels": [{"moving_parts": {"min": 1}}]}"#)
                .contains("missing field `points`")
        );
        assert!(
            error_of(r#"{"levels": [{"points": 1}]}"#).contains("missing field `moving_parts`")
        );
        assert!(
            error_of(r#"{"levels": [{"pionts": 1, "moving_parts": {"min": 1}}]}"#)
                .contains("unknown field")
        );
        // The old shape, time per value, is refused rather than silently read.
        assert!(
            error_of(r#"{"levels": [{"points": 1, "effort": "2 hours"}]}"#)
                .contains("unknown field `effort`")
        );
    }

    #[test]
    fn a_point_value_listed_twice_is_refused() {
        let message = error_of(
            r#"{"levels": [{"points": 2, "moving_parts": {"min": 1, "max": 1}},
                           {"points": 2, "moving_parts": {"min": 2}}]}"#,
        );
        assert_eq!(
            message,
            "the difficulty matrix lists 2 points more than once"
        );
    }

    #[test]
    fn an_empty_matrix_and_zero_points_are_refused() {
        assert!(error_of(r#"{"levels": []}"#).contains("lists no point values"));
        assert!(
            error_of(r#"{"levels": [{"points": 0, "moving_parts": {"min": 1}}]}"#).contains("zero")
        );
    }

    #[test]
    fn ranges_that_do_not_start_at_one_leave_a_gap_or_overlap_are_refused() {
        let not_from_one = error_of(r#"{"levels": [{"points": 1, "moving_parts": {"min": 2}}]}"#);
        assert!(not_from_one.contains("start at 2, not 1"), "{not_from_one}");
        let gap = error_of(
            r#"{"levels": [{"points": 1, "moving_parts": {"min": 1, "max": 2}},
                           {"points": 3, "moving_parts": {"min": 4}}]}"#,
        );
        assert!(gap.contains("for 3 points start at 4, not 3"), "{gap}");
        let overlap = error_of(
            r#"{"levels": [{"points": 1, "moving_parts": {"min": 1, "max": 2}},
                           {"points": 3, "moving_parts": {"min": 2}}]}"#,
        );
        assert!(overlap.contains("start at 2, not 3"), "{overlap}");
    }

    #[test]
    fn more_points_for_fewer_moving_parts_is_refused() {
        // Sorted by points, the 1-point level comes first and does not start at one moving part.
        let inverted = error_of(
            r#"{"levels": [{"points": 5, "moving_parts": {"min": 1, "max": 3}},
                           {"points": 1, "moving_parts": {"min": 4}}]}"#,
        );
        assert!(
            inverted.contains("for 1 points start at 4, not 1"),
            "{inverted}"
        );
    }

    #[test]
    fn only_the_highest_value_is_open_ended_and_it_must_be() {
        assert!(
            error_of(
                r#"{"levels": [{"points": 1, "moving_parts": {"min": 1}},
                               {"points": 2, "moving_parts": {"min": 2}}]}"#
            )
            .contains("only the difficulty matrix's highest value may be open-ended, not 1 points")
        );
        assert!(
            error_of(r#"{"levels": [{"points": 1, "moving_parts": {"min": 1, "max": 3}}]}"#)
                .contains("highest value, 1 points, must be open-ended")
        );
    }

    #[test]
    fn a_range_that_ends_before_it_starts_is_refused() {
        assert!(
            error_of(
                r#"{"levels": [{"points": 1, "moving_parts": {"min": 1, "max": 0}},
                               {"points": 2, "moving_parts": {"min": 1}}]}"#
            )
            .contains("1 points a range of moving parts that ends before it starts")
        );
    }

    #[test]
    fn a_range_whose_end_leaves_no_room_for_the_next_level_is_refused_not_wrapped() {
        // Wrapped, the next level could start at zero and give points for no moving part at all.
        let message = error_of(
            r#"{"levels": [{"points": 1, "moving_parts": {"min": 1, "max": 4294967295}},
                           {"points": 2, "moving_parts": {"min": 0}}]}"#,
        );
        assert_eq!(
            message,
            "the difficulty matrix gives 1 points a range of moving parts that is too large"
        );
    }

    #[test]
    fn a_file_that_is_not_json_or_does_not_exist_is_refused() {
        assert!(error_of("not json").contains("not valid"));
        let missing = DifficultyMatrix::load(Path::new("/no/such/difficulty-matrix.json"))
            .expect_err("no such file");
        assert!(
            missing
                .to_string()
                .contains("/no/such/difficulty-matrix.json")
        );
    }
}
