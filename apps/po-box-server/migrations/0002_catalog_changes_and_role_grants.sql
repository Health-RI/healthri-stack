-- Who changed which product or project, and when: an append-only record, written in the same
-- transaction as the change it records, so a change and its record are never one without the other.
--
-- It holds the editor's Atlassian account id and name, what was done, the id and name of the product
-- or project, and the *names* of the inputs that changed. Never what they were changed to or from:
-- a description can be long, and the point is to answer "who touched this", not to keep a second
-- copy of the content. One short row per change; the server never trims it.
CREATE TABLE catalog_changes (
    id           bigserial   PRIMARY KEY,
    at           timestamptz NOT NULL DEFAULT now(),
    editor       text        NOT NULL,
    editor_name  text,
    action       text        NOT NULL CHECK (action IN ('added', 'changed', 'removed')),
    product_id   text        NOT NULL,
    product_name text        NOT NULL,
    fields       text[]      NOT NULL DEFAULT '{}'
);

-- The latest changes are what the screen shows.
CREATE INDEX catalog_changes_latest ON catalog_changes (at DESC, id DESC);

-- Who may do what: a row gives one Atlassian account one role. A role name is policy that belongs
-- next to what it protects (`product_admin` for `product-editor`), so the table does not list the
-- roles that exist; it only says who holds which.
CREATE TABLE role_grants (
    account_id text        NOT NULL,
    role       text        NOT NULL,
    granted_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, role)
);

-- Which roles have had their first holders named at start-up (`INITIAL_PRODUCT_EDITORS`). Once a role
-- is here the setting is never applied to it again, so taking the role from everyone (an incident, an
-- offboarding) is not undone by the next restart giving it back to the accounts in the setting.
CREATE TABLE role_bootstraps (
    role    text        PRIMARY KEY,
    done_at timestamptz NOT NULL DEFAULT now()
);
