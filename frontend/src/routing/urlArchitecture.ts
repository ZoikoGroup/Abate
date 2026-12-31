// frontend/src/routing/urlArchitecture.ts
// Canonical URL Path Architecture implementation per ZAB-WEB-URL-001 v1.0 (December 5, 2026).
// Enforces:
// - Lowercase kebab-case paths, no trailing slash except root
// - Conditional permanent redirect (/platform/overview -> /platform)
// - Canonical URLs stripping tracking parameters (utm_*, gclid, fbclid)
// - Strict noindex on authenticated (/app/*), identity (/auth/*, /invite/*, /login), confirmation, form, and error paths
// - Real 404 for unknown paths, unpublished /pricing, removed /cookie-settings, and excluded /vault/* paths

export const CANONICAL_ORIGIN = "https://zoikoabate.com";

export type AppTabKey =
  | "dashboard"
  | "constitutional"
  | "isolation"
  | "organizations"
  | "tenant_admin"
  | "ingestion"
  | "analytics"
  | "hazards"
  | "retention"
  | "ai"
  | "outcomes"
  | "sector"
  | "operations"
  | "outbox"
  | "audit"
  | "verifier"
  | "help";

export interface PublicPageEntry {
  path: string;
  section: string;
  title: string;
  h1: string;
  description: string;
  indexable: boolean;
  priority: "P0" | "P1" | "P2";
  plane?: "A" | "B" | "BOTH";
  lead: string;
  highlights: string[];
  limitationsNote?: string;
  kind?: "content" | "form" | "confirmation" | "sitemap" | "participate";
  confirmationTarget?: string;
  relatedPaths?: string[];
}

