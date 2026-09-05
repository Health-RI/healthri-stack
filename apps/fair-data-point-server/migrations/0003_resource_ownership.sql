-- Backfilled with '' for any pre-existing dev rows, then the default is dropped so every future
-- insert must supply an owner explicitly (no silent fallback).
ALTER TABLE resources ADD COLUMN owner_subject TEXT NOT NULL DEFAULT '';
ALTER TABLE resources ALTER COLUMN owner_subject DROP DEFAULT;

-- owner_subject is whichever IdP issued the `sub` claim at submission time. If the IdP is ever
-- swapped for another, a new IdP won't reissue the same `sub` values, and every pre-swap row's
-- ownership becomes unresolvable except by an admin. That's a data-migration problem for whenever
-- that mandate is actually exercised, not solved here.
