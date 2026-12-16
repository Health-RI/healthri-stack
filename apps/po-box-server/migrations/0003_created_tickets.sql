-- The tickets PO Box created in Jira: who, when, what, and roughly how many model tokens it took.
-- It is also how a repeated create request is recognised across a restart: the idempotency key a
-- request carries is unique per account, and a retry whose key is here gets the ticket back. The
-- row is written after Jira has made the ticket, not in the same step (they are two systems), so a
-- crash between the two, or a write that fails, leaves a ticket the log does not know; a retry after
-- that makes a second one. PO Box runs as one instance, which this does not change.
--
-- It holds the Atlassian account id and display name at the time, the product the draft was for,
-- the Jira project, issue type and key it ended up as, and the token counts the browser reported
-- for the conversation that produced the draft. Never the title, the description or anything the
-- person wrote: the ticket itself lives in Jira, and this answers "who made which ticket and when".
-- The counts are approximate by design (see docs/po-box.md) and NULL when the browser sent none.
--
-- Rows are kept for 24 months. There is no job that deletes them; whoever runs the database removes
-- older rows with `DELETE FROM created_tickets WHERE at < now() - interval '24 months'`.
CREATE TABLE created_tickets (
    id                 bigserial   PRIMARY KEY,
    at                 timestamptz NOT NULL DEFAULT now(),
    account_id         text        NOT NULL,
    account_name       text,
    idempotency_key    text        NOT NULL,
    product_id         text        NOT NULL,
    project_key        text        NOT NULL,
    issue_type         text        NOT NULL,
    jira_key           text        NOT NULL,
    input_tokens       bigint      CHECK (input_tokens >= 0),
    output_tokens      bigint      CHECK (output_tokens >= 0),
    cache_write_tokens bigint      CHECK (cache_write_tokens >= 0),
    cache_read_tokens  bigint      CHECK (cache_read_tokens >= 0),
    -- The four counts are stored together or not at all.
    CONSTRAINT token_counts_together CHECK (
        (input_tokens IS NULL) = (output_tokens IS NULL)
        AND (input_tokens IS NULL) = (cache_write_tokens IS NULL)
        AND (input_tokens IS NULL) = (cache_read_tokens IS NULL)
    ),
    UNIQUE (account_id, idempotency_key)
);

-- Reading the log by time (who made tickets this month) and by Jira key (who made IMPL-123).
CREATE INDEX created_tickets_by_time ON created_tickets (at DESC, id DESC);
CREATE INDEX created_tickets_by_jira_key ON created_tickets (jira_key);