export const PUBLIC_PAGE_CATALOG: PublicPageEntry[] = [
  // 01 Platform
  {
    path: "/platform",
    section: "01 Platform",
    title: "Zoiko Abate Platform — Psychosocial-Risk & Work-Design Infrastructure",
    h1: "Platform Overview",
    description: "Organizational psychosocial-risk assurance and work-design infrastructure built around DETECT -> ATTRIBUTE -> CONTROL -> VERIFY.",
    indexable: true,
    priority: "P0",
    plane: "BOTH",
    lead: "Zoiko Abate changes the work, not the worker. The platform provides deterministic cohort measurement, version-bound control verification, and strict separation between Risk Assurance (Plane A) and Work-Design Outcomes (Plane B).",
    highlights: [
      "Four-stage assurance cycle: DETECT -> ATTRIBUTE -> CONTROL -> VERIFY.",
      "Allowlisted work-system metadata ingestion with zero screenshots, keystrokes, or communication sentiment mining.",
      "Privacy Release gate enforcing cohort floors (n >= 10), window minimums, overlap/residual accounting, and channel parity.",
      "AI Work-Design Risk delivered as a governed module within Abate, never a separate product."
    ],
    relatedPaths: ["/platform/capabilities", "/platform/assurance-framework", "/risk-assurance", "/work-design-outcomes"]
  },
  {
    path: "/platform/capabilities",
    section: "01 Platform",
    title: "Platform Capabilities — Zoiko Abate",
    h1: "Product Capabilities",
    description: "Core capabilities across tenant isolation, allowlisted ingestion, privacy-safe cohort analytics, risk-control governance, and bounded AI proposals.",
    indexable: true,
    priority: "P0",
    lead: "Every capability in Abate is backed by database-enforced tenant isolation, append-only audit trails, and independent cryptographic evidence verification.",
    highlights: [
      "PostgreSQL Forced Row-Level Security with transaction-local tenant context under non-owner runtime roles.",
      "Idempotent command pipeline combining business mutation, append-only audit, and transactional outbox.",
      "Version-bound approvals (If-Match + material hash) so material edits invalidate prior sign-offs automatically.",
      "Proposal-only AI gateway with schema, citation, numeric fidelity, control catalog, and prohibited-inference validators."
    ],
    relatedPaths: ["/platform/assurance-framework", "/platform/integrations", "/security"]
  },
  {
    path: "/platform/why-abate",
    section: "01 Platform",
    title: "Why Zoiko Abate — Change the Work, Not the Worker",
    h1: "Why Abate",
    description: "Why regulated knowledge-work organizations adopt work-design risk infrastructure instead of individual monitoring or generic wellness checklists.",
    indexable: true,
    priority: "P1",
    lead: "Reducing psychosocial risk requires fixing workload structures, decision rights, and scheduling bottlenecks — never ranking individuals or deploying employee surveillance.",
    highlights: [
      "Zero individual scoring, zero clinical or therapeutic chat, and zero employee surveillance.",
      "Defensible, independently verifiable evidence bundles for boards, reviewers, and governance teams.",
      "Two-plane architecture ensures productivity gains can never auto-close an overdue safety control."
    ],
    relatedPaths: ["/platform", "/how-it-works", "/trust"]
  },
  {
    path: "/platform/assurance-framework",
    section: "01 Platform",
    title: "Assurance Framework — DETECT -> ATTRIBUTE -> CONTROL -> VERIFY | Zoiko Abate",
    h1: "Assurance Framework",
    description: "How Abate structures psychosocial risk governance through DETECT, ATTRIBUTE, CONTROL, and VERIFY with named human accountability.",
    indexable: true,
    priority: "P0",
    plane: "A",
    lead: "Completing an administrative task or improving output never proves a hazard is controlled. Abate enforces an auditable chain from released cohort evidence to named human review.",
    highlights: [
      "DETECT: Deterministic cohort indicators released only after passing disclosure controls.",
      "ATTRIBUTE: Organizational cause hypotheses separated strictly from verified evidence until reviewed.",
      "CONTROL: Version-bound approvals and attributable implementation receipts.",
      "VERIFY: Pre-pinned baseline/post windows, transfer-of-risk checks on adjacent cohorts, and named reviewer conclusions."
    ],
    relatedPaths: ["/risk-assurance", "/how-it-works", "/risk-assurance/verification-and-evidence"]
  },
  {
    path: "/platform/integrations",
    section: "01 Platform",
    title: "Integrations & Approved Sources — Zoiko Abate",
    h1: "Integrations & Approved Sources",
    description: "Allowlisted work-system metadata connectors with strict schema rejection before persistence.",
    indexable: true,
    priority: "P1",
    lead: "Abate ingests strictly allowlisted work-system metadata via versioned source contracts. Unknown or prohibited fields are rejected prior to persistence and excluded from logs and telemetry.",
    highlights: [
      "Approved time-interval and calendar-cadence structural metadata only.",
      "No email bodies, chat messages, document contents, screenshots, URLs, or keystroke logs.",
      "Tenant-scoped HMAC pseudonyms separated from the lifecycle identity map.",
      "Explicit freshness and coverage states so a connector outage surfaces as STALE, never zero work."
    ],
    relatedPaths: ["/trust/cohort-based-reporting", "/security/evidence-governance", "/request-demo"]
  },

  // 02 Risk Assurance (Plane A)
  {
    path: "/risk-assurance",
    section: "02 Risk Assurance",
    title: "Risk Assurance (Plane A) — Zoiko Abate",
    h1: "Risk Assurance",
    description: "Plane A psychosocial hazard detection, organizational cause attribution, version-bound control governance, and human verification.",
    indexable: true,
    priority: "P0",
    plane: "A",
    lead: "Risk Assurance is Plane A of Zoiko Abate. It tracks organizational hazards, approved controls, verification outcomes, and formal dispositions with strict authority separation.",
    highlights: [
      "Three independent state models: intervention delivery lifecycle, verification outcome, and hazard disposition.",
      "Originating evidence always points to a Privacy Release artifact — never raw individual records.",
      "Plane B performance metrics can never mutate, downgrade, or close Plane A obligations."
    ],
    relatedPaths: ["/risk-assurance/psychosocial-hazards", "/risk-assurance/controls-and-ownership", "/risk-assurance/verification-and-evidence"]
  },
  {
    path: "/risk-assurance/psychosocial-hazards",
    section: "02 Risk Assurance",
    title: "Psychosocial Hazards — Zoiko Abate",
    h1: "Psychosocial Hazards",
    description: "Identifying structural workplace psychosocial hazards at cohort level without individual profiling.",
    indexable: true,
    priority: "P0",
    plane: "A",
    lead: "Psychosocial hazards arise from how work is organized, scheduled, and resourced — such as sustained boundary intrusion, unmanageable demand surges, and unclear role authority.",
    highlights: [
      "Measured exclusively at cohort scale (minimum 10 distinct eligible contributors).",
      "Observed evidence is visually and structurally separated from proposed organizational causes.",
      "No clinical diagnosis, medical inference, or individual vulnerability profiling."
    ],
    relatedPaths: ["/risk-assurance/risk-assessment", "/risk-assurance/controls-and-ownership"]
  },
  {
    path: "/risk-assurance/risk-assessment",
    section: "02 Risk Assurance",
    title: "Risk Assessment & Register — Zoiko Abate",
    h1: "Risk Assessment & Register",
    description: "Maintain a governed organizational hazard register tied to deterministic cohort releases and effective-dated policy packs.",
    indexable: true,
    priority: "P1",
    plane: "A",
    lead: "Every hazard record binds its originating release version, accountable owner, accepted organizational causes, and complete disposition history.",
    highlights: [
      "Jurisdiction and sector policy packs resolved deterministically at decision time.",
      "Decision envelopes preserve historical rule versions for future audit reconstruction.",
      "Role-scoped access ensures only authorized owners and reviewers can alter register entries."
    ],
    relatedPaths: ["/risk-assurance", "/risk-assurance/governance-reporting", "/jurisdictions"]
  },
  {
    path: "/risk-assurance/controls-and-ownership",
    section: "02 Risk Assurance",
    title: "Controls & Ownership — Zoiko Abate",
    h1: "Controls & Ownership",
    description: "Version-bound control approvals, separation of duties, and attributable implementation receipts.",
    indexable: true,
    priority: "P0",
    plane: "A",
    lead: "Each control carries an explicit scope, objective, accountable owner, due date, and pinned verification plan hashed for version-bound approval.",
    highlights: [
      "Material edits increment the control version and invalidate prior approvals automatically.",
      "Approver authority is rechecked at dispatch and implementation start.",
      "Optimistic concurrency (If-Match) eliminates silent last-write-wins overwrites."
    ],
    relatedPaths: ["/risk-assurance/verification-and-evidence", "/how-it-works/control-and-verify"]
  },
  {
    path: "/risk-assurance/verification-and-evidence",
    section: "02 Risk Assurance",
    title: "Verification & Evidence — Zoiko Abate",
    h1: "Verification & Evidence",
    description: "Pre-pinned verification plans, adjacent-cohort transfer-of-risk checks, and independently verifiable evidence bundles.",
    indexable: true,
    priority: "P0",
    plane: "A",
    lead: "Verification plans are pinned before post-period results exist, preventing cherry-picked time windows. Evidence bundles are SHA-256 and Merkle-root hashed for independent offline verification.",
    highlights: [
      "Adjacent cohort checks flag transfer-of-risk when improvement in one group worsens a neighboring team.",
      "Series breaks and missing releases surface explicitly as INCONCLUSIVE rather than success badges.",
      "Standalone CLI verifier validates package bytes without requiring application database access."
    ],
    limitationsNote: "Cryptographic hashes prove artifact integrity (bytes unchanged since export); they do not by themselves prove legal or causal truth.",
    relatedPaths: ["/security/evidence-governance", "/research/verification-method"]
  },
  {
    path: "/risk-assurance/governance-reporting",
    section: "02 Risk Assurance",
    title: "Governance Reporting — Zoiko Abate",
    h1: "Governance Reporting",
    description: "Board and executive risk-assurance reporting built from released cohort artifacts and verifiable control chains.",
    indexable: true,
    priority: "P1",
    plane: "A",
    lead: "Governance reports present Plane A assurance posture alongside clearly separated Plane B outcomes, never merging them into a single universal score.",
    highlights: [
      "Direct traceability from board summaries back to release IDs, approval versions, and reviewer conclusions.",
      "Explicit quality states (VALID, PARTIAL, STALE, INSUFFICIENT_DATA, NOT_APPLICABLE) prevent silent gaps.",
      "Exported artifacts honor the exact same privacy release boundary as the live dashboard."
    ],
    relatedPaths: ["/risk-assurance", "/work-design-outcomes", "/solutions/roles/executives-and-boards"]
  },

  // 03 Work-Design Outcomes (Plane B)
  {
    path: "/work-design-outcomes",
    section: "03 Work-Design Outcomes",
    title: "Work-Design Outcomes (Plane B) — Zoiko Abate",
    h1: "Work-Design Outcomes",
    description: "Plane B cohort outcome families measuring workload sustainability, role clarity, coordination fragmentation, and human-AI work quality.",
    indexable: true,
    priority: "P0",
    plane: "B",
    lead: "Work-Design Outcomes form Plane B of Zoiko Abate — answering whether organizational conditions improved after a work-design intervention, strictly separated from Plane A compliance obligations.",
    highlights: [
      "Four governed outcome families: Workload Sustainability, Role Clarity, Fragmentation & Coordination, and Human-AI Work Quality.",
      "Every evaluation lists explicit Permitted Claims and confidence limits.",
      "Database roles, write-plane triggers, and static boundary rules make it impossible for Plane B to close Plane A hazards."
    ],
    limitationsNote: "Work-design outcome improvements do not establish that a psychosocial hazard has been controlled.",
    relatedPaths: ["/work-design-outcomes/workload-sustainability", "/work-design-outcomes/role-clarity-and-autonomy", "/work-design-outcomes/evidence-limitations"]
  },
  {
    path: "/work-design-outcomes/workload-sustainability",
    section: "03 Work-Design Outcomes",
    title: "Workload Sustainability — Zoiko Abate",
    h1: "Workload Sustainability",
    description: "Cohort-level evaluation of whether work demand remains within sustainable operating windows over time.",
    indexable: true,
    priority: "P1",
    plane: "B",
    lead: "Evaluates whether cohort working-time patterns and demand windows stabilize after workload redesign controls are implemented.",
    highlights: [
      "Derived solely from approved time intervals and work-item scheduling metadata.",
      "Measures cohort conditions, never an individual capacity score.",
      "Passes through the identical Privacy Release disclosure gate before any employer view."
    ],
    relatedPaths: ["/work-design-outcomes", "/work-design-outcomes/baseline-and-comparison"]
  },
  {
    path: "/work-design-outcomes/role-clarity-and-autonomy",
    section: "03 Work-Design Outcomes",
    title: "Role Clarity & Autonomy — Zoiko Abate",
    h1: "Role Clarity & Autonomy",
    description: "Consented, cohort-aggregated assessment of decision rights and role expectations without communication sentiment mining.",
    indexable: true,
    priority: "P1",
    plane: "B",
    lead: "Tracks whether teams have clear decision rights, escalation boundaries, and sustainable task autonomy — using consented structured consultation rather than message surveillance.",
    highlights: [
      "Structured work-condition consultation inputs only; communication sentiment mining is strictly prohibited.",
      "Released exclusively at cohort scale with minimum contributor floors enforced.",
      "Paired with clear interpretation limits in every view."
    ],
    relatedPaths: ["/work-design-outcomes", "/work-design-outcomes/evidence-limitations"]
  },
  {
    path: "/work-design-outcomes/evidence-limitations",
    section: "03 Work-Design Outcomes",
    title: "Evidence Limitations — Zoiko Abate",
    h1: "Evidence Limitations",
    description: "Transparent boundaries on what cohort work-design metrics can and cannot claim.",
    indexable: true,
    priority: "P0",
    plane: "B",
    lead: "Honest evidence governance requires stating clearly what data cannot prove. Abate surfaces confounders, series breaks, and permitted-claim limits alongside every outcome.",
    highlights: [
      "No universal or combined Abate score exists.",
      "Synthetic demonstrations validate platform mechanics, never real-world causal effectiveness.",
      "Permitted claims state observed cohort association — never guaranteed legal proof or automatic hazard closure."
    ],
    relatedPaths: ["/work-design-outcomes", "/research/verification-method", "/trust/cohort-based-reporting"]
  },
  {
    path: "/work-design-outcomes/baseline-and-comparison",
    section: "03 Work-Design Outcomes",
    title: "Baseline & Comparison — Zoiko Abate",
    h1: "Baseline & Comparison",
    description: "Structured pre/post cohort comparisons with explicit confounder documentation and series-break detection.",
    indexable: true,
    priority: "P1",
    plane: "B",
    lead: "Valid comparisons require pinned baseline windows, matching metric definition versions, and explicit checks for organizational reorganizations or data-source changes.",
    highlights: [
      "Comparison bases, confounders, and series-break flags travel with every evaluation.",
      "Missing or delayed source periods display as PARTIAL or INSUFFICIENT_DATA, never false improvement.",
      "Cross-plane API guards refuse Plane-A releases on Plane-B outcome endpoints and vice versa."
    ],
    relatedPaths: ["/work-design-outcomes", "/ai-work-design/change-assessment"]
  },

  // 04 AI Work-Design Risk
  {
    path: "/ai-work-design/overview",
    section: "04 AI Work-Design Risk",
    title: "AI Work-Design Risk Overview — Zoiko Abate",
    h1: "AI & Human Work Overview",
    description: "Governed assessment of how introducing copilots, agents, and automation reshapes human workload, decision rights, and oversight.",
    indexable: true,
    priority: "P0",
    plane: "BOTH",
    lead: "AI Work-Design Risk is a dedicated module within Zoiko Abate that assesses how AI rollouts alter human work systems — from baseline capture through assurance controls and separate outcome review.",
    highlights: [
      "Seven governed lifecycle stages: REGISTER CHANGE -> BASELINE -> DETECT -> ATTRIBUTE -> CONTROL -> VERIFY -> PERFORMANCE REVIEW.",
      "Every stage requires linked released evidence — never a generic tick-box checklist.",
      "An AI-change assessment cannot close while linked Plane A hazards or controls remain open."
    ],
    relatedPaths: ["/ai-work-design/change-assessment", "/ai-work-design/human-oversight", "/ai-work-design/faqs"]
  },
  {
    path: "/ai-work-design/faqs",
    section: "04 AI Work-Design Risk",
    title: "AI Work-Design Risk FAQs — Zoiko Abate",
    h1: "AI Work-Design Risk FAQs",
    description: "Answers on how Abate evaluates AI rollouts, bounds its own AI assistance, and prevents individual scoring.",
    indexable: true,
    priority: "P1",
    lead: "Common questions from risk, technology, and operations leaders evaluating AI rollout impacts on human teams.",
    highlights: [
      "Does Abate read employee prompts or AI chat transcripts? No — only structural exception/rework counts as work-system metadata.",
      "Can Abate's own AI assistant approve or close a hazard? No — AI outputs are strictly draft proposals requiring human workflow acceptance.",
      "Does the platform still work if AI is disabled? Yes — independent kill switches allow disabling AI while completing the entire manual cycle."
    ],
    relatedPaths: ["/ai-work-design/overview", "/trust/responsible-ai", "/faqs"]
  },
  {
    path: "/ai-work-design/change-assessment",
    section: "04 AI Work-Design Risk",
    title: "AI Change Assessment & Controls — Zoiko Abate",
    h1: "AI Change Assessment & Controls",
    description: "Versioned AI change profiles documenting affected roles, automation mode, decision rights, human override, and training support.",
    indexable: true,
    priority: "P1",
    plane: "BOTH",
    lead: "Before an AI tool changes team throughput assumptions or review pressure, Abate captures a versioned AI Change Profile and pins cohort baselines.",
    highlights: [
      "Documents affected roles, tasks, automation mode, decision rights, override paths, and monitoring changes.",
      "Links directly to Plane A hazards, organizational causes, controls, and reviewer verification records.",
      "Maintains Plane B performance reviews side-by-side without ever altering Plane A risk status."
    ],
    relatedPaths: ["/ai-work-design/overview", "/ai-work-design/human-oversight"]
  },
  {
    path: "/ai-work-design/human-oversight",
    section: "04 AI Work-Design Risk",
    title: "Human Oversight & Decision Rights — Zoiko Abate",
    h1: "Human Oversight & Decision Rights",
    description: "Preserving clear human review authority, bounded AI proposals, and instant kill switches.",
    indexable: true,
    priority: "P1",
    lead: "Abate enforces human decision authority at both the organizational layer and within its own bounded AI gateway.",
    highlights: [
      "Proposal-only AI outputs with strict schema, citation, numeric fidelity, control eligibility, region, and safety validators.",
      "Five independent kill-switch scopes: use case, model, provider, external tool, and global AI.",
      "No autonomous external action execution; any optional action requires signed parameter-bound grants."
    ],
    relatedPaths: ["/trust/responsible-ai", "/ai-work-design/overview"]
  },

  // 05 Solutions
  {
    path: "/solutions",
    section: "05 Solutions",
    title: "Solutions — Zoiko Abate",
    h1: "Solutions Overview",
    description: "Sector-neutral psychosocial-risk and work-design infrastructure, launching first with legal teams and expanding across professional services.",
    indexable: true,
    priority: "P0",
    lead: "Zoiko Abate is built on a sector-neutral core that adapts via governed sector packs — launching commercially with legal organizations while supporting regulated knowledge-work teams broadly.",
    highlights: [
      "Launch focus: Law firms and in-house legal teams with dedicated legal work-design vocabulary.",
      "Expansion positioning: Regulated professional services and knowledge-work organizations.",
      "Role-tailored workflows for Risk & Compliance, HR & People Leaders, Operations, Health & Safety, and Boards."
    ],
    relatedPaths: ["/solutions/law-firms", "/solutions/in-house-legal", "/solutions/legal-work-design", "/solutions/professional-services"]
  },
  {
    path: "/solutions/law-firms",
    section: "05 Solutions",
    title: "Solutions for Law Firms — Zoiko Abate",
    h1: "Law Firms",
    description: "Work-design and psychosocial-risk governance tailored for law firms without touching client work product or individual billing metrics.",
    indexable: true,
    priority: "P0",
    lead: "Law firms face acute deadline surges, after-hours boundary intrusion, and supervisory load — yet must protect strict client confidentiality and avoid invasive monitoring.",
    highlights: [
      "Never ingests client confidential notes, legal work product, or communication contents.",
      "Maps deadline surges and closing windows onto cohort-level risk controls.",
      "Produces verifiable governance evidence packages while keeping individual performance strictly out of scope."
    ],
    relatedPaths: ["/solutions/in-house-legal", "/solutions/legal-work-design", "/request-demo"]
  },
  {
    path: "/solutions/in-house-legal",
    section: "05 Solutions",
    title: "Solutions for In-House Legal Teams — Zoiko Abate",
    h1: "In-House Legal Teams",
    description: "Cohort-level workload sustainability, AI rollout governance, and risk assurance for corporate legal departments.",
    indexable: true,
    priority: "P0",
    lead: "In-house legal departments manage rising business demand and rapid AI adoption with lean teams. Abate surfaces structural bottlenecks without individual surveillance.",
    highlights: [
      "Tracks demand spikes, coordination fragmentation, and after-hours boundary intrusion across cohorts.",
      "Assesses AI contract and research tool rollouts through the AI Work-Design Risk workflow.",
      "Maintains strict tenant isolation and role-based governance sign-off."
    ],
    relatedPaths: ["/solutions/law-firms", "/ai-work-design/overview", "/request-demo"]
  },
  {
    path: "/solutions/legal-work-design",
    section: "05 Solutions",
    title: "Legal Work Design — Zoiko Abate",
    h1: "Legal Work Design",
    description: "Redesigning scheduling, delegation, escalation, and surge coverage in legal organizations using verified cohort evidence.",
    indexable: true,
    priority: "P0",
    lead: "Legal work design focuses on the operating system of the team — intake triage, surge rotation, review handoffs, and protected rest windows — rather than individual resilience coaching.",
    highlights: [
      "Separates structural work-pattern causes from individual blame.",
      "Verifies whether scheduling or staffing controls actually reduced boundary intrusion without shifting risk to neighboring groups.",
      "Sector packs can only add forbidden fields; they can never weaken privacy floors or expand AI authority."
    ],
    relatedPaths: ["/solutions/law-firms", "/platform/assurance-framework", "/how-it-works"]
  },
  {
    path: "/solutions/professional-services",
    section: "05 Solutions",
    title: "Professional Services (Expansion Positioning) — Zoiko Abate",
    h1: "Professional Services",
    description: "Sector-neutral work-design infrastructure engineered for regulated professional services beyond the initial legal launch pack.",
    indexable: true,
    priority: "P1",
    lead: "Abate's core data model — work items, organizational units, demand windows, and accountable reviewers — is sector-neutral by construction, supporting regulated professional services organizations as additional sector packs complete review.",
    highlights: [
      "Neutral Generic Core available out of the box for any knowledge-work organization.",
      "Preview sector configurations remain strictly locked until legal, policy, and governance review completes.",
      "Consistent constitutional privacy floor (n >= 10) across every sector."
    ],
    limitationsNote: "Legal is the initial launched commercial sector pack; additional vertical packs require formal governance sign-off before activation.",
    relatedPaths: ["/solutions", "/jurisdictions", "/request-demo"]
  },
  {
    path: "/solutions/roles/hr-and-people-leaders",
    section: "05 Solutions",
    title: "For HR & People Leaders — Zoiko Abate",
    h1: "HR & People Leaders",
    description: "Actionable cohort work-design insights that protect employee trust and uphold strict privacy boundaries.",
    indexable: true,
    priority: "P1",
    lead: "Build workforce trust by addressing systemic workload and role-clarity issues without deploying surveillance tools or individual scoring.",
    highlights: [
      "Cohort-only releases with technical suppression when groups are too small or overlap too closely.",
      "Tracks workload sustainability and role clarity alongside verified risk controls.",
      "Supports structured workforce consultation with zero communication sentiment mining."
    ],
    relatedPaths: ["/solutions", "/trust/cohort-based-reporting", "/work-design-outcomes"]
  },
  {
    path: "/solutions/roles/risk-and-compliance",
    section: "05 Solutions",
    title: "For Risk & Compliance Leaders — Zoiko Abate",
    h1: "Risk & Compliance Leaders",
    description: "Effective-dated jurisdiction packs, version-bound approvals, legal holds, and cryptographically verifiable evidence bundles.",
    indexable: true,
    priority: "P1",
    lead: "Operate psychosocial-risk governance with the same rigor applied to financial and operational risk — complete with immutable audit trails and independent verification.",
    highlights: [
      "Deterministic policy resolution recording exact pack versions in every decision envelope.",
      "Scoped legal holds, retention classes, and verifiable erasure tombstones that survive backup restores.",
      "Offline evidence verification without exposing raw workforce data."
    ],
    relatedPaths: ["/risk-assurance", "/security/evidence-governance", "/jurisdictions"]
  },
  {
    path: "/solutions/roles/executives-and-boards",
    section: "05 Solutions",
    title: "For Executives & Boards — Zoiko Abate",
    h1: "Executives & Boards",
    description: "Defensible oversight of workplace psychosocial risk and AI transformation without misleading composite scores.",
    indexable: true,
    priority: "P1",
    lead: "Receive transparent, evidence-backed governance reporting that distinguishes verified hazard control from operational performance trends.",
    highlights: [
      "Clear Plane A vs. Plane B reporting prevents throughput gains from masking unresolved hazards.",
      "Named reviewer accountability and versioned control history.",
      "Truthful coverage and evidence-limitation disclosures on every report."
    ],
    relatedPaths: ["/risk-assurance/governance-reporting", "/platform/assurance-framework"]
  },
  {
    path: "/solutions/roles/operations-leaders",
    section: "05 Solutions",
    title: "For Operations Leaders — Zoiko Abate",
    h1: "Operations Leaders",
    description: "Monitor connector freshness, workload fragmentation, and AI workflow rollouts with clear operational telemetry.",
    indexable: true,
    priority: "P1",
    lead: "Identify handoff bottlenecks, surge congestion, and AI rework friction across organizational units while keeping connectors reliable and privacy-safe.",
    highlights: [
      "Real-time connector freshness and coverage indicators (FRESH, DELAYED, STALE, NEVER_SYNCED).",
      "Fragmentation and human-AI work quality outcome families.",
      "Zero-impersonation operational diagnostics and SLO telemetry."
    ],
    relatedPaths: ["/platform/integrations", "/ai-work-design/overview"]
  },
  {
    path: "/solutions/roles/health-and-safety",
    section: "05 Solutions",
    title: "For Health & Safety Leaders — Zoiko Abate",
    h1: "Health & Safety Leaders",
    description: "Systematic psychosocial hazard identification, control verification, and transfer-of-risk detection.",
    indexable: true,
    priority: "P1",
    lead: "Apply disciplined hazard-control engineering to psychosocial risks — verifying whether controls genuinely improved workplace conditions rather than merely logging task completion.",
    highlights: [
      "Explicit separation of implementation completion from verified control effectiveness.",
      "Adjacent cohort transfer-of-risk checks protect neighboring teams from displaced workload.",
      "Note: Abate is organizational risk infrastructure, not an emergency incident or clinical care service."
    ],
    relatedPaths: ["/risk-assurance/psychosocial-hazards", "/risk-assurance/verification-and-evidence"]
  },

  // 06 How It Works
  {
    path: "/how-it-works",
    section: "06 How It Works",
    title: "How Zoiko Abate Works — End-to-End Architecture",
    h1: "Our Method",
    description: "Step-by-step walkthrough of how Zoiko Abate ingests allowlisted metadata, releases safe cohort metrics, and verifies work-design controls.",
    indexable: true,
    priority: "P0",
    lead: "Zoiko Abate operates a deterministic four-stage loop — DETECT -> ATTRIBUTE -> CONTROL -> VERIFY — wrapped in hard database isolation and cryptographic evidence logging.",
    highlights: [
      "1. Allowlisted Ingestion: Only approved work-system metadata enters the immutable revision ledger.",
      "2. Privacy Release Compiler: Serialized disclosure accounting enforces cohort floors, window minimums, and overlap/residual limits.",
      "3. Risk-Control Assurance: Risk owners attribute organizational causes, approve version-bound controls, and pin verification plans.",
      "4. Independent Verification: Reviewers conclude outcomes and export Merkle-verified evidence bundles."
    ],
    relatedPaths: ["/how-it-works/detect-and-attribute", "/how-it-works/control-and-verify", "/how-it-works/evidence-journey", "/how-it-works/implementation"]
  },
  {
    path: "/how-it-works/detect-and-attribute",
    section: "06 How It Works",
    title: "Detect & Attribute — How Zoiko Abate Works",
    h1: "Detect & Attribute",
    description: "How Abate computes deterministic cohort indicators and separates observed evidence from organizational cause hypotheses.",
    indexable: true,
    priority: "P0",
    lead: "Detection relies on pure, versioned interval arithmetic over unioned work intervals — never double-counting overlaps and never treating missing feeds as reduced risk.",
    highlights: [
      "Reproducible snapshots pinned to metric version, source cutoff, membership version, and code digest.",
      "Protected measurement tables are physically unreachable from web and AI database credentials.",
      "Organizational causes begin as PROPOSED hypotheses and require explicit human review."
    ],
    relatedPaths: ["/how-it-works/control-and-verify", "/trust/cohort-based-reporting"]
  },
  {
    path: "/how-it-works/control-and-verify",
    section: "06 How It Works",
    title: "Control & Verify — How Zoiko Abate Works",
    h1: "Control & Verify",
    description: "How Abate enforces version-bound control approvals, pre-pinned verification plans, and human closure authority.",
    indexable: true,
    priority: "P0",
    lead: "Controls are approved for an exact material hash and version. Verification plans are locked before post-period results arrive, and only a named human reviewer can conclude effectiveness.",
    highlights: [
      "Version 4's approval can never authorize version 5 after a material edit.",
      "Adjacent cohort comparison flags transferred risk and blocks automatic effective closure.",
      "Source corrections trigger stale marking and superseding evidence packages without rewriting history."
    ],
    relatedPaths: ["/risk-assurance/controls-and-ownership", "/risk-assurance/verification-and-evidence"]
  },
  {
    path: "/how-it-works/evidence-journey",
    section: "06 How It Works",
    title: "Illustrative Evidence Journey (Synthetic) — Zoiko Abate",
    h1: "Illustrative Evidence Journey (Synthetic)",
    description: "Walkthrough of a synthetic end-to-end verification cycle using fixture ABATE-GOLDEN-01.",
    indexable: true,
    priority: "P1",
    lead: "Using purely synthetic fixture data (ABATE-GOLDEN-01), reviewers can inspect a complete audit chain from baseline ingestion through control approval, verification, and offline Merkle verification.",
    highlights: [
      "Zero real workforce data is ever used in demonstrations or test fixtures.",
      "Includes negative-path proofs: n=9 suppression, cross-tenant denial, stale approval conflict, and byte-tamper detection.",
      "Synthetic demonstrations validate platform mechanics, never real-world intervention effectiveness."
    ],
    relatedPaths: ["/how-it-works", "/request-demo"]
  },
  {
    path: "/how-it-works/implementation",
    section: "06 How It Works",
    title: "Pilot Implementation Process — Zoiko Abate",
    h1: "Pilot Implementation Process",
    description: "Sales-led onboarding, jurisdiction review, SSO/OIDC configuration, and controlled tenant provisioning.",
    indexable: true,
    priority: "P1",
    lead: "Zoiko Abate uses governed, invite-only onboarding rather than open self-service sign-up so every tenant's data region, jurisdiction pack, and identity provider are verified before activation.",
    highlights: [
      "1. Scope & Governance Review: Confirm region, sector pack, jurisdiction coverage, and allowlisted sources.",
      "2. Tenant Provisioning: Platform administration provisions the isolated tenant and issues a single-use MFA bootstrap invitation.",
      "3. SSO & Role Setup: First Tenant Admin binds enterprise OIDC, organizational units, and separation-of-duties roles.",
      "4. Connector Activation & Baseline: Activate allowlisted metadata feeds and establish verified cohort baselines."
    ],
    relatedPaths: ["/request-demo", "/jurisdictions", "/security"]
  },

  // 07 Trust & Privacy
  {
    path: "/trust",
    section: "07 Trust and Privacy",
    title: "Trust & Privacy Overview — Zoiko Abate",
    h1: "Trust & Privacy Overview",
    description: "Constitutional privacy boundaries, data minimization, tenant isolation, and responsible AI commitments in Zoiko Abate.",
    indexable: true,
    priority: "P0",
    lead: "Privacy in Zoiko Abate is enforced by database architecture, strict allowlist validation, and serialized release accounting — never by policy prose alone.",
    highlights: [
      "No individual scoring, no surveillance monitoring, no clinical dependency, and no training on customer workforce data.",
      "Data minimization enforced at ingest with strict Zod schemas rejecting unknown fields before persistence.",
      "Clear architectural separation between employer analytics and any future private individual vault concept."
    ],
    relatedPaths: ["/trust/practice-vault-separation", "/trust/cohort-based-reporting", "/trust/data-rights", "/trust/responsible-ai"]
  },
  {
    path: "/trust/practice-vault-separation",
    section: "07 Trust and Privacy",
    title: "Practice-Vault Separation (Design Boundary) — Zoiko Abate",
    h1: "Practice–Vault Separation (Design Boundary)",
    description: "Architectural boundary separating employer work-design analytics from any future private individual vault; v1 has zero Vault dependency.",
    indexable: true,
    priority: "P0",
    lead: "Zoiko Abate v1 is strictly employer-facing organizational work-design infrastructure with zero dependency on a Private Vault. Practice–Vault separation is documented as a hard architectural boundary.",
    highlights: [
      "The v1 engineering baseline explicitly excludes any Vault product, routes, or clinical pathway.",
      "No same-origin employer access to private individual records exists or will be deployed.",
      "Any future Vault release would require separate identity, separate origin, and an independent threat review."
    ],
    relatedPaths: ["/trust", "/trust/cohort-based-reporting", "/security"]
  },
  {
    path: "/trust/cohort-based-reporting",
    section: "07 Trust and Privacy",
    title: "Cohort-Based Reporting & Privacy Release — Zoiko Abate",
    h1: "Cohort-Based Reporting & Privacy Release",
    description: "Disclosure control with cross-request accounting, contributor floors (n >= 10), overlap/residual protection, and uniform unavailable responses.",
    indexable: true,
    priority: "P0",
    lead: "Employer channels never read raw measurement snapshots. Every dashboard, CSV export, API response, and AI explanation reads the exact same Privacy Release artifact.",
    highlights: [
      "Minimum 10 distinct eligible contributors for Class B/C employer analytics — with zero customer downward override.",
      "Cross-request disclosure ledger blocks differencing attacks across overlapping cohorts, parent/child subsets, and time windows.",
      "Tenant-wide transaction locks serialize concurrent release requests so simultaneous queries cannot race past disclosure accounting.",
      "Suppressed results return one uniform UNAVAILABLE shape without revealing hidden contributor counts."
    ],
    limitationsNote: "Abate implements disclosure control with cross-request accounting; it does not claim formal epsilon-bounded privacy budgets.",
    relatedPaths: ["/trust", "/trust/data-rights", "/research/verification-method"]
  },
  {
    path: "/trust/data-rights",
    section: "07 Trust and Privacy",
    title: "Data Rights Information — Zoiko Abate",
    h1: "Data Rights Information",
    description: "How subject access, rectification, and erasure requests operate with separate identity mapping, legal-hold exceptions, and restore-safe tombstones.",
    indexable: true,
    priority: "P0",
    lead: "Abate keeps subject pseudonyms separated from the privileged identity map so data-subject rights requests can be executed accurately without exposing raw identities to analytics.",
    highlights: [
      "Soft-delete alone is never treated as erasure: approved deletions hard-delete facts, purge derived copies, and write cryptographic tombstones.",
      "Active legal holds are honored explicitly and recorded as held exceptions — retained bytes are never claimed deleted.",
      "Restore reconciliation reapplies external tombstone logs so deleted data cannot resurrect after backup recovery."
    ],
    relatedPaths: ["/trust/data-rights/request", "/trust/data-retention", "/privacy"]
  },
  {
    path: "/trust/responsible-ai",
    section: "07 Trust and Privacy",
    title: "Responsible AI — Zoiko Abate",
    h1: "Responsible AI",
    description: "Bounded, proposal-only AI architecture with released-only retrieval, six output validators, and instant kill switches.",
    indexable: true,
    priority: "P0",
    lead: "In Zoiko Abate, AI assistance follows the deterministic cycle. AI never supplies authoritative arithmetic, never reads protected tables, and never makes decisions about individuals.",
    highlights: [
      "Zero training on identifiable customer workforce data.",
      "Six deterministic output validators: strict schema, retrieved-citation grounding, numeric fidelity, approved control catalog, prohibited-inference screen, and region/provider allowlist.",
      "Five independent kill switches guarantee the complete manual workflow continues even if AI is disabled."
    ],
    relatedPaths: ["/ai-work-design/overview", "/ai-work-design/human-oversight", "/trust"]
  },
  {
    path: "/trust/data-retention",
    section: "07 Trust and Privacy",
    title: "Data Retention & Deletion — Zoiko Abate",
    h1: "Data Retention & Deletion",
    description: "Governed retention classes, scoped legal holds, and verifiable deletion workflows configured per approved customer and jurisdiction rules.",
    indexable: true,
    priority: "P1",
    lead: "Zoiko Abate does not invent universal retention periods. Retention durations are configured via approved retention classes linked to customer contract and jurisdiction coverage.",
    highlights: [
      "Separate retention classes for work facts, intermediates, releases, evidence packages, and logs.",
      "Legal holds scope strictly to identified records with recorded authority, reason, and review date.",
      "Commercial downgrades or feature suspensions never block deletion, rights requests, or evidence export."
    ],
    relatedPaths: ["/trust/data-rights", "/trust/subprocessors", "/jurisdictions"]
  },
  {
    path: "/trust/subprocessors",
    section: "07 Trust and Privacy",
    title: "Data Processing & Subprocessors — Zoiko Abate",
    h1: "Data Processing & Subprocessors",
    description: "Verified infrastructure and processing boundaries with separate cloud region, legal jurisdiction, and commercial entitlement axes.",
    indexable: true,
    priority: "P1",
    lead: "Cloud hosting region, applicable legal jurisdiction, and commercial entitlements are enforced as three independent axes. Subprocessors are activated only after legal and security review.",
    highlights: [
      "Region-eligible provider enforcement blocks wrong-region model or storage execution.",
      "No third-party marketing trackers on authenticated or form surfaces.",
      "Verified subprocessor schedules are disclosed to customers prior to tenant provisioning."
    ],
    relatedPaths: ["/trust/data-retention", "/security", "/privacy"]
  },
  {
    path: "/trust/data-rights/request",
    section: "07 Trust and Privacy",
    title: "Submit a Data Rights Request — Zoiko Abate",
    h1: "Data Rights Request",
    description: "Submit a structured privacy or data-subject rights inquiry to the Zoiko Abate privacy team.",
    indexable: false,
    priority: "P1",
    kind: "form",
    confirmationTarget: "/contact/confirmation",
    lead: "Use this intake form for data-subject rights inquiries. Do not include sensitive employee health records or confidential work product in the message body.",
    highlights: [
      "Handled by authorized privacy operators under logged workflows.",
      "Tenant-level erasure requests for active customers are also supported directly through Tenant Admin governance."
    ],
    relatedPaths: ["/trust/data-rights", "/privacy"]
  },

  // 08 Security & Governance
  {
    path: "/security",
    section: "08 Security and Governance",
    title: "Security & Governance — Zoiko Abate",
    h1: "Security & Governance",
    description: "Defense-in-depth multi-tenant isolation, least-privilege PostgreSQL roles, OIDC/MFA authentication, and zero-impersonation operations.",
    indexable: true,
    priority: "P0",
    lead: "Zoiko Abate assumes application code can have bugs and enforces its critical boundaries in PostgreSQL roles, Forced Row-Level Security, database triggers, and independent verification tools.",
    highlights: [
      "10 distinct non-superuser, NOBYPASSRLS database roles separating migrations, web reads, protected compute, privacy compilation, Plane B outcomes, and platform admin.",
      "Zero-impersonation support model using separate signing keys, short-lived sessions, step-up MFA, and four-eyes approval for sensitive admin actions.",
      "Strict SameSite/Secure/HttpOnly session cookies, CSRF origin/token verification, SSRF guards, and rate limiting."
    ],
    relatedPaths: ["/security/evidence-governance", "/security/disclosure", "/security/review-request"]
  },
  {
    path: "/security/evidence-governance",
    section: "08 Security and Governance",
    title: "Evidence Governance — Zoiko Abate",
    h1: "Evidence Governance",
    description: "Append-only audit trails, content-addressed evidence packages, Merkle roots, and supersession chains.",
    indexable: true,
    priority: "P0",
    lead: "Every material workflow transition records actor identity, tenant, purpose, command result, resource version, and applicable policy/metric/model versions inside the same database transaction.",
    highlights: [
      "Content-addressed artifact storage with canonical JSON SHA-256 hashing and Merkle inclusion proofs.",
      "Corrections supersede prior packages via explicit supersedes/superseded-by links rather than overwriting history.",
      "Short-lived signed download links minted only after server-side re-authorization."
    ],
    relatedPaths: ["/security", "/risk-assurance/verification-and-evidence"]
  },
  {
    path: "/security/disclosure",
    section: "08 Security and Governance",
    title: "Security Disclosure Instructions — Zoiko Abate",
    h1: "Security Disclosure Instructions",
    description: "Responsible vulnerability disclosure channel and security.txt policy for Zoiko Abate.",
    indexable: true,
    priority: "P1",
    lead: "We welcome responsible security reports from researchers and customers. See /.well-known/security.txt for machine-readable contact details.",
    highlights: [
      "Security contact: security@zoikoabate.com.",
      "Include reproducible steps, affected endpoint/path, and request IDs — never include real customer workforce data.",
      "We acknowledge verified reports promptly and coordinate remediation before public disclosure."
    ],
    relatedPaths: ["/security", "/security/review-request"]
  },
  {
    path: "/security/review-request",
    section: "08 Security and Governance",
    title: "Enterprise Security Review Request — Zoiko Abate",
    h1: "Enterprise Security Review Request",
    description: "Request security architecture documentation, threat model summary, and assurance artifacts during enterprise procurement.",
    indexable: false,
    priority: "P1",
    kind: "form",
    confirmationTarget: "/contact/confirmation",
    lead: "Procurement and information-security teams can request the Zoiko Abate architecture dossier, role-isolation evidence, and SBOM summary.",
    highlights: [
      "Covers database role separation, OIDC/MFA hardening, and privacy release testing.",
      "Reviewed by Security & Governance engineering before distribution."
    ],
    relatedPaths: ["/security", "/security/evidence-governance"]
  },

  // 09 Research & Evidence
  {
    path: "/research",
    section: "09 Research and Evidence",
    title: "Research & Evidence Approach — Zoiko Abate",
    h1: "Research & Evidence Overview",
    description: "Methodological rigor behind Abate's deterministic measurement, disclosure control, and work-design verification.",
    indexable: true,
    priority: "P1",
    lead: "Abate grounds psychosocial-risk governance in reproducible measurement, pre-pinned evaluation plans, and transparent disclosure of evidence limits.",
    highlights: [
      "Immutable, versioned metric definitions with golden-fixture arithmetic verification.",
      "Adversarial reconstruction testing across n=9/10 floors, overlap, residuals, temporal slicing, and concurrent requests.",
      "Explicit distinction between synthetic mechanics testing and real-world organizational evidence."
    ],
    relatedPaths: ["/research/verification-method", "/research/faqs"]
  },
  {
    path: "/research/verification-method",
    section: "09 Research and Evidence",
    title: "Verification Method — Zoiko Abate",
    h1: "Verification Method",
    description: "How pre-pinned verification plans, transfer-of-risk checks, and series-break rules prevent false success claims.",
    indexable: true,
    priority: "P1",
    lead: "Before an intervention is evaluated, Abate pins baseline and post windows, metric definition versions, quality floors, adjacent cohorts, and known confounders.",
    highlights: [
      "Prevents post-hoc window selection or metric cherry-picking.",
      "Evaluates adjacent cohorts for displaced workload (transfer-of-risk).",
      "Requires named human reviewer conclusion for every outcome (EFFECTIVE, PARTIALLY_EFFECTIVE, NOT_EFFECTIVE, INCONCLUSIVE)."
    ],
    relatedPaths: ["/risk-assurance/verification-and-evidence", "/work-design-outcomes/evidence-limitations"]
  },
  {
    path: "/research/faqs",
    section: "09 Research and Evidence",
    title: "Risk & Methods FAQs — Zoiko Abate",
    h1: "Risk & Methods FAQs",
    description: "Frequently asked methodological questions about cohort thresholds, overlapping windows, and causal claims.",
    indexable: true,
    priority: "P1",
    lead: "Plain-language answers on why n=10 alone is never sufficient, how missing source days are handled, and why no composite score is published.",
    highlights: [
      "Why isn't n=10 sufficient alone? Overlapping cohorts differing by fewer than 5 people can leak an individual by subtraction — cross-request accounting blocks this.",
      "How are missing data days handled? Missing feeds surface as PARTIAL, STALE, or INSUFFICIENT_DATA — never as 0% intrusion.",
      "Does Abate compute a single workplace risk score? No — a universal composite score is explicitly excluded by design."
    ],
    relatedPaths: ["/research", "/faqs", "/trust/cohort-based-reporting"]
  },

  // 10 Resources & Learning
  {
    path: "/resources",
    section: "10 Resources and Learning",
    title: "Resource Center — Zoiko Abate",
    h1: "Resource Center",
    description: "Guides, insights, glossary definitions, standards references, and FAQs on workplace psychosocial-risk governance.",
    indexable: true,
    priority: "P1",
    lead: "Explore practical governance guides, plain-language glossary definitions, and methodology FAQs for work-design and risk leaders.",
    highlights: [
      "Frequently Asked Questions covering privacy, security, AI boundaries, and onboarding.",
      "Structured guides on DETECT -> ATTRIBUTE -> CONTROL -> VERIFY.",
      "Glossary of Abate architectural terms (Privacy Release, Plane A/B, Decision Envelope, Transfer-of-Risk)."
    ],
    relatedPaths: ["/faqs", "/resources/guides", "/resources/insights", "/resources/glossary", "/resources/standards"]
  },
  {
    path: "/faqs",
    section: "10 Resources and Learning",
    title: "Frequently Asked Questions — Zoiko Abate",
    h1: "Frequently Asked Questions",
    description: "Clear answers on Zoiko Abate's privacy protections, cohort analytics, AI governance, and sales-led onboarding.",
    indexable: true,
    priority: "P0",
    lead: "Direct answers to the most common questions from risk, legal, people, security, and operations teams.",
    highlights: [
      "Is Abate an employee monitoring or productivity-ranking tool? No — individual scoring and surveillance are strictly prohibited and technically blocked.",
      "Is Abate a clinical or emergency reporting platform? No — Abate is organizational work-design infrastructure.",
      "How do organizations sign up? Through a demo and governance scope review, followed by invite-only MFA onboarding."
    ],
    relatedPaths: ["/ai-work-design/faqs", "/research/faqs", "/request-demo"]
  },
  {
    path: "/resources/guides",
    section: "10 Resources and Learning",
    title: "Guides — Zoiko Abate",
    h1: "Guides Hub",
    description: "Operational guides for implementing cohort psychosocial-risk governance and AI work-design reviews.",
    indexable: true,
    priority: "P1",
    lead: "Structured playbooks covering allowlisted data connectors, version-bound control reviews, and evidence verification.",
    highlights: [
      "Designing allowlisted work-system metadata contracts without overcollection.",
      "Running pre-pinned control verification with adjacent-cohort transfer checks.",
      "Evaluating AI tool rollouts across all seven AI Work-Design Risk stages."
    ],
    relatedPaths: ["/resources", "/how-it-works", "/resources/glossary"]
  },
  {
    path: "/resources/insights",
    section: "10 Resources and Learning",
    title: "Insights — Zoiko Abate",
    h1: "Insights Hub",
    description: "Perspectives on psychosocial risk governance, work design, and human-AI collaboration in regulated teams.",
    indexable: true,
    priority: "P1",
    lead: "Analysis on moving from ad-hoc wellbeing initiatives to verifiable organizational work-design controls.",
    highlights: [
      "Why completed tasks are not verified controls.",
      "Separating Risk Assurance (Plane A) from Work-Design Outcomes (Plane B).",
      "Protecting cohort privacy under overlapping and concurrent analytics queries."
    ],
    relatedPaths: ["/resources", "/research"]
  },
  {
    path: "/resources/glossary",
    section: "10 Resources and Learning",
    title: "Glossary — Zoiko Abate",
    h1: "Glossary Hub",
    description: "Definitions of core terms across Zoiko Abate's privacy release, two-plane architecture, and governance workflows.",
    indexable: true,
    priority: "P1",
    lead: "Standardized definitions ensuring engineering, risk, and executive stakeholders use exact, unambiguous terminology.",
    highlights: [
      "Release: A governed, immutable cohort measurement snapshot emitted only after passing floor (n >= 10), window, overlap, and residual checks.",
      "Cohort: An organizational group with enough distinct active contributors to satisfy the tenant privacy floor without enabling single-person identification.",
      "Suppressed: A uniform UNAVAILABLE state returned whenever a slice fails privacy checks — never disclosing underlying counts or partial values.",
      "Plane A (Risk Assurance): The core psychosocial-risk governance plane (hazards, causes, controls, verification, retention, and evidence packages).",
      "Plane B (Work-Design Outcomes): Optional, strictly separated work-design outcome evaluations and AI-change assessments that can never alter Plane A obligations.",
      "Decision Envelope: Immutable record of exact policy packs, metric versions, and model versions active when a decision occurred.",
      "Transfer-of-Risk: Condition where improving a primary cohort metric coincides with worsening workload in an adjacent cohort."
    ],
    relatedPaths: ["/resources", "/resources/standards"]
  },
  {
    path: "/resources/search",
    section: "10 Resources and Learning",
    title: "Resource Search — Zoiko Abate",
    h1: "Search Resources",
    description: "Search Zoiko Abate guides, playbooks, case studies, and governance glossary articles.",
    indexable: false,
    priority: "P1",
    lead: "Filter Zoiko Abate documentation, guides, and governance articles by topic. Search results pages carry noindex per ZAB-WEB-URL-001.",
    highlights: [
      "Covers guides, glossary terms, templates, and governance notes.",
      "Filtered query views are non-indexable to prevent duplicate crawl surfaces."
    ],
    relatedPaths: ["/resources", "/resources/guides", "/resources/glossary"]
  },
  {
    path: "/resources/webinars",
    section: "10 Resources and Learning",
    title: "Webinars & Briefings — Zoiko Abate",
    h1: "Webinars & Briefings",
    description: "Recorded technical briefings on psychosocial-risk governance, privacy release gates, and AI work design.",
    indexable: true,
    priority: "P1",
    lead: "Watch recorded architecture briefings and governance walkthroughs covering cohort privacy thresholds, control verification, and two-plane separation.",
    highlights: [
      "Every briefing uses synthetic demonstration data with zero live workforce exposure.",
      "Includes downloadable governance checklists and board-reporting templates."
    ],
    relatedPaths: ["/resources", "/resources/guides", "/request-demo"]
  },
  {
    path: "/resources/case-studies",
    section: "10 Resources and Learning",
    title: "Case Studies & Practice Scenarios — Zoiko Abate",
    h1: "Case Studies",
    description: "Organizational work-design case studies showing control implementation and cohort-level verification.",
    indexable: true,
    priority: "P2",
    lead: "Examine structured work-design interventions showing how organizations identify systemic workload hazards, implement controls, and verify cohort outcomes.",
    highlights: [
      "Focuses exclusively on organizational work design changes rather than individual worker metrics.",
      "Documents both effective and inconclusive control outcomes transparently."
    ],
    relatedPaths: ["/resources", "/solutions/professional-services", "/risk-assurance"]
  },

  // 11 Global & Jurisdictions
  {
    path: "/jurisdictions",
    section: "11 Global and Jurisdictions",
    title: "Global Applicability & Jurisdictions — Zoiko Abate",
    h1: "Global Applicability & Availability",
    description: "How Zoiko Abate separates cloud region, effective-dated jurisdiction packs, and commercial entitlements.",
    indexable: true,
    priority: "P1",
    lead: "Zoiko Abate supports multi-jurisdiction governance through effective-dated policy packs rather than hardcoded country forks. Jurisdiction guidance is not locale and is not proof of regional activation.",
    highlights: [
      "Three independent axes: cloud region placement, applicable legal jurisdiction pack, and commercial entitlement.",
      "Expired or withdrawn packs automatically restrict new compliance-specific claims while preserving historical audit reconstruction.",
      "Jurisdiction packs are activated only after accountable reviewer approval."
    ],
    relatedPaths: ["/resources/standards", "/trust/data-retention", "/request-demo"]
  },
  {
    path: "/resources/standards",
    section: "11 Global and Jurisdictions",
    title: "Standards Overview — Zoiko Abate",
    h1: "Standards Overview",
    description: "Informational overview of workplace psychosocial-risk and governance standards referenced in Abate's architecture.",
    indexable: true,
    priority: "P1",
    lead: "Abate's work-design risk loop is informed by international psychosocial-risk management principles while avoiding unverified certification claims.",
    highlights: [
      "Structured around hazard identification, organizational cause attribution, control verification, and continual review.",
      "Informational alignment only — Abate does not claim third-party regulatory certification unless independently verified and published."
    ],
    relatedPaths: ["/jurisdictions", "/platform/assurance-framework"]
  },

  // 12 Company & Commercial (Note: /pricing intentionally unpublished per ZAB-WEB-URL-001 p.1)
  {
    path: "/about",
    section: "12 Company and Commercial",
    title: "About Zoiko Abate",
    h1: "About Zoiko Abate",
    description: "Mission, architectural philosophy, and governance principles behind Zoiko Abate.",
    indexable: true,
    priority: "P0",
    lead: "Zoiko Abate builds workplace psychosocial-risk and work-design infrastructure founded on one thesis: Change the work. Not the worker.",
    highlights: [
      "Engineered from day one with hard technical boundaries against individual surveillance and composite risk scoring.",
      "Demo-led enterprise onboarding with explicit scope, privacy, and jurisdiction alignment.",
      "Built for boards, risk leaders, and operations teams that demand verifiable evidence over marketing slogans."
    ],
    relatedPaths: ["/platform", "/contact", "/request-demo"]
  },
  {
    path: "/contact",
    section: "12 Company and Commercial",
    title: "Contact Zoiko Abate",
    h1: "Contact & General Inquiries",
    description: "Get in touch with the Zoiko Abate team for general, governance, or enterprise onboarding inquiries.",
    indexable: true,
    priority: "P0",
    kind: "form",
    confirmationTarget: "/contact/confirmation",
    lead: "Reach our onboarding, governance, or security teams. Please do not submit employee personal data or confidential client information through public forms.",
    highlights: [
      "For a live platform walkthrough and pilot scoping, use Request a Demo.",
      "For security vulnerabilities, use /.well-known/security.txt or /security/disclosure."
    ],
    relatedPaths: ["/request-demo", "/security/disclosure", "/support"]
  },
  {
    path: "/contact/confirmation",
    section: "12 Company and Commercial",
    title: "Inquiry Received — Zoiko Abate",
    h1: "Contact Confirmation",
    description: "Confirmation that your inquiry has been received.",
    indexable: false,
    priority: "P0",
    kind: "confirmation",
    lead: "Thank you. Your inquiry has been recorded for review by the Zoiko Abate team.",
    highlights: [
      "A team member will follow up using the business email address provided.",
      "No employee data or workspace credentials are collected on public confirmation pages."
    ],
    relatedPaths: ["/platform", "/about"]
  },
  {
    path: "/request-demo/confirmation",
    section: "12 Company and Commercial",
    title: "Demo Request Confirmed — Zoiko Abate",
    h1: "Demo Request Confirmation",
    description: "Confirmation that your demo request has been recorded for sales-led onboarding review.",
    indexable: false,
    priority: "P0",
    kind: "confirmation",
    lead: "Your Zoiko Abate demo request has been recorded. Our onboarding team will review your sector pack, primary data region, and jurisdiction scope before scheduling and tenant provisioning.",
    highlights: [
      "Zero employee data was collected during intake.",
      "Workspace access is provisioned via single-use MFA invitation once onboarding scope is confirmed."
    ],
    relatedPaths: ["/how-it-works/implementation", "/platform"]
  },
  {
    path: "/request-pilot",
    section: "12 Company and Commercial",
    title: "Request a Pilot — Zoiko Abate",
    h1: "Request a Governed Pilot",
    description: "Scope a bounded organizational pilot with strict cohort privacy floors and zero individual scoring.",
    indexable: true,
    priority: "P1",
    kind: "form",
    confirmationTarget: "/request-pilot/confirmation",
    lead: "Initiate a scoped enterprise pilot covering approved metadata connectors, cohort-level release gates, and version-bound control assurance.",
    highlights: [
      "Pilots enforce the full privacy floor (>=10 contributors) and zero-surveillance contract from day one.",
      "Submit organizational contact details only — never include individual employee records."
    ],
    relatedPaths: ["/how-it-works/implementation", "/security/review-request", "/request-demo"]
  },
  {
    path: "/request-pilot/confirmation",
    section: "12 Company and Commercial",
    title: "Pilot Request Confirmed — Zoiko Abate",
    h1: "Pilot Request Confirmation",
    description: "Confirmation that your Zoiko Abate pilot scope request has been logged.",
    indexable: false,
    priority: "P1",
    kind: "confirmation",
    lead: "Thank you. Your pilot scoping request has been recorded by the Zoiko Abate onboarding team.",
    highlights: [
      "We will follow up with a connector contract review and security architecture pack.",
      "No production workforce data should be sent prior to executed agreement and tenant provisioning."
    ],
    relatedPaths: ["/how-it-works/implementation", "/security", "/trust"]
  },
  {
    path: "/contact/procurement",
    section: "12 Company and Commercial",
    title: "Procurement & Vendor Review — Zoiko Abate",
    h1: "Procurement & Vendor Intake",
    description: "Dedicated intake for enterprise procurement, compliance review, and security questionnaire coordination.",
    indexable: true,
    priority: "P1",
    kind: "form",
    confirmationTarget: "/contact/confirmation",
    lead: "Coordinate vendor onboarding, subprocessor disclosures, data protection schedules, and independent security reviews with Zoiko Abate.",
    highlights: [
      "Provides access to subprocessor registers, retention schedules, and evidence-governance architecture documentation.",
      "Public intake accepts business contact information only."
    ],
    relatedPaths: ["/security", "/trust/subprocessors", "/trust/data-retention"]
  },
  {
    path: "/partners",
    section: "12 Company and Commercial",
    title: "Advisory & Ecosystem Partners — Zoiko Abate",
    h1: "Partners",
    description: "Advisory, governance, and work-design consulting partners working with Zoiko Abate.",
    indexable: true,
    priority: "P2",
    lead: "Zoiko Abate collaborates with governance advisors, workplace health and safety specialists, and organizational work-design practices.",
    highlights: [
      "Partner engagements uphold the same zero-surveillance and cohort-privacy boundaries.",
      "Advisory teams can verify exported evidence packages offline using the open verifier."
    ],
    relatedPaths: ["/about", "/contact", "/security/evidence-governance"]
  },
  {
    path: "/communications/preferences",
    section: "12 Company and Commercial",
    title: "Communication Preferences — Zoiko Abate",
    h1: "Communication Preferences",
    description: "Manage Zoiko Abate product update and governance newsletter preferences.",
    indexable: false,
    priority: "P1",
    kind: "form",
    confirmationTarget: "/contact/confirmation",
    lead: "Update your preferences for Zoiko Abate governance briefings and product release notices.",
    highlights: [
      "Strictly opt-in business communications.",
      "Transactional security and workspace invitation emails are governed separately by tenant administration."
    ],
    relatedPaths: ["/communications/unsubscribe", "/privacy"]
  },
  {
    path: "/communications/unsubscribe",
    section: "12 Company and Commercial",
    title: "Unsubscribe — Zoiko Abate",
    h1: "Unsubscribe from Communications",
    description: "Confirm removal from Zoiko Abate marketing or briefing communications.",
    indexable: false,
    priority: "P1",
    kind: "form",
    confirmationTarget: "/contact/confirmation",
    lead: "Confirm your request below to unsubscribe from Zoiko Abate non-transactional briefings.",
    highlights: [
      "Confirmation requires explicit form submission (POST) so automated link scanners never accidentally alter preferences."
    ],
    relatedPaths: ["/communications/preferences", "/privacy"]
  },

  // 13 Support, Legal & Accessibility
  {
    path: "/support",
    section: "13 Support, Legal and Accessibility",
    title: "Support Overview — Zoiko Abate",
    h1: "Support Overview",
    description: "Zero-impersonation operational support and help resources for Zoiko Abate customers.",
    indexable: true,
    priority: "P1",
    lead: "Zoiko Abate support operates under a strict zero-impersonation model: support personnel never log in as customer users or view protected measurement tables.",
    highlights: [
      "Self-service help articles covering workspace roles, connectors, and offline evidence verification.",
      "Structured support request intake using safe request IDs only.",
      "Reminder: Zoiko Abate support is software operations assistance, never a crisis or medical service."
    ],
    relatedPaths: ["/support/help", "/support/request", "/security"]
  },
  {
    path: "/support/help",
    section: "13 Support, Legal and Accessibility",
    title: "Help Center — Zoiko Abate",
    h1: "Public Help Center",
    description: "Approved documentation on OIDC sign-in, invite acceptance, connector freshness, and evidence bundle verification.",
    indexable: true,
    priority: "P1",
    lead: "Find step-by-step operational answers for Tenant Admins, Risk Owners, Control Owners, and Reviewers.",
    highlights: [
      "Accepting a single-use MFA workspace invitation at /invite/accept.",
      "Interpreting UNAVAILABLE and STALE cohort states safely.",
      "Running the standalone evidence bundle verifier CLI."
    ],
    relatedPaths: ["/support", "/support/request", "/faqs"]
  },
  {
    path: "/support/request",
    section: "13 Support, Legal and Accessibility",
    title: "Submit a Support Request — Zoiko Abate",
    h1: "Support Request",
    description: "Open a support request with safe diagnostic references only.",
    indexable: false,
    priority: "P1",
    kind: "form",
    confirmationTarget: "/support/request/confirmation",
    lead: "Submit a technical support request. Include X-Request-Id or receipt IDs only — never paste workforce records or tokens.",
    highlights: [
      "Support engineers troubleshoot via safe, non-PII diagnostic traces.",
      "No raw workforce data is requested or accepted in support tickets."
    ],
    relatedPaths: ["/support", "/support/help"]
  },
  {
    path: "/support/request/confirmation",
    section: "13 Support, Legal and Accessibility",
    title: "Support Request Received — Zoiko Abate",
    h1: "Support Confirmation",
    description: "Confirmation that your support request has been logged.",
    indexable: false,
    priority: "P1",
    kind: "confirmation",
    lead: "Your support request has been logged with Zoiko Abate Operations.",
    highlights: [
      "Keep your request reference handy for follow-up.",
      "Support staff will never ask for your password, session cookie, or raw employee data."
    ],
    relatedPaths: ["/support", "/support/help"]
  },
  {
    path: "/privacy",
    section: "13 Support, Legal and Accessibility",
    title: "Privacy Policy & Demo Privacy Notice — Zoiko Abate",
    h1: "Privacy Policy",
    description: "How Zoiko Abate handles website inquiries, demo intake data, and strict organizational data minimization.",
    indexable: true,
    priority: "P0",
    lead: "Zoiko Abate collects only the minimum business contact information required to respond to inquiries and govern enterprise onboarding.",
    highlights: [
      "Public forms strictly prohibit submitting employee personal data or confidential work product.",
      "Workspace authentication uses HttpOnly, SameSite, Secure cookies with no third-party ad tracking.",
      "Full data-rights exercise procedures are documented at /trust/data-rights."
    ],
    relatedPaths: ["/terms", "/cookies", "/trust/data-rights"]
  },
  {
    path: "/terms",
    section: "13 Support, Legal and Accessibility",
    title: "Terms of Use — Zoiko Abate",
    h1: "Terms of Use",
    description: "Website terms of use and commercial scope boundaries for Zoiko Abate.",
    indexable: true,
    priority: "P0",
    lead: "Access to Zoiko Abate public documentation is governed by these Terms of Use. Enterprise workspace access is governed separately by executed customer agreements.",
    highlights: [
      "Public materials are informational and do not constitute legal advice or regulatory certification.",
      "Authorized workspace access is invite-only and bound to tenant role and purpose policies."
    ],
    relatedPaths: ["/privacy", "/cookies", "/accessibility"]
  },
  {
    path: "/cookies",
    section: "13 Support, Legal and Accessibility",
    title: "Cookie Policy — Zoiko Abate",
    h1: "Cookie Policy",
    description: "Disclosure of strictly necessary security cookies and optional functional preferences on Zoiko Abate.",
    indexable: true,
    priority: "P0",
    lead: "Zoiko Abate minimizes cookie usage to strictly necessary security/session cookies and optional local UI preferences. Use the Cookie Settings control in the footer to review or update preferences at any time.",
    highlights: [
      "No third-party behavioral advertising or cross-site tracking cookies.",
      "Session and CSRF cookies carry SameSite, Secure, and HttpOnly protections.",
      "Cookie settings is provided as an accessible modal control rather than a separate indexable page."
    ],
    relatedPaths: ["/privacy", "/terms"]
  },
  {
    path: "/accessibility",
    section: "13 Support, Legal and Accessibility",
    title: "Accessibility Statement — Zoiko Abate",
    h1: "Accessibility Statement",
    description: "Zoiko Abate's commitment to WCAG 2.1 AA accessibility across public pages and employer workspaces.",
    indexable: true,
    priority: "P0",
    lead: "Zoiko Abate is designed and continuously tested against WCAG 2.1 Level AA standards using keyboard-only navigation, screen-reader landmarks, aria-live announcements, and automated Axe checks.",
    highlights: [
      "Status, suppression, and Plane A/B distinctions never rely on color alone — every state carries text labels and semantic roles.",
      "Visible focus outlines (:focus-visible) and form preservation on validation failure across all screens.",
      "Report accessibility barriers via /contact or /support/request."
    ],
    relatedPaths: ["/contact", "/support", "/sitemap"]
  },
  {
    path: "/sitemap",
    section: "13 Support, Legal and Accessibility",
    title: "HTML Sitemap — Zoiko Abate",
    h1: "HTML Sitemap",
    description: "Complete directory of published, indexable Zoiko Abate pages organized by architecture section.",
    indexable: true,
    priority: "P0",
    kind: "sitemap",
    lead: "Browse all approved public pages across Zoiko Abate's digital architecture. Authenticated workspace and identity routes are intentionally excluded from public indexing.",
    highlights: [
      "Machine-readable XML sitemap available at /sitemap.xml.",
      "Pricing remains unpublished pending commercial packaging approval; Vault routes are excluded from v1."
    ],
    relatedPaths: ["/platform", "/risk-assurance", "/work-design-outcomes", "/trust"]
  },

  // 15 Workforce Participation (noindex, approved flow only)
  {
    path: "/participate",
    section: "15 Employer App (restricted)",
    title: "Work-Condition Consultation — Zoiko Abate",
    h1: "Work-Condition Consultation",
    description: "Consented, cohort-aggregated work-condition consultation intake.",
    indexable: false,
    priority: "P1",
    kind: "participate",
    confirmationTarget: "/participate/confirmation",
    lead: "Share structured observations about workload, role clarity, and coordination conditions. Responses are aggregated strictly at cohort level (minimum 10 contributors) and never scored individually.",
    highlights: [
      "Important notice: This feedback flow is for organizational work-design consultation only — it is NOT an emergency, crisis, medical, or incident-reporting service.",
      "Never enter individual names, medical details, or confidential client material."
    ],
    relatedPaths: ["/trust/cohort-based-reporting", "/privacy"]
  },
  {
    path: "/participate/confirmation",
    section: "15 Employer App (restricted)",
    title: "Consultation Response Recorded — Zoiko Abate",
    h1: "Participation Confirmed",
    description: "Confirmation that your cohort work-condition consultation response was recorded.",
    indexable: false,
    priority: "P1",
    kind: "confirmation",
    lead: "Thank you. Your structured work-condition response has been recorded for cohort-level aggregation.",
    highlights: [
      "Individual responses are never displayed to employers.",
      "Cohort indicators are released only when privacy floors and overlap checks pass."
    ],
    relatedPaths: ["/trust/cohort-based-reporting"]
  }
];

