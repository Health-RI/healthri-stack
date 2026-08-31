-- Baseline migration: enables gen_random_uuid() used for primary keys.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
