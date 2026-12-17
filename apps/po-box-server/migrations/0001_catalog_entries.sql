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
    -- The order each list is shown in: every project, then every product, each by position. The
    -- two lists are numbered apart, so a position is used once within a kind.
    position   integer     NOT NULL,
    entry      jsonb       NOT NULL,
    CONSTRAINT catalog_entries_position_once_per_kind UNIQUE (kind, position),
    -- The column and the document must never name different entries. A CHECK passes when it is
    -- NULL, and `entry ->> 'id'` and `jsonb_typeof(entry -> 'id')` are NULL for a document with no
    -- `id` (or one that is not an object), so the test is made false in that case, and a number
    -- that prints as the id is refused by looking at the type.
    CONSTRAINT catalog_entries_id_matches_entry
        CHECK (COALESCE(jsonb_typeof(entry -> 'id') = 'string' AND entry ->> 'id' = id, false))
);