const PUBLIC_PAGE_MAP = new Map<string, PublicPageEntry>(
  PUBLIC_PAGE_CATALOG.map((p) => [p.path, p])
);

const DYNAMIC_PUBLIC_PATTERNS: Array<{ re: RegExp; fallbackPath: string; noindexOverride?: boolean }> = [
  { re: /^\/platform\/integrations\/[a-z0-9-]+$/, fallbackPath: "/platform/integrations" },
  { re: /^\/risk-assurance\/psychosocial-hazards\/[a-z0-9-]+$/, fallbackPath: "/risk-assurance/psychosocial-hazards" },
  { re: /^\/resources\/guides\/[a-z0-9-]+$/, fallbackPath: "/resources/guides" },
  { re: /^\/resources\/insights\/[a-z0-9-]+$/, fallbackPath: "/resources/insights" },
  { re: /^\/resources\/glossary\/[a-z0-9-]+$/, fallbackPath: "/resources/glossary" },
  { re: /^\/resources\/standards\/[a-z0-9-]+$/, fallbackPath: "/resources/standards" },
  { re: /^\/resources\/webinars\/[a-z0-9-]+$/, fallbackPath: "/resources/webinars" },
  { re: /^\/resources\/case-studies\/[a-z0-9-]+$/, fallbackPath: "/resources/case-studies" },
  { re: /^\/resources\/downloads\/[a-z0-9-]+\.pdf$/, fallbackPath: "/resources", noindexOverride: true },
  { re: /^\/campaigns\/[a-z0-9-]+$/, fallbackPath: "/platform", noindexOverride: true },
  { re: /^\/campaigns\/[a-z0-9-]+\/confirmation$/, fallbackPath: "/request-demo/confirmation", noindexOverride: true },
  { re: /^\/legal\/archive\/[a-z0-9-]+\/[a-z0-9.-]+$/, fallbackPath: "/terms", noindexOverride: true },
  { re: /^\/support\/help\/[a-z0-9-]+$/, fallbackPath: "/support/help" },
  { re: /^\/jurisdictions\/[a-z0-9-]+(?:\/[a-z0-9-]+)?$/, fallbackPath: "/jurisdictions" }
];

