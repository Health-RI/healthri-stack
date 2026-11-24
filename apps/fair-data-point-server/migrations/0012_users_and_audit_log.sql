-- Who changed what, and when: an append-only log for admins (see `src/audit.rs`).
--
-- `users` holds the least that makes an entry readable: the Keycloak `sub` it is keyed by and the
-- person's current username. It is upserted on every authenticated write, so a renamed account
-- shows under its new name on all its entries instead of as two people. No email and no roles:
-- Keycloak stays the source of those, and the FDP has no use for them here.
CREATE TABLE users (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    subject       TEXT NOT NULL UNIQUE,
    display_name  TEXT,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per change, or per write that was refused. It names the fields an edit changed, never
-- their old or new values: a record's content (contact names and emails among it) must not become
-- a second copy of personal data in a log. `record_id` has no foreign key on purpose: an entry
-- outlives the record it is about. Entries are kept for `AUDIT_LOG_RETENTION_DAYS` and then
-- purged, together with any user no remaining entry refers to.
CREATE TABLE audit_entries (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    occurred_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    user_id        UUID NOT NULL REFERENCES users (id),
    action         TEXT NOT NULL CHECK (action IN (
        'resource_created',
        'resource_draft_created',
        'resource_updated',
        'resource_published',
        'resource_schema_linked',
        'resource_schema_unlinked',
        'schema_created',
        'schema_draft_created',
        'schema_draft_updated',
        'schema_draft_discarded',
        'schema_version_released'
    )),
    outcome        TEXT NOT NULL CHECK (outcome IN ('done', 'refused')),
    record_kind    TEXT NOT NULL CHECK (record_kind IN ('resource', 'schema')),
    record_id      UUID NOT NULL,
    record_name    TEXT,
    changed_fields TEXT[] NOT NULL DEFAULT '{}'
);

-- The admin list, newest first with the id as tie-break; the person filter; "what happened to this
-- record".
CREATE INDEX audit_entries_order_idx ON audit_entries (occurred_at DESC, id DESC);
CREATE INDEX audit_entries_user_idx ON audit_entries (user_id);
CREATE INDEX audit_entries_record_idx ON audit_entries (record_kind, record_id);

-- An entry is never edited: only inserted, and deleted by the retention purge.
CREATE FUNCTION audit_entries_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit entries are append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_entries_no_update
    BEFORE UPDATE ON audit_entries
    FOR EACH ROW EXECUTE FUNCTION audit_entries_append_only();
