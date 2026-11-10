//! `ncp-sync-server`: keeps the National Contact Point's catalogue in step with an organisation's
//! CKAN catalogue. See `docs/ncp-sync.md` for what it does and why it is built this way.

pub mod config;
pub mod dispatcher;
pub mod health;
