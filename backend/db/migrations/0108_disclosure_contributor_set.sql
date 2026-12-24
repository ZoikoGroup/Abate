-- 0108_disclosure_contributor_set.sql
-- Domain S06 (Privacy Release): remember who was actually measured, not only who was in the cohort.
-- Two cohorts can differ by five members and by one person with data, so differencing must be checked on both.
-- NULL for releases made before this column existed.

ALTER TABLE disclosure_ledger ADD COLUMN IF NOT EXISTS contributor_set text;
