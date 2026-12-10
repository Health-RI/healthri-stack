//! The team's difficulty matrix: the story-point values a story can have, and what amount of work
//! each one stands for.
//!
//! It is configuration, not code: read once at startup from a committed file
//! (`DIFFICULTY_MATRIX_FILE`) and checked, so a broken matrix stops the server instead of surfacing
//! when the first story is estimated. Nothing here knows which values the team uses; the file says.
//! The assistant reads the matrix in its prompt and may only pick one of its values, the client
//! lists it (through `GET /difficulty-matrix`) so a Product Owner can change the points, and a
//! draft whose points are not in it cannot be created.

use std::{collections::HashSet, fs, path::Path};

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Debug, thiserror::Error)]
pub enum DifficultyError {
    #[error("could not read the difficulty matrix file {path}: {source}")]
    Read {
        path: String,
        source: std::io::Error,
    },
    /// Also what a level without `points` or `effort`, or with a misspelt key, ends up as: the
    /// message names the missing or unknown field.
    #[error("the difficulty matrix is not valid: {0}")]
    Parse(#[from] serde_json::Error),
    #[error("the difficulty matrix lists no point values")]
    Empty,
    #[error("the difficulty matrix has a point value of zero")]
    ZeroPoints,
    #[error("the difficulty matrix lists {0} points more than once")]
    Duplicate(u32),
    #[error("the difficulty matrix gives {0} points no effort")]
    EmptyEffort(u32),
}

/// One point value and the amount of work it stands for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct DifficultyLevel {
    /// The story points.
    pub points: u32,
    /// What they stand for, as the team says it (for example `1 day`). Shown as written.
    pub effort: String,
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
        for level in &mut levels {
            if level.points == 0 {
                return Err(DifficultyError::ZeroPoints);
            }
            if !seen.insert(level.points) {
                return Err(DifficultyError::Duplicate(level.points));
            }
            level.effort = level.effort.trim().to_owned();
            if level.effort.is_empty() {
                return Err(DifficultyError::EmptyEffort(level.points));
            }
        }
        levels.sort_by_key(|level| level.points);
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
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    const VALID: &str = r#"{"levels": [
        {"points": 3, "effort": "1 day"},
        {"points": 1, "effort": "2 hours"},
        {"points": 7, "effort": "4 days"}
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
        assert_eq!(matrix.levels()[2].effort, "4 days");
    }

    #[test]
    fn the_committed_matrix_holds_the_teams_values_and_what_each_stands_for() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("difficulty-matrix.json");
        let matrix = DifficultyMatrix::load(&path).expect("the shipped matrix is valid");
        let listed: Vec<(u32, &str)> = matrix
            .levels()
            .iter()
            .map(|level| (level.points, level.effort.as_str()))
            .collect();
        assert_eq!(
            listed,
            [
                (1, "2 hours"),
                (2, "4 hours"),
                (3, "1 day"),
                (5, "2 days"),
                (7, "4 days")
            ]
        );
    }

    #[test]
    fn it_knows_which_values_it_holds() {
        let matrix = DifficultyMatrix::from_json(VALID).expect("valid");
        assert!(matrix.contains(7));
        assert!(!matrix.contains(5));
        assert!(!matrix.contains(0));
    }

    #[test]
    fn a_level_without_points_is_refused_and_the_error_names_the_field() {
        let message = error_of(r#"{"levels": [{"effort": "2 hours"}]}"#);
        assert!(message.contains("missing field `points`"), "{message}");
    }

    #[test]
    fn a_level_without_an_effort_or_with_a_misspelt_key_is_refused() {
        assert!(error_of(r#"{"levels": [{"points": 1}]}"#).contains("missing field `effort`"));
        assert!(
            error_of(r#"{"levels": [{"pionts": 1, "effort": "x"}]}"#).contains("unknown field")
        );
    }

    #[test]
    fn a_point_value_listed_twice_is_refused() {
        let message = error_of(
            r#"{"levels": [{"points": 2, "effort": "4 hours"}, {"points": 2, "effort": "1 day"}]}"#,
        );
        assert_eq!(
            message,
            "the difficulty matrix lists 2 points more than once"
        );
    }

    #[test]
    fn an_empty_matrix_zero_points_and_a_blank_effort_are_refused() {
        assert!(error_of(r#"{"levels": []}"#).contains("lists no point values"));
        assert!(error_of(r#"{"levels": [{"points": 0, "effort": "x"}]}"#).contains("zero"));
        assert!(
            error_of(r#"{"levels": [{"points": 4, "effort": "  "}]}"#)
                .contains("gives 4 points no effort")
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