export interface ResolvedRoute {
  kind:
    | "workspace_root"
    | "app_workspace"
    | "admin_workspace"
    | "ops_workspace"
    | "public_page"
    | "login"
    | "admin_login"
    | "accept_invite"
    | "request_demo"
    | "request_access"
    | "select_tenant"
    | "access_denied"
    | "session_expired"
    | "demo_console"
    | "redirect"
    | "not_found";
  canonicalPath: string;
  redirectTo?: string;
  tab?: AppTabKey;
  entityId?: string;
  publicPage?: PublicPageEntry;
  noindex: boolean;
  title: string;
  description: string;
}

const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "gclid",
  "fbclid"
]);

export function normalizePathname(rawPathname: string): { normalized: string; needsRedirect: boolean } {
  if (!rawPathname || rawPathname === "/") {
    return { normalized: "/", needsRedirect: false };
  }
  const lowered = rawPathname.toLowerCase();
  const stripped = lowered.length > 1 ? lowered.replace(/\/+$/, "") : lowered;
  return {
    normalized: stripped || "/",
    needsRedirect: stripped !== rawPathname
  };
}

export function buildCanonicalUrl(canonicalPath: string, search = ""): string {
  const cleanPath = canonicalPath === "/" ? "/" : canonicalPath.replace(/\/+$/, "");
  if (!search) {
    return `${CANONICAL_ORIGIN}${cleanPath}`;
  }
  const params = new URLSearchParams(search);
  const trackingKeysToDelete: string[] = [];
  params.forEach((_value, key) => {
    if (TRACKING_PARAMS.has(key.toLowerCase())) {
      trackingKeysToDelete.push(key);
    }
  });
  for (const key of trackingKeysToDelete) {
    params.delete(key);
  }
  // ZAB-WEB-URL-001 Section 2 pagination rule: ?page=1 canonicalizes to collection root; page>=2 is self-canonical
  if (params.has("page")) {
    const rawPage = (params.get("page") || "").trim();
    const numPage = Number(rawPage);
    if (!Number.isInteger(numPage) || numPage <= 1) {
      params.delete("page");
    }
  }
  const qs = params.toString();
  return `${CANONICAL_ORIGIN}${cleanPath}${qs ? `?${qs}` : ""}`;
}

