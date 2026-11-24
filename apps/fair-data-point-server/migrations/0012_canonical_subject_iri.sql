-- A record's `subject_iri` is now the canonical form of a persistent identifier (`pid.rs`): a
-- DOI written as `http://dx.doi.org/10.x/y` and as `https://doi.org/10.x/y` is one dataset, so
-- both are stored, compared and refused as duplicates under one IRI.
--
-- Derive it again for every existing row, once, at startup, through the same backfill that filled
-- the other summary columns (`resources::backfill_summaries`): canonicalising needs the parsed
-- document, not SQL.
UPDATE resources SET summary_derived = false;
