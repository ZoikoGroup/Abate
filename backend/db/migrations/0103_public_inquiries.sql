-- backend/db/migrations/0103_public_inquiries.sql
-- Public Governance, Data-Rights, Security, Support & Consultation Inquiry Intake.
-- Runs strictly under insert-only `abate_public_intake` role; only `abate_platform_admin` may read/review.
-- Enforces constitutional data minimization: no raw employee or workforce data permitted.

CREATE TABLE IF NOT EXISTS public_inquiry (
  id uuid PRIMARY KEY,
  source_path text NOT NULL,
  category text NOT NULL CHECK (category IN ('CONTACT', 'DATA_RIGHTS', 'SECURITY_REVIEW', 'SUPPORT', 'CONSULTATION', 'OTHER')),
  email text,
  organization_name text,
  notes text NOT NULL,
  no_employee_data_confirmed boolean NOT NULL CHECK (no_employee_data_confirmed = true),
  status text NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('RECEIVED', 'REVIEWED', 'CLOSED')),
  idempotency_key text UNIQUE,
  retain_until timestamptz NOT NULL DEFAULT (now() + interval '90 days'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_public_inquiry_status_created ON public_inquiry (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_public_inquiry_category_created ON public_inquiry (category, created_at DESC);

-- Strictly insert-only for public intake; zero read access for tenant app / worker / ops roles.
REVOKE ALL ON public_inquiry FROM PUBLIC, abate_app, abate_worker, abate_ops, abate_public_intake;
GRANT INSERT ON public_inquiry TO abate_public_intake;
GRANT SELECT, UPDATE ON public_inquiry TO abate_platform_admin;
