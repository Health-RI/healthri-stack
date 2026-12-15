-- The products and projects PO Box writes tickets for: one row each.
--
-- `entry` is the product or project as the products file writes it (name, summary, boards,
-- repositories), kept whole. The server validates it with the rules the file is held to; the
-- database does not look inside it, nothing queries it, and a change to what an entry may hold
-- needs no migration of the table (only of the stored documents, if a field goes away).
CREATE TABLE catalog_entries (
    id         text        PRIMARY KEY,
    -- A project covers several repositories, a product one.
    kind       text        NOT NULL CHECK (kind IN ('product', 'project')),
    -- The order the lists are shown in: every project, then every product, each by position.
    position   integer     NOT NULL UNIQUE,
    entry      jsonb       NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    -- The column and the document must never name different entries.
    CONSTRAINT catalog_entries_id_matches_entry CHECK (entry ->> 'id' = id)
);