export function resolveEmployerAppRoute(pathname: string): { tab: AppTabKey; entityId?: string; title: string } | null {
  if (pathname === "/app") return { tab: "dashboard", title: "Dashboard — Zoiko Abate" };
  if (pathname === "/app/organization" || pathname === "/app/organization/cohorts") {
    return { tab: "organizations", title: "Organization & Cohorts — Zoiko Abate" };
  }
  if (pathname === "/app/integrations" || pathname === "/app/integrations/receipts") {
    return { tab: "ingestion", title: "Approved Sources & Receipts — Zoiko Abate" };
  }
  const connMatch = pathname.match(/^\/app\/integrations\/([a-z0-9-]+)$/);
  if (connMatch) {
    return { tab: "ingestion", entityId: connMatch[1], title: "Source Connection Detail — Zoiko Abate" };
  }
  if (pathname === "/app/insights") return { tab: "analytics", title: "Released Cohort Insights — Zoiko Abate" };
  const insightMatch = pathname.match(/^\/app\/insights\/([a-z0-9-]+)$/);
  if (insightMatch) {
    return { tab: "analytics", entityId: insightMatch[1], title: "Released Cohort Insight — Zoiko Abate" };
  }
  if (
    pathname === "/app/risk-assurance" ||
    pathname === "/app/risk-assurance/hazards/new" ||
    pathname === "/app/risk-assurance/controls" ||
    pathname === "/app/risk-assurance/reviews"
  ) {
    return { tab: "hazards", title: "Risk Assurance — Zoiko Abate" };
  }
  const hazardMatch = pathname.match(/^\/app\/risk-assurance\/(?:hazards|controls)\/([a-z0-9-]+)(?:\/(?:attribution|implementation|verification))?$/);
  if (hazardMatch) {
    return { tab: "hazards", entityId: hazardMatch[1], title: "Risk Assurance Record — Zoiko Abate" };
  }
  if (pathname === "/app/evidence") return { tab: "verifier", title: "Evidence Packages — Zoiko Abate" };
  const evMatch = pathname.match(/^\/app\/evidence\/([a-z0-9-]+)(?:\/download)?$/);
  if (evMatch) {
    return { tab: "verifier", entityId: evMatch[1], title: "Evidence Package Detail — Zoiko Abate" };
  }
  if (pathname === "/app/reports" || /^\/app\/reports\/[a-z0-9-]+$/.test(pathname)) {
    return { tab: "dashboard", title: "Governance Reporting — Zoiko Abate" };
  }
  if (pathname === "/app/work-design-outcomes" || /^\/app\/work-design-outcomes\/[a-z0-9-]+$/.test(pathname)) {
    return { tab: "outcomes", title: "Work-Design Outcomes (Plane B) — Zoiko Abate" };
  }
  if (
    pathname === "/app/ai-work-design" ||
    pathname === "/app/ai-work-design/new" ||
    /^\/app\/ai-work-design\/[a-z0-9-]+(?:\/outcomes)?$/.test(pathname)
  ) {
    return { tab: "outcomes", title: "AI Work-Design Change Register — Zoiko Abate" };
  }
  if (pathname === "/app/ai-proposals" || /^\/app\/ai-proposals\/[a-z0-9-]+$/.test(pathname)) {
    return { tab: "ai", title: "Governed AI Proposals — Zoiko Abate" };
  }
  if (
    pathname === "/app/account" ||
    pathname === "/app/account/security" ||
    pathname === "/app/account/notifications" ||
    pathname === "/app/settings" ||
    pathname === "/app/settings/users" ||
    pathname === "/app/settings/roles" ||
    pathname === "/app/onboarding"
  ) {
    return { tab: "tenant_admin", title: "Account & Tenant Settings — Zoiko Abate" };
  }
  if (
    pathname === "/app/settings/jurisdictions" ||
    pathname === "/app/settings/retention" ||
    pathname === "/app/settings/data-rights"
  ) {
    return { tab: "retention", title: "Jurisdictions, Retention & Data Rights — Zoiko Abate" };
  }
  if (pathname === "/app/settings/privacy") {
    return { tab: "analytics", title: "Privacy Release Settings — Zoiko Abate" };
  }
  if (pathname === "/app/settings/audit-log") {
    return { tab: "audit", title: "Scoped Audit Trail — Zoiko Abate" };
  }
  if (pathname === "/app/help" || pathname === "/app/docs" || pathname === "/app/api-reference") {
    return { tab: "help", title: "Help, Glossary & API Docs — Zoiko Abate" };
  }
  if (
    pathname === "/app/billing" ||
    pathname === "/app/billing/checkout" ||
    pathname === "/app/billing/checkout/return" ||
    pathname === "/app/billing/invoices" ||
    /^\/app\/billing\/invoices\/[a-z0-9-]+$/.test(pathname) ||
    pathname === "/app/support" ||
    /^\/app\/support\/[a-z0-9-]+$/.test(pathname)
  ) {
    return { tab: "operations", title: "Entitlements & Operations Support — Zoiko Abate" };
  }
  return null;
}

