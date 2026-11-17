//! The mocks in `tools/` (the same ones `pnpm nx serve` runs), each started on a free local port.

// Each test binary uses a different part of these helpers.
#![allow(dead_code, unused_imports)]
// A failed unwrap or panic is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

pub mod fake_ckan;
pub mod fake_dispatcher;
pub mod fake_piveau;
