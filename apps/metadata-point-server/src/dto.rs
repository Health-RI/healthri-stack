//! Small response shapes shared by more than one handler module, kept here instead of duplicated
//! per module. Anything used by only one module belongs next to that module instead.

use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

/// The `201 Created` response of an endpoint that only hands back the new row's id — currently
/// [`crate::metadata_schemas::create`] and [`crate::resources::submit`].
#[derive(Debug, Serialize, ToSchema)]
pub struct CreatedId {
    pub id: Uuid,
}

/// The `201 Created` response of [`crate::schema_versions::release`].
#[derive(Debug, Serialize, ToSchema)]
pub struct ReleasedVersion {
    pub id: Uuid,
    pub version: String,
}
