//! A whole sync run against fake CKAN and Dispatcher services and the in-memory store: the
//! lifecycle of a dataset (create, edit, delete, restore) and every way it can go wrong.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod support;

use std::time::Duration;

use axum::http::StatusCode;
use chrono::Utc;
use ncp_sync_server::dispatcher::Dispatcher;
use ncp_sync_server::piveau::Piveau;
use ncp_sync_server::store::{Event, MemoryStore, Op, Outcome, Pending, Record, Status, Store};
use ncp_sync_server::sync::{Engine, RunError, Settings, Summary};
use support::fake_dispatcher::{self, FakeDispatcher, Outcome as NcpOutcome};
use support::fake_piveau::{CATALOGUE, FakePiveau, new_id};

const V1: &str = r#"<https://example.org/d> <http://purl.org/dc/terms/title> "Version 1" ."#;
const V1_REFORMATTED: &str = r#"
    @prefix dct: <http://purl.org/dc/terms/> .
    <https://example.org/d>   dct:title   "Version 1" .
"#;
const V2: &str = r#"<https://example.org/d> <http://purl.org/dc/terms/title> "Version 2" ."#;
const INVALID: &str =
    "<https://example.org/d> <http://purl.org/dc/terms/relation> <['https://x']> .";

struct Harness {
    source: FakePiveau,
    ncp: FakeDispatcher,
    store: MemoryStore,
    engine: Engine<Piveau, MemoryStore>,
}

impl Harness {
    async fn new() -> Self {
        Self::with_settings(Settings {
            pending_timeout: Duration::from_secs(3600),
            max_deletes_per_run: 10,
        })
        .await
    }

    async fn with_settings(settings: Settings) -> Self {
        let source = FakePiveau::start().await;
        let ncp = FakeDispatcher::start().await;
        let store = MemoryStore::default();
        let timeout = Duration::from_secs(5);
        let engine = Engine::new(
            Piveau::new(source.base_url(), vec![CATALOGUE.to_owned()], timeout).unwrap(),
            Dispatcher::new(ncp.base_url(), fake_dispatcher::API_KEY, timeout).unwrap(),
            store.clone(),
            settings,
        );
        Self {
            source,
            ncp,
            store,
            engine,
        }
    }

    async fn run(&self) -> Summary {
        self.engine.run().await.unwrap()
    }

    /// Runs until nothing is in flight any more (the fake Dispatcher needs a few lookups).
    async fn run_until_settled(&self) {
        for _ in 0..10 {
            self.run().await;
            let records = self.store.records().await.unwrap();
            if records.iter().all(|record| record.pending.is_none()) {
                return;
            }
        }
        panic!("still in flight after 10 runs");
    }

    fn record(&self, id: &str) -> Record {
        self.store.record(id).unwrap()
    }

    fn events(&self, id: &str) -> Vec<Event> {
        self.store
            .events()
            .into_iter()
            .filter(|event| event.source_id == id)
            .collect()
    }
}

#[tokio::test]
async fn a_new_dataset_is_created_and_its_object_id_kept() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);

    h.run_until_settled().await;

    let record = h.record(&id);
    assert_eq!(record.status, Status::Synced);
    let object_id = record.ncp_object_id.unwrap();
    assert_eq!(h.ncp.datasets()[&object_id], V1);
    let events = h.events(&id);
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].op, Op::Create);
    assert_eq!(events[0].outcome, Outcome::Succeeded);
    assert_eq!(events[0].ncp_object_id.as_deref(), Some(object_id.as_str()));
    assert!(events[0].correlation_id.is_some());
}

#[tokio::test]
async fn an_unchanged_or_merely_reformatted_dataset_is_not_sent_again() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);
    h.run_until_settled().await;

    h.source.put(&id, V1_REFORMATTED);
    let summary = h.run().await;

    assert_eq!(summary.unchanged, 1);
    assert_eq!(summary.submitted, 0);
    assert_eq!(h.ncp.submissions().len(), 1);
}

#[tokio::test]
async fn an_edit_updates_the_same_object() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);
    h.run_until_settled().await;
    let object_id = h.record(&id).ncp_object_id.unwrap();

    h.source.put(&id, V2);
    h.run_until_settled().await;

    let record = h.record(&id);
    assert_eq!(record.status, Status::Synced);
    assert_eq!(record.ncp_object_id.as_deref(), Some(object_id.as_str()));
    assert_eq!(h.ncp.datasets()[&object_id], V2);
    assert_eq!(h.ncp.datasets().len(), 1);
}