export function resolveUrlPath(rawPathname: string): ResolvedRoute {
  const { normalized, needsRedirect } = normalizePathname(rawPathname);

  // Explicit ZAB-WEB-URL-001 permanent redirect: /platform/overview -> /platform
  if (normalized === "/platform/overview") {
    return {
      kind: "redirect",
      canonicalPath: "/platform",
      redirectTo: "/platform",
      noindex: true,
      title: "Redirecting to Platform Overview — Zoiko Abate",
      description: "Canonical redirect to /platform."
    };
  }

  // Case or trailing-slash canonicalization redirect
  if (needsRedirect && normalized !== "/") {
    return {
      kind: "redirect",
      canonicalPath: normalized,
      redirectTo: normalized,
      noindex: true,
      title: "Redirecting — Zoiko Abate",
      description: "Canonical URL redirect."
    };
  }

  // Root path preserves workspace/OIDC behavior for seamless app access & E2E parity
  if (normalized === "/") {
    return {
      kind: "workspace_root",
      canonicalPath: "/",
      noindex: false,
      title: "Zoiko Abate — Workplace Psychosocial-Risk & Work-Design Infrastructure",
      description: "Organizational psychosocial-risk assurance and work-design infrastructure. Change the work, not the worker."
    };
  }

  // Explicitly excluded / unpublished routes MUST return real 404 (ZAB-WEB-URL-001 p.1 & p.6)
  if (
    normalized === "/pricing" ||
    normalized === "/cookie-settings" ||
    normalized.startsWith("/vault")
  ) {
    return {
      kind: "not_found",
      canonicalPath: normalized,
      noindex: true,
      title: "Page Not Found — Zoiko Abate",
      description: "The requested page is not published."
    };
  }

  // Interactive demo console (dev/test only)
  if (normalized === "/demo" || normalized.startsWith("/demo/")) {
    return {
      kind: "demo_console",
      canonicalPath: "/demo",
      noindex: true,
      title: "Guided Live Demo Console — Zoiko Abate",
      description: "Synthetic interactive walkthrough of Zoiko Abate."
    };
  }

  // Step 2: Organization Admin & Platform Operations separate login + guarded workspaces
  if (normalized === "/admin/login") {
    return {
      kind: "admin_login",
      canonicalPath: "/admin/login",
      noindex: true,
      title: "Organization Admin Sign In — Zoiko Abate",
      description: "Multi-factor authenticated sign-in for organization administrators."
    };
  }
  if (normalized === "/admin" || normalized.startsWith("/admin/")) {
    let adminTab: AppTabKey = "tenant_admin";
    if (normalized.startsWith("/admin/connections")) adminTab = "ingestion";
    else if (normalized.startsWith("/admin/lifecycle")) adminTab = "retention";
    else if (normalized.startsWith("/admin/policy")) adminTab = "sector";
    else if (normalized.startsWith("/admin/ai")) adminTab = "ai";
    else if (normalized.startsWith("/admin/audit")) adminTab = "audit";
    return {
      kind: "admin_workspace",
      canonicalPath: normalized,
      tab: adminTab,
      noindex: true,
      title: "Organization Administration — Zoiko Abate",
      description: "Tenant administration workspace."
    };
  }
  if (normalized === "/ops" || normalized.startsWith("/ops/")) {
    return {
      kind: "ops_workspace",
      canonicalPath: normalized,
      tab: "operations",
      noindex: true,
      title: "Platform Operations — Zoiko Abate",
      description: "Zoiko Abate platform operations console."
    };
  }

  // Section 14: Identity & Onboarding (all noindex)
  if (
    normalized === "/login" ||
    normalized === "/auth/sso" ||
    normalized === "/auth/verify" ||
    normalized === "/verify-email" ||
    normalized === "/auth/confirm" ||
    normalized === "/forgot-password" ||
    normalized === "/reset-password" ||
    /^\/auth\/callback\/[a-z0-9-]+$/.test(normalized)
  ) {
    return {
      kind: "login",
      canonicalPath: normalized,
      noindex: true,
      title: "Sign In — Zoiko Abate",
      description: "Authenticated sign-in to Zoiko Abate."
    };
  }
  if (normalized === "/invite/accept" || normalized === "/accept-invite") {
    return {
      kind: "accept_invite",
      canonicalPath: "/invite/accept",
      noindex: true,
      title: "Accept Workspace Invitation — Zoiko Abate",
      description: "Single-use MFA invitation acceptance."
    };
  }
  if (normalized === "/app/select-organization" || normalized === "/select-tenant") {
    return {
      kind: "select_tenant",
      canonicalPath: "/app/select-organization",
      noindex: true,
      title: "Select Organization — Zoiko Abate",
      description: "Select an authorized tenant workspace."
    };
  }
  if (normalized === "/access-denied") {
    return {
      kind: "access_denied",
      canonicalPath: "/access-denied",
      noindex: true,
      title: "Workspace Access Unavailable — Zoiko Abate",
      description: "Access denied."
    };
  }
  if (normalized === "/session-expired" || normalized === "/auth/session-expired") {
    return {
      kind: "session_expired",
      canonicalPath: normalized,
      noindex: true,
      title: "Session Expired — Zoiko Abate",
      description: "Your authenticated session has expired."
    };
  }
  if (normalized === "/request-demo") {
    return {
      kind: "request_demo",
      canonicalPath: "/request-demo",
      noindex: false,
      title: "Request a Demo — Zoiko Abate",
      description: "Request a guided demo and governance scope review for Zoiko Abate."
    };
  }
  if (normalized === "/request-access") {
    return {
      kind: "request_access",
      canonicalPath: "/request-access",
      noindex: false,
      title: "Request Access — Zoiko Abate",
      description: "Request approval-based pilot access to Zoiko Abate."
    };
  }

  // Sections 15 & 16: Employer App & Account/Settings (all noindex)
  const appMatch = resolveEmployerAppRoute(normalized);
  if (appMatch) {
    return {
      kind: "app_workspace",
      canonicalPath: normalized,
      tab: appMatch.tab,
      entityId: appMatch.entityId,
      noindex: true,
      title: appMatch.title,
      description: "Zoiko Abate authenticated employer workspace."
    };
  }

  // Sections 01–13 & /participate: Public & consultation pages
  const exactPublic = PUBLIC_PAGE_MAP.get(normalized);
  if (exactPublic) {
    return {
      kind: "public_page",
      canonicalPath: exactPublic.path,
      publicPage: exactPublic,
      noindex: !exactPublic.indexable,
      title: exactPublic.title,
      description: exactPublic.description
    };
  }
  for (const dyn of DYNAMIC_PUBLIC_PATTERNS) {
    if (dyn.re.test(normalized)) {
      const parent = PUBLIC_PAGE_MAP.get(dyn.fallbackPath);
      if (parent) {
        return {
          kind: "public_page",
          canonicalPath: normalized,
          publicPage: parent,
          noindex: dyn.noindexOverride ?? !parent.indexable,
          title: parent.title,
          description: parent.description
        };
      }
    }
  }

  // Section 17: Real 404 Not Found (never redirect unknown paths to homepage)
  return {
    kind: "not_found",
    canonicalPath: normalized,
    noindex: true,
    title: "Page Not Found — Zoiko Abate",
    description: "The requested URL was not found."
  };
}

