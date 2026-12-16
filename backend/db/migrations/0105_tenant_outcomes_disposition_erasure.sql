-- Tenant-owned outcome definitions, durable hazard dispositions, and erasure of identity links.
--
-- Outcome definitions were originally platform-global.  Tenant-authored definitions now belong to
-- exactly one tenant; only the four shipped prototypes remain shared.  Existing non-prototype
-- global rows are deliberately quarantined (not exposed by the policies below) because there is
-- no trustworthy historical tenant owner to assign during this migration.

-- 1. Tenant-owned outcome definitions; the four built-ins remain shared and read-only.
ALTER TABLE outcome_definition
  ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES tenant(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS is_prototype boolean NOT NULL DEFAULT false;

-- This migration and the local fixture seeder run as the non-bypass-RLS migrator. It needs an
-- explicit policy because outcome_definition is FORCE RLS; no runtime role receives this access.
DROP POLICY IF EXISTS outcome_definition_migrator_manage ON outcome_definition;
CREATE POLICY outcome_definition_migrator_manage ON outcome_definition
  FOR ALL TO abate_migrator
  USING (true)
  WITH CHECK (true);

UPDATE outcome_definition
SET is_prototype = true
WHERE tenant_id IS NULL
  AND version = 1
  AND outcome_id IN (
    'WORKLOAD_SUSTAINABILITY',
    'ROLE_CLARITY',
    'FRAGMENTATION_INDEX',
    'AI_REWORK_RATE'
  );

-- The previous global primary key prevented two tenants from using the same local outcome key.
ALTER TABLE outcome_definition DROP CONSTRAINT IF EXISTS outcome_definition_pkey;
CREATE UNIQUE INDEX IF NOT EXISTS uq_outcome_definition_scope_key
  ON outcome_definition (COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), outcome_id, version);
CREATE INDEX IF NOT EXISTS idx_outcome_definition_tenant_key
  ON outcome_definition (tenant_id, outcome_id, version);

ALTER TABLE outcome_definition ENABLE ROW LEVEL SECURITY;
ALTER TABLE outcome_definition FORCE ROW LEVEL SECURITY;

-- abate_app only reads its definitions plus the shipped prototypes. Definition changes run via
-- the dedicated Plane-B performance role; this also prevents application-role changes to prototypes.
REVOKE INSERT, UPDATE, DELETE ON outcome_definition FROM abate_app;
REVOKE DELETE ON outcome_definition FROM abate_performance;
GRANT SELECT, INSERT, UPDATE ON outcome_definition TO abate_performance;

DROP POLICY IF EXISTS outcome_definition_read ON outcome_definition;
DROP POLICY IF EXISTS outcome_definition_app_read ON outcome_definition;
CREATE POLICY outcome_definition_app_read ON outcome_definition
  FOR SELECT TO abate_app
  USING (
    (is_prototype AND tenant_id IS NULL)
    OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

DROP POLICY IF EXISTS outcome_definition_performance_read ON outcome_definition;
DROP POLICY IF EXISTS outcome_definition_performance_select ON outcome_definition;
CREATE POLICY outcome_definition_performance_select ON outcome_definition
  FOR SELECT TO abate_performance
  USING (
    (is_prototype AND tenant_id IS NULL)
    OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

DROP POLICY IF EXISTS outcome_definition_performance_insert ON outcome_definition;
CREATE POLICY outcome_definition_performance_insert ON outcome_definition
  FOR INSERT TO abate_performance
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND is_prototype = false
  );

DROP POLICY IF EXISTS outcome_definition_performance_update ON outcome_definition;
CREATE POLICY outcome_definition_performance_update ON outcome_definition
  FOR UPDATE TO abate_performance
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND is_prototype = false
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND is_prototype = false
  );

-- 2. Persist the full formal disposition decision rather than echoing request-only metadata.
ALTER TABLE hazard
  ADD COLUMN IF NOT EXISTS disposition_rationale text,
  ADD COLUMN IF NOT EXISTS residual_risk text,
  ADD COLUMN IF NOT EXISTS review_date date;

-- Defense in depth for clients that bypass the HTTP route: a closure disposition must have a
-- closed control and no control that is still active. Cancelled and superseded controls are terminal.
CREATE OR REPLACE FUNCTION assert_hazard_disposition_controls() RETURNS trigger AS $$
DECLARE
  has_closed boolean;
  has_active boolean;
BEGIN
  IF NEW.disposition NOT IN ('CONTROLLED', 'VERIFIED_CLOSURE') THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM intervention
    WHERE tenant_id = NEW.tenant_id
      AND hazard_id = NEW.id
      AND state = 'CLOSED'
  ) INTO has_closed;

  SELECT EXISTS (
    SELECT 1 FROM intervention
    WHERE tenant_id = NEW.tenant_id
      AND hazard_id = NEW.id
      AND state NOT IN ('CLOSED', 'CANCELLED', 'SUPERSEDED')
  ) INTO has_active;

  IF NOT has_closed THEN
    RAISE EXCEPTION 'CONTROLLED and VERIFIED_CLOSURE require at least one CLOSED control';
  END IF;
  IF has_active THEN
    RAISE EXCEPTION 'CONTROLLED and VERIFIED_CLOSURE are blocked while a control is still in progress';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- The existing Plane-A trigger sorts first, so a Plane-B caller is still rejected for the plane
-- boundary before any control-state detail is disclosed.
DROP TRIGGER IF EXISTS zzz_hazard_disposition_controls_guard ON hazard;
CREATE TRIGGER zzz_hazard_disposition_controls_guard
  BEFORE UPDATE OF disposition ON hazard
  FOR EACH ROW EXECUTE FUNCTION assert_hazard_disposition_controls();

-- 3. A successful erasure also removes the raw-subject-to-pseudonym link through the identity role.
GRANT DELETE ON identity_map TO abate_identity;
