-- A before/after comparison needs to know which cohort each release measured.
ALTER TABLE released_artifact ADD COLUMN IF NOT EXISTS cohort_ref text;
ALTER TABLE evaluation ADD COLUMN IF NOT EXISTS adjacent_post_release_ids jsonb NOT NULL DEFAULT '[]';

-- The migration role does not bypass RLS, so the backfill needs FORCE lifted while it runs (same transaction).
ALTER TABLE released_artifact NO FORCE ROW LEVEL SECURITY;
ALTER TABLE privacy_release NO FORCE ROW LEVEL SECURITY;
ALTER TABLE metric_snapshot NO FORCE ROW LEVEL SECURITY;

UPDATE released_artifact a SET cohort_ref = s.cohort_ref
  FROM privacy_release r JOIN metric_snapshot s ON s.id = r.snapshot_id
  WHERE r.id = a.release_id AND a.cohort_ref IS NULL;

ALTER TABLE released_artifact FORCE ROW LEVEL SECURITY;
ALTER TABLE privacy_release FORCE ROW LEVEL SECURITY;
ALTER TABLE metric_snapshot FORCE ROW LEVEL SECURITY;
