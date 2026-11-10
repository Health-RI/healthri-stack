//! In-process stand-ins for the two external APIs this service talks to.

#![allow(dead_code)]
// A failed unwrap or panic is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
// The fakes hold their state's lock for a whole handler on purpose: each handler is one atomic
// step of the faked service, and the handlers are tiny.
#![allow(clippy::significant_drop_tightening)]

pub mod fake_ckan;
pub mod fake_dispatcher;
