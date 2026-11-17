-- One row per CKAN dataset the service has ever seen: what the NCP has of it, and the operation
-- in flight for it, if any. See docs/ncp-sync.md for the state machine.
CREATE TABLE sync_record (
    ckan_id             UUID PRIMARY KEY,
    status              TEXT NOT NULL
        CHECK (status IN ('synced', 'deleted', 'failed', 'needs_attention')),
    ncp_object_id       TEXT,
    synced_hash         TEXT,
    attempted_hash      TEXT,
    pending_op          TEXT CHECK (pending_op IN ('create', 'update', 'delete')),
    pending_hash        TEXT,
    pending_database_id TEXT,
    pending_since       TIMESTAMPTZ,
    last_error          TEXT,
    updated_at          TIMESTAMPTZ NOT NULL,
    -- An operation in flight always knows when it started.
    CHECK ((pending_op IS NULL) = (pending_since IS NULL)),
    -- The NCP's id and the hash of what it has come and go together.
    CHECK ((ncp_object_id IS NULL) = (synced_hash IS NULL))
);

-- Append-only: what was sent for which dataset, and what became of it. No payloads.
CREATE TABLE sync_event (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ckan_id        UUID NOT NULL,
    op             TEXT NOT NULL CHECK (op IN ('create', 'update', 'delete')),
    outcome        TEXT NOT NULL CHECK (outcome IN ('succeeded', 'failed', 'needs_attention')),
    ncp_object_id  TEXT,
    database_id    TEXT,
    correlation_id TEXT,
    error          TEXT,
    at             TIMESTAMPTZ NOT NULL
);

CREATE INDEX sync_event_ckan_id ON sync_event (ckan_id, at);
