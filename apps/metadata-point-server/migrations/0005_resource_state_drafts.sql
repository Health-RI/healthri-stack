ALTER TABLE resources ADD COLUMN state TEXT NOT NULL DEFAULT 'published';

UPDATE resources SET state = 'published' WHERE state IS NULL;