#[tokio::test]
async fn a_removed_dataset_is_deleted_and_a_restored_one_created_anew() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);
    h.run_until_settled().await;
    let first_object_id = h.record(&id).ncp_object_id.unwrap();

    h.source.remove(&id);
    h.run_until_settled().await;
    let record = h.record(&id);
    assert_eq!(record.status, Status::Deleted);
    assert_eq!(record.ncp_object_id, None);
    assert!(h.ncp.datasets().is_empty());

    h.source.put(&id, V1);
    h.run_until_settled().await;
    let second_object_id = h.record(&id).ncp_object_id.unwrap();
    assert_ne!(first_object_id, second_object_id);
    assert_eq!(h.ncp.datasets().len(), 1);

    let ops: Vec<_> = h
        .events(&id)
        .iter()
        .map(|e| (e.op, e.ncp_object_id.clone()))
        .collect();
    assert_eq!(
        ops,
        vec![
            (Op::Create, Some(first_object_id.clone())),
            (Op::Delete, Some(first_object_id)),
            (Op::Create, Some(second_object_id)),
        ]
    );
}

#[tokio::test]
async fn a_delete_answered_without_a_handle_is_settled_at_once() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);
    h.run_until_settled().await;
    h.ncp.set_delete_has_body(false);

    h.source.remove(&id);
    h.run().await;

    assert_eq!(h.record(&id).status, Status::Deleted);
    assert!(h.ncp.datasets().is_empty());
}

#[tokio::test]
async fn a_refused_version_is_not_resent_until_it_changes() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);
    h.ncp
        .set_outcome(NcpOutcome::Fail("ERR_HD_0101".to_owned()));
    h.run_until_settled().await;

    let record = h.record(&id);
    assert_eq!(record.status, Status::Failed);
    assert!(record.last_error.unwrap().starts_with("ERR_HD_0101"));
    assert_eq!(h.events(&id)[0].outcome, Outcome::Failed);

    h.ncp.set_outcome(NcpOutcome::Succeed);
    h.run_until_settled().await;
    assert_eq!(
        h.ncp.submissions().len(),
        1,
        "the refused version was sent again"
    );

    h.source.put(&id, V2);
    h.run_until_settled().await;
    assert_eq!(h.record(&id).status, Status::Synced);
    assert_eq!(h.ncp.submissions().len(), 2);
}

#[tokio::test]
async fn a_refused_update_keeps_what_the_ncp_still_has() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);
    h.run_until_settled().await;
    let synced = h.record(&id);

    h.ncp
        .set_outcome(NcpOutcome::Fail("ERR_HD_0101".to_owned()));
    h.source.put(&id, V2);
    h.run_until_settled().await;

    let record = h.record(&id);
    assert_eq!(record.status, Status::Failed);
    assert_eq!(record.ncp_object_id, synced.ncp_object_id);
    assert_eq!(record.synced_hash, synced.synced_hash);

    // Reverting to what the NCP has needs no submission.
    h.source.put(&id, V1);
    h.run().await;
    assert_eq!(h.record(&id).status, Status::Synced);
    assert_eq!(h.ncp.submissions().len(), 2);
}

#[tokio::test]
async fn identical_contents_count_as_success() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);
    h.run_until_settled().await;

    h.ncp
        .set_outcome(NcpOutcome::Fail("ERR_HD_0105".to_owned()));
    h.source.put(&id, V2);
    h.run_until_settled().await;

    let record = h.record(&id);
    assert_eq!(record.status, Status::Synced);
    assert_eq!(record.last_error, None);
}

#[tokio::test]
async fn a_clearly_rejected_create_fails_but_an_unclear_one_needs_attention() {
    let h = Harness::new().await;
    let rejected = new_id();
    h.source.put(&rejected, V1);
    h.ncp.reject_next(StatusCode::BAD_REQUEST);
    h.run().await;
    assert_eq!(h.record(&rejected).status, Status::Failed);

    let h = Harness::new().await;
    let unclear = new_id();
    h.source.put(&unclear, V1);
    h.ncp.reject_next(StatusCode::INTERNAL_SERVER_ERROR);
    h.run().await;
    assert_eq!(h.record(&unclear).status, Status::NeedsAttention);
    assert_eq!(h.events(&unclear)[0].outcome, Outcome::NeedsAttention);

    // Never sent again on its own: a repeat could duplicate it at the NCP.
    h.run_until_settled().await;
    assert_eq!(h.ncp.submissions().len(), 1);
}

#[tokio::test]
async fn an_unclear_update_is_tried_again() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);
    h.run_until_settled().await;

    h.source.put(&id, V2);
    h.ncp.reject_next(StatusCode::BAD_GATEWAY);
    h.run().await;
    assert!(h.record(&id).pending.is_none());

    h.run_until_settled().await;
    let object_id = h.record(&id).ncp_object_id.unwrap();
    assert_eq!(h.ncp.datasets()[&object_id], V2);
}

