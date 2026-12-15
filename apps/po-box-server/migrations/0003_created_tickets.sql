-- The tickets PO Box created in Jira: who, when, what, and roughly how many model tokens it took.
-- It is also how a repeated create request is recognised, so a restart (or a second server) cannot
-- make a second ticket out of a retry: the idempotency key a request carries is unique per account.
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
    UNIQUE (account_id, idempotency_key)
);

-- Reading the log by time (who made tickets this month) and by Jira key (who made IMPL-123).
CREATE INDEX created_tickets_by_time ON created_tickets (at DESC, id DESC);
CREATE INDEX created_tickets_by_jira_key ON created_tickets (jira_key);