/**
 * Updates document <title>, <meta name="description">, <meta name="robots">,
 * <link rel="canonical">, and structured JSON-LD on route transitions.
 */
export function applyDocumentMetadata(resolved: ResolvedRoute, search = ""): void {
  if (typeof document === "undefined") return;

  if (!document.documentElement.lang) {
    document.documentElement.lang = "en";
  }
  document.title = resolved.title;

  const upsertMeta = (name: string, content: string) => {
    let el = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
    if (!el) {
      el = document.createElement("meta");
      el.setAttribute("name", name);
      document.head.appendChild(el);
    }
    el.setAttribute("content", content);
  };

  const upsertPropertyMeta = (property: string, content: string) => {
    let el = document.querySelector<HTMLMetaElement>(`meta[property="${property}"]`);
    if (!el) {
      el = document.createElement("meta");
      el.setAttribute("property", property);
      document.head.appendChild(el);
    }
    el.setAttribute("content", content);
  };

  const isArticleRoute =
    resolved.canonicalPath.startsWith("/resources/guides") ||
    resolved.canonicalPath.startsWith("/resources/insights") ||
    resolved.canonicalPath.startsWith("/resources/glossary") ||
    resolved.canonicalPath.startsWith("/resources/case-studies") ||
    resolved.canonicalPath.startsWith("/research");

  const canonicalHref = buildCanonicalUrl(resolved.canonicalPath, search);

  upsertMeta("description", resolved.description);
  upsertMeta("robots", resolved.noindex ? "noindex, nofollow" : "index, follow");

  // ZAB-WEB-URL-001 Section 2 Open Graph metadata
  upsertPropertyMeta("og:title", resolved.title);
  upsertPropertyMeta("og:description", resolved.description);
  upsertPropertyMeta("og:type", isArticleRoute ? "article" : "website");
  upsertPropertyMeta("og:url", canonicalHref);
  upsertPropertyMeta("og:site_name", "Zoiko Abate");

  let canonicalEl = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (resolved.noindex) {
    if (canonicalEl) canonicalEl.remove();
  } else {
    if (!canonicalEl) {
      canonicalEl = document.createElement("link");
      canonicalEl.setAttribute("rel", "canonical");
      document.head.appendChild(canonicalEl);
    }
    canonicalEl.setAttribute("href", canonicalHref);
  }

  // Structured data (Organization + WebSite + BreadcrumbList + optional Article) for indexable public pages
  const ldId = "abate-structured-data";
  const existingLd = document.getElementById(ldId);
  if (resolved.kind === "public_page" && !resolved.noindex && resolved.publicPage) {
    const segments = resolved.canonicalPath.split("/").filter(Boolean);
    const breadcrumbItems = [
      { "@type": "ListItem", position: 1, name: "Home", item: `${CANONICAL_ORIGIN}/` },
      ...segments.map((seg, i) => ({
        "@type": "ListItem",
        position: i + 2,
        name: seg.replace(/-/g, " "),
        item: `${CANONICAL_ORIGIN}/${segments.slice(0, i + 1).join("/")}`
      }))
    ];
    const graph: Array<Record<string, unknown>> = [
      {
        "@type": "Organization",
        name: "Zoiko Abate",
        url: CANONICAL_ORIGIN
      },
      {
        "@type": "WebSite",
        name: "Zoiko Abate",
        url: CANONICAL_ORIGIN
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: breadcrumbItems
      }
    ];
    if (isArticleRoute) {
      graph.push({
        "@type": "Article",
        headline: resolved.publicPage.h1,
        description: resolved.description,
        mainEntityOfPage: canonicalHref,
        publisher: {
          "@type": "Organization",
          name: "Zoiko Abate",
          url: CANONICAL_ORIGIN
        }
      });
    }
    const ldPayload = {
      "@context": "https://schema.org",
      "@graph": graph
    };
    const scriptEl = existingLd || document.createElement("script");
    scriptEl.id = ldId;
    scriptEl.setAttribute("type", "application/ld+json");
    scriptEl.textContent = JSON.stringify(ldPayload);
    if (!existingLd) document.head.appendChild(scriptEl);
  } else if (existingLd) {
    existingLd.remove();
  }
}