#[tokio::test]
async fn a_create_interrupted_before_its_answer_was_saved_needs_attention() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);
    let mut record = Record::new(id.clone(), Utc::now());
    record.pending = Some(Pending {
        op: Op::Create,
        hash: Some("sha256:whatever".to_owned()),
        database_id: None,
        since: Utc::now(),
    });
    h.store.save(&record, None).await.unwrap();

    h.run_until_settled().await;

    assert_eq!(h.record(&id).status, Status::NeedsAttention);
    assert!(h.ncp.submissions().is_empty());
}

#[tokio::test]
async fn a_submission_without_a_final_report_times_out() {
    let h = Harness::with_settings(Settings {
        pending_timeout: Duration::ZERO,
        max_deletes_per_run: 10,
    })
    .await;
    let id = new_id();
    h.source.put(&id, V1);
    h.ncp.set_outcome(NcpOutcome::Never);

    h.run_until_settled().await;

    let record = h.record(&id);
    assert_eq!(record.status, Status::NeedsAttention);
    assert!(record.last_error.unwrap().contains("in time"));
}

#[tokio::test]
async fn a_dataset_removed_while_its_create_is_in_flight_is_deleted_afterwards() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);
    h.run().await;
    assert!(h.record(&id).pending.is_some());

    h.source.remove(&id);
    h.run_until_settled().await;
    // The create settled first; the delete needs a run of its own.
    h.run_until_settled().await;

    assert_eq!(h.record(&id).status, Status::Deleted);
    assert!(h.ncp.datasets().is_empty());
}

#[tokio::test]
async fn too_many_disappearances_hold_back_every_delete() {
    let h = Harness::with_settings(Settings {
        pending_timeout: Duration::from_secs(3600),
        max_deletes_per_run: 2,
    })
    .await;
    let ids: Vec<String> = (0..3).map(|_| new_id()).collect();
    for id in &ids {
        h.source.put(id, V1);
    }
    h.run_until_settled().await;

    for id in &ids {
        h.source.remove(id);
    }
    let summary = h.run().await;

    assert_eq!(summary.deletes_held, 3);
    assert_eq!(h.ncp.datasets().len(), 3);
}

#[tokio::test]
async fn a_failed_listing_compares_and_deletes_nothing() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);
    h.run_until_settled().await;

    h.source.set_listing_fails(true);
    assert!(matches!(h.engine.run().await, Err(RunError::Listing(_))));
    assert_eq!(h.record(&id).status, Status::Synced);
    assert_eq!(h.ncp.datasets().len(), 1);
}

#[tokio::test]
async fn invalid_turtle_from_the_source_is_recorded_and_not_sent() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, INVALID);

    let summary = h.run().await;

    assert_eq!(summary.invalid, 1);
    let record = h.record(&id);
    assert_eq!(record.status, Status::Failed);
    assert!(record.last_error.unwrap().contains("invalid"));
    assert!(h.ncp.submissions().is_empty());

    h.source.put(&id, V1);
    h.run_until_settled().await;
    assert_eq!(h.record(&id).status, Status::Synced);
}

#[tokio::test]
async fn an_unreadable_dataset_is_skipped_not_deleted() {
    let h = Harness::new().await;
    let id = new_id();
    h.source.put(&id, V1);
    h.run_until_settled().await;

    h.source.break_dataset(&id);
    let summary = h.run().await;

    assert_eq!(summary.unreadable, 1);
    assert_eq!(h.record(&id).status, Status::Synced);
    assert_eq!(h.ncp.submissions().len(), 1);
}

#[tokio::test]
async fn an_unreachable_dispatcher_leaves_the_dataset_to_the_next_run() {
    let source = FakePiveau::start().await;
    let store = MemoryStore::default();
    // A port nothing listens on.
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let unreachable =
        url::Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    drop(listener);
    let timeout = Duration::from_secs(5);
    let engine = Engine::new(
        Piveau::new(source.base_url(), vec![CATALOGUE.to_owned()], timeout).unwrap(),
        Dispatcher::new(unreachable, fake_dispatcher::API_KEY, timeout).unwrap(),
        store.clone(),
        Settings {
            pending_timeout: Duration::from_secs(3600),
            max_deletes_per_run: 10,
        },
    );
    let id = new_id();
    source.put(&id, V1);

    engine.run().await.unwrap();

    let record = store.record(&id).unwrap();
    assert_eq!(record.status, Status::Deleted);
    assert!(record.pending.is_none());
    assert!(record.last_error.is_some());
    assert!(store.events().is_empty());
}
