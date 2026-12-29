// backend/src/platform/db/mem-db.ts
// In-memory PostgreSQL parity store and MemoryClient for local/test runs without a live PG instance.
import crypto from "node:crypto";
import { QueryResult } from "pg";
import { AppError } from "../errors";

// In-Memory Database Store for environments without a live PostgreSQL instance
class AdvisoryLockManager {
  private tails: Map<string, Promise<void>> = new Map();

  async acquire(key: string): Promise<() => void> {
    const currentTail = this.tails.get(key) || Promise.resolve();
    let releaseFn!: () => void;
    const nextLock = new Promise<void>((resolve) => {
      releaseFn = resolve;
    });
    this.tails.set(key, currentTail.then(() => nextLock));
    await currentTail;
    return () => {
      releaseFn();
    };
  }
}

const advisoryLockMgr = new AdvisoryLockManager();

class MemoryDatabase {
  public tenants: Map<string, any> = new Map();
  public principals: Map<string, any> = new Map();
  public organizations: Map<string, any> = new Map();
  public memberships: Map<string, any> = new Map();
  public idempotency: Map<string, any> = new Map();
  public auditEvents: any[] = [];
  public platformAuditEvents: any[] = [];
  public outboxEvents: any[] = [];
  public deadLetterEvents: any[] = [];
  public inboxEvents: Map<string, any> = new Map();
  public workerConsumerVersions: Map<string, number> = new Map();

  // Phase 2 Ingestion & Work-State Ledger
  public sourceContracts: Map<string, any> = new Map();
  public connections: Map<string, any> = new Map();
  public watermarks: Map<string, any> = new Map();
  public ingestReceipts: Map<string, any> = new Map();
  public workFactRevisions: Map<string, any> = new Map();
  public identityMaps: Map<string, any> = new Map();

  // Phase 3 Deterministic Measurement & Privacy Release
  public metricDefinitions: Map<string, any> = new Map();
  public metricSnapshots: Map<string, any> = new Map();
  public privacyDecisions: Map<string, any> = new Map();
  public privacyReleases: Map<string, any> = new Map();
  public releasedArtifacts: Map<string, any> = new Map();
  public disclosureLedger: any[] = [];

  // Phase 4 Hazard, Control & Verification
  public hazards: Map<string, any> = new Map();
  public causes: Map<string, any> = new Map();
  public interventions: Map<string, any> = new Map();
  public approvals: Map<string, any> = new Map();
  public implementationReceipts: Map<string, any> = new Map();
  public evaluations: Map<string, any> = new Map();

  // Phase 5 Jurisdiction Packs & Retention
  public retentionClasses: Map<string, any> = new Map();
  public legalHolds: Map<string, any> = new Map();
  public retentionRuns: Map<string, any> = new Map();
  public deletionTombstones: Map<string, any> = new Map();

  // Phase 5 Governance, Policy Packs, Evidence & Rights Requests
  public policyPacks: Map<string, any> = new Map();
  public tenantPolicyBindings: any[] = [];
  public decisionEnvelopes: Map<string, any> = new Map();
  public evidencePackages: Map<string, any> = new Map();
  public evidenceItems: any[] = [];
  public rightsRequests: Map<string, any> = new Map();

  // Phase 6 Bounded AI & Action Execution
  public aiUseCases: Map<string, any> = new Map();
  public aiRuns: Map<string, any> = new Map();
  public aiKillSwitches: Map<string, any> = new Map();
  public toolCatalog: Map<string, any> = new Map();
  public actionAttempts: Map<string, any> = new Map();

  // Late corrections (0063_corrections.sql)
  public corrections: Map<string, any> = new Map();

  // Phase 7 Work-Design Outcomes & AI Change (0070_outcomes_ai_change.sql)
  public featureFlags: Map<string, any> = new Map();
  public outcomeDefinitions: Map<string, any> = new Map();
  public outcomeEvaluations: Map<string, any> = new Map();
  public aiChangeProfiles: Map<string, any> = new Map();
  public aiWorkDesignAssessments: Map<string, any> = new Map();

  // Sector Neutrality per-tenant pack setting (0084_completion_roles_rls_constraints.sql)
  public tenantSectorSettings: Map<string, any> = new Map();

  // Durable async jobs table (0087_async_jobs_and_role_policies.sql)
  public asyncJobs: Map<string, any> = new Map();

  // Admin Security Foundation & Tenant Admin tables (0094_platform_admin_role_and_governance.sql)
  public platformUsers: Map<string, any> = new Map();
  public adminApprovalRequests: Map<string, any> = new Map();
  public tenantAiQuotaConfigs: Map<string, any> = new Map();
  public tenantEntitlements: Map<string, any> = new Map();
  public tenantInvitations: Map<string, any> = new Map();

  // Auth sessions, single-use bootstrap invites & demo intake (0095_auth_sessions_invites_demo_intake.sql)
  public demoRequests: Map<string, any> = new Map();
  public platformTenantInvites: Map<string, any> = new Map();
  public authSessions: Map<string, any> = new Map();
  public adminSessions: Map<string, any> = new Map();

  // Registration, email verification, versioned terms, onboarding & offboarding (0096)
  public accessRequests: Map<string, any> = new Map();
  public emailVerificationTokens: Map<string, any> = new Map();
  public termsVersions: Map<string, any> = new Map();
  public termsAcceptances: Map<string, any> = new Map();
  public tenantOnboardings: Map<string, any> = new Map();
  public tenantOffboardingRequests: Map<string, any> = new Map();
  public publicInquiries: Map<string, any> = new Map();
  public sectorConsultations: Map<string, any> = new Map();

  constructor() {
    this.seedDefaults();
  }

  public seedDefaults() {
    // Seed named platform staff accounts (two distinct SUPER_ADMIN accounts for four-eyes approval + OPS_SUPPORT)
    const defaultPlatformUsers = [
      {
        id: "00000000-0000-4000-f001-000000000001",
        subject: "superadmin@zoikoabate.dev",
        display_name: "Primary Platform Admin",
        platform_role: "SUPER_ADMIN",
        status: "ACTIVE",
        break_glass: false,
        mfa_enforced: true,
        created_at: "2026-03-01T00:00:00.000Z",
        updated_at: "2026-03-01T00:00:00.000Z",
        version: 1
      },
      {
        id: "00000000-0000-4000-f001-000000000002",
        subject: "superadmin-2@zoikoabate.dev",
        display_name: "Secondary Platform Admin (Four-Eyes)",
        platform_role: "SUPER_ADMIN",
        status: "ACTIVE",
        break_glass: false,
        mfa_enforced: true,
        created_at: "2026-03-01T00:00:00.000Z",
        updated_at: "2026-03-01T00:00:00.000Z",
        version: 1
      },
      {
        id: "00000000-0000-4000-f001-000000000003",
        subject: "ops-support@zoikoabate.dev",
        display_name: "Platform Operations Support",
        platform_role: "OPS_SUPPORT",
        status: "ACTIVE",
        break_glass: false,
        mfa_enforced: true,
        created_at: "2026-03-01T00:00:00.000Z",
        updated_at: "2026-03-01T00:00:00.000Z",
        version: 1
      }
    ];
    for (const pu of defaultPlatformUsers) {
      if (!this.platformUsers.has(pu.id)) {
        this.platformUsers.set(pu.id, { ...pu });
      }
    }
    if (!this.metricDefinitions.has("BOUNDARY_INTRUSION_SHARE:1")) {
      const metricDef = {
        id: "BOUNDARY_INTRUSION_SHARE",
        metric_id: "BOUNDARY_INTRUSION_SHARE",
        name: "Boundary Intrusion Share",
        hazard_domain: "Working Time Quality & Rest Deficits",
        version: 1,
        tenant_id: null,
        formula_id: "boundaryIntrusionShare",
        contributor_floor: 10,
        min_window_days: 28,
        definition: {
          purpose: "Cohort work-pattern condition. NOT an individual risk score, NOT a legal threshold.",
          formula: "outside_schedule_minutes / total_work_minutes; percent; 1 decimal",
          allowedDimensions: ["unit", "team"],
          qualityFloor: 0.8,
          releaseClass: "CLASS_B",
          contributorFloor: 10
        },
        definition_hash: "sha256-def-boundary-intrusion-share-v1",
        status: "APPROVED",
        approved_by: "00000000-0000-4000-a002-000000000001",
        approved_at: "2026-03-01T00:00:00.000Z"
      };
      this.metricDefinitions.set("BOUNDARY_INTRUSION_SHARE:1", metricDef);
      this.metricDefinitions.set("BOUNDARY_INTRUSION_SHARE", metricDef);
    }

    // Seed Phase 7 Prototype Outcome Definitions
    const prototypes = [
      {
        id: "00000000-0000-4000-e001-000000000001",
        tenant_id: null,
        is_prototype: true,
        outcome_id: "WORKLOAD_SUSTAINABILITY",
        version: 1,
        outcome_class: "PERFORMANCE_OUTCOME",
        family: "WORKLOAD_SUSTAINABILITY",
        purpose: "Is demand within sustainable limits over time across approved intervals and deadlines?",
        prohibited_interpretation: "Cohort work condition, NOT an individual capacity score or productivity quota.",
        unit: "ratio",
        definition: { formula: "sustainable_interval_hours / total_demand_hours" },
        quality_rules: { minCoverage: 0.8, missing: "INSUFFICIENT_DATA" },
        privacy_class: "B",
        status: "APPROVED",
        definition_hash: "sha256-outcome-workload-sustainability-v1"
      },
      {
        id: "00000000-0000-4000-e001-000000000002",
        tenant_id: null,
        is_prototype: true,
        outcome_id: "ROLE_CLARITY",
        version: 1,
        outcome_class: "PERFORMANCE_OUTCOME",
        family: "ROLE_CLARITY",
        purpose: "Do people have clear decision rights and expectations within the work system?",
        prohibited_interpretation: "Perception at cohort level; NOT sentiment mining of communications.",
        unit: "score_5pt",
        definition: { formula: "cohort_avg(structured_consultation_clarity)" },
        quality_rules: { minResponses: 10, missing: "INSUFFICIENT_DATA" },
        privacy_class: "B",
        status: "APPROVED",
        definition_hash: "sha256-outcome-role-clarity-v1"
      },
      {
        id: "00000000-0000-4000-e001-000000000003",
        tenant_id: null,
        is_prototype: true,
        outcome_id: "FRAGMENTATION_INDEX",
        version: 1,
        outcome_class: "PERFORMANCE_OUTCOME",
        family: "FRAGMENTATION",
        purpose: "How split is work across tasks and handoffs?",
        prohibited_interpretation: "Describes process structure, NOT personal productivity or multi-tasking skill.",
        unit: "handoffs_per_task",
        definition: { formula: "total_handoffs / completed_work_items" },
        quality_rules: { minItems: 20, missing: "INSUFFICIENT_DATA" },
        privacy_class: "B",
        status: "APPROVED",
        definition_hash: "sha256-outcome-fragmentation-index-v1"
      },
      {
        id: "00000000-0000-4000-e001-000000000004",
        tenant_id: null,
        is_prototype: true,
        outcome_id: "AI_REWORK_RATE",
        version: 1,
        outcome_class: "PERFORMANCE_OUTCOME",
        family: "HUMAN_AI_WORK_QUALITY",
        purpose: "Cohort-level rate of AI-assisted tasks that required rework or exception handling.",
        prohibited_interpretation: "Not a measure of any individual's performance, skill or employability. Never copied prompt or response content.",
        unit: "percent",
        definition: {
          numerator: "count(ai_assisted_tasks WHERE rework_flag = true)",
          denominator: "count(ai_assisted_tasks)",
          allowedDimensions: ["team", "unit"],
          releaseClass: "B"
        },
        quality_rules: { minCoverage: "per definition owner", missing: "INSUFFICIENT_DATA" },
        privacy_class: "B",
        status: "APPROVED",
        definition_hash: "sha256-outcome-ai-rework-rate-v1"
      }
    ];

    for (const p of prototypes) {
      const key = `global:${p.outcome_id}:${p.version}`;
      if (!this.outcomeDefinitions.has(key)) {
        this.outcomeDefinitions.set(key, p);
      }
    }

    // Seed placeholder legal documents matching migration 0096 (awaiting Legal & DPO sign-off per G-07)
    const defaultTerms = [
      {
        id: "00000000-0000-4000-a0d1-000000000001",
        doc_type: "TERMS_OF_SERVICE",
        version: "0.1-pilot-placeholder",
        title: "Pilot Terms of Service (Placeholder — Awaiting Legal Sign-Off)",
        summary: "Placeholder document reference for pilot onboarding gate testing. Legal counsel must supply and sign final terms before pilot launch (G-07).",
        content_sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        status: "PLACEHOLDER_DRAFT",
        effective_from: "2026-03-01T00:00:00.000Z",
        published_at: "2026-03-01T00:00:00.000Z"
      },
      {
        id: "00000000-0000-4000-a0d1-000000000002",
        doc_type: "DPA",
        version: "0.1-pilot-placeholder",
        title: "Data Processing Agreement (Placeholder — Awaiting Legal & DPO Sign-Off)",
        summary: "Placeholder DPA reference for pilot onboarding gate testing. Legal and DPO must supply and sign final DPA before customer data ingestion (G-07).",
        content_sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
        status: "PLACEHOLDER_DRAFT",
        effective_from: "2026-03-01T00:00:00.000Z",
        published_at: "2026-03-01T00:00:00.000Z"
      },
      {
        id: "00000000-0000-4000-a0d1-000000000003",
        doc_type: "PRIVACY_NOTICE",
        version: "0.1-pilot-placeholder",
        title: "Pilot Privacy Notice (Placeholder — Awaiting DPO Sign-Off)",
        summary: "Placeholder privacy notice reference for intake and tenant administration. DPO must review and sign before pilot launch (G-07).",
        content_sha256: "486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7",
        status: "PLACEHOLDER_DRAFT",
        effective_from: "2026-03-01T00:00:00.000Z",
        published_at: "2026-03-01T00:00:00.000Z"
      }
    ];
    for (const tv of defaultTerms) {
      if (!this.termsVersions.has(tv.id)) {
        this.termsVersions.set(tv.id, { ...tv });
      }
    }
  }

  clear() {
    this.tenants.clear();
    this.principals.clear();
    this.organizations.clear();
    this.memberships.clear();
    this.idempotency.clear();
    this.auditEvents = [];
    this.outboxEvents = [];
    this.deadLetterEvents = [];
    this.inboxEvents.clear();
    this.workerConsumerVersions.clear();
    this.sourceContracts.clear();
    this.connections.clear();
    this.watermarks.clear();
    this.ingestReceipts.clear();
    this.workFactRevisions.clear();
    this.identityMaps.clear();
    this.metricDefinitions.clear();
    this.metricSnapshots.clear();
    this.privacyDecisions.clear();
    this.privacyReleases.clear();
    this.releasedArtifacts.clear();
    this.disclosureLedger = [];
    this.hazards.clear();
    this.causes.clear();
    this.interventions.clear();
    this.approvals.clear();
    this.implementationReceipts.clear();
    this.evaluations.clear();
    this.retentionClasses.clear();
    this.legalHolds.clear();
    this.retentionRuns.clear();
    this.deletionTombstones.clear();
    this.corrections.clear();
    this.policyPacks.clear();
    this.tenantPolicyBindings = [];
    this.decisionEnvelopes.clear();
    this.evidencePackages.clear();
    this.evidenceItems = [];
    this.rightsRequests.clear();
    this.aiUseCases.clear();
    this.aiRuns.clear();
    this.aiKillSwitches.clear();
    this.toolCatalog.clear();
    this.actionAttempts.clear();
    this.featureFlags.clear();
    this.outcomeDefinitions.clear();
    this.outcomeEvaluations.clear();
    this.aiChangeProfiles.clear();
    this.aiWorkDesignAssessments.clear();
    this.asyncJobs.clear();
    this.platformUsers.clear();
    this.adminApprovalRequests.clear();
    this.tenantAiQuotaConfigs.clear();
    this.tenantEntitlements.clear();
    this.tenantInvitations.clear();
    this.platformAuditEvents = [];
    this.accessRequests.clear();
    this.emailVerificationTokens.clear();
    this.termsVersions.clear();
    this.termsAcceptances.clear();
    this.tenantOnboardings.clear();
    this.tenantOffboardingRequests.clear();
    this.publicInquiries.clear();
    this.sectorConsultations.clear();
    this.seedDefaults();
  }
}

export const memDb = new MemoryDatabase();

// In-Memory Transaction Client simulating Postgres RLS and transaction-local set_config
export class MemoryClient {
  // Worker mode mirrors abate_worker; Ops mode mirrors abate_ops metadata policies (0092)
  constructor(private readonly workerMode = false, private readonly opsMode = false) { }
  private tenantContext: string | null = null;
  private writePlane: "A" | "B" = "A";
  private snapshotState: string | null = null;
  private heldLocks: (() => void)[] = [];

  private releaseHeldLocks() {
    for (const rel of this.heldLocks) {
      try {
        rel();
      } catch { }
    }
    this.heldLocks = [];
  }

  // Captures the state ROLLBACK restores to. Re-taken right after an advisory lock is acquired, because by then every
  // earlier holder has committed or rolled back and a snapshot from BEGIN would silently undo their committed work.
  private takeSnapshot() {
    this.snapshotState = JSON.stringify({
      tenants: Array.from(memDb.tenants.entries()),
      principals: Array.from(memDb.principals.entries()),
      organizations: Array.from(memDb.organizations.entries()),
      memberships: Array.from(memDb.memberships.entries()),
      idempotency: Array.from(memDb.idempotency.entries()),
      auditCount: memDb.auditEvents.length,
      outboxCount: memDb.outboxEvents.length,
      outboxEvents: memDb.outboxEvents.map((e) => ({ ...e })),
      deadLetterCount: memDb.deadLetterEvents.length,
      inbox: Array.from(memDb.inboxEvents.entries()),
      sourceContracts: Array.from(memDb.sourceContracts.entries()),
      connections: Array.from(memDb.connections.entries()),
      watermarks: Array.from(memDb.watermarks.entries()),
      ingestReceipts: Array.from(memDb.ingestReceipts.entries()),
      workFactRevisions: Array.from(memDb.workFactRevisions.entries()),
      metricDefinitions: Array.from(memDb.metricDefinitions.entries()),
      metricSnapshots: Array.from(memDb.metricSnapshots.entries()),
      privacyDecisions: Array.from(memDb.privacyDecisions.entries()),
      privacyReleases: Array.from(memDb.privacyReleases.entries()),
      releasedArtifacts: Array.from(memDb.releasedArtifacts.entries()),
      disclosureCount: memDb.disclosureLedger.length,
      hazards: Array.from(memDb.hazards.entries()),
      causes: Array.from(memDb.causes.entries()),
      interventions: Array.from(memDb.interventions.entries()),
      approvals: Array.from(memDb.approvals.entries()),
      implementationReceipts: Array.from(memDb.implementationReceipts.entries()),
      evaluations: Array.from(memDb.evaluations.entries()),
      retentionClasses: Array.from(memDb.retentionClasses.entries()),
      legalHolds: Array.from(memDb.legalHolds.entries()),
      retentionRuns: Array.from(memDb.retentionRuns.entries()),
      deletionTombstones: Array.from(memDb.deletionTombstones.entries()),
      corrections: Array.from(memDb.corrections.entries()),
      policyPacks: Array.from(memDb.policyPacks.entries()),
      decisionEnvelopes: Array.from(memDb.decisionEnvelopes.entries()),
      evidencePackages: Array.from(memDb.evidencePackages.entries()),
      rightsRequests: Array.from(memDb.rightsRequests.entries()),
      aiUseCases: Array.from(memDb.aiUseCases.entries()),
      aiRuns: Array.from(memDb.aiRuns.entries()),
      aiKillSwitches: Array.from(memDb.aiKillSwitches.entries()),
      toolCatalog: Array.from(memDb.toolCatalog.entries()),
      actionAttempts: Array.from(memDb.actionAttempts.entries()),
      featureFlags: Array.from(memDb.featureFlags.entries()),
      outcomeDefinitions: Array.from(memDb.outcomeDefinitions.entries()),
      outcomeEvaluations: Array.from(memDb.outcomeEvaluations.entries()),
      aiChangeProfiles: Array.from(memDb.aiChangeProfiles.entries()),
      aiWorkDesignAssessments: Array.from(memDb.aiWorkDesignAssessments.entries()),
      tenantPolicyBindings: memDb.tenantPolicyBindings,
      evidenceItems: memDb.evidenceItems,
      platformAuditCount: memDb.platformAuditEvents.length,
      platformUsers: Array.from(memDb.platformUsers.entries()),
      adminApprovalRequests: Array.from(memDb.adminApprovalRequests.entries()),
      tenantAiQuotaConfigs: Array.from(memDb.tenantAiQuotaConfigs.entries()),
      tenantEntitlements: Array.from(memDb.tenantEntitlements.entries()),
      tenantInvitations: Array.from(memDb.tenantInvitations.entries()),
      tenantSectorSettings: Array.from(memDb.tenantSectorSettings.entries()),
      platformTenantInvites: Array.from(memDb.platformTenantInvites.entries()),
      accessRequests: Array.from(memDb.accessRequests.entries()),
      emailVerificationTokens: Array.from(memDb.emailVerificationTokens.entries()),
      termsAcceptances: Array.from(memDb.termsAcceptances.entries()),
      tenantOnboardings: Array.from(memDb.tenantOnboardings.entries()),
      tenantOffboardingRequests: Array.from(memDb.tenantOffboardingRequests.entries()),
      publicInquiries: Array.from(memDb.publicInquiries.entries()),
      sectorConsultations: Array.from(memDb.sectorConsultations.entries())
      });
  }

  async query(text: string, params: any[] = []): Promise<QueryResult<any>> {
    const trimmed = text.trim();
    const upper = trimmed.toUpperCase();

    if (upper === "BEGIN") {
      this.takeSnapshot();
      return { rows: [], rowCount: 0, command: "BEGIN", oid: 0, fields: [] };
    }

    if (upper === "COMMIT") {
      this.tenantContext = null;
      this.snapshotState = null;
      this.releaseHeldLocks();
      return { rows: [], rowCount: 0, command: "COMMIT", oid: 0, fields: [] };
    }

    if (upper === "ROLLBACK") {
      if (this.snapshotState) {
        const snap = JSON.parse(this.snapshotState);
        memDb.tenants = new Map(snap.tenants);
        memDb.principals = new Map(snap.principals);
        memDb.organizations = new Map(snap.organizations);
        memDb.memberships = new Map(snap.memberships);
        memDb.idempotency = new Map(snap.idempotency);
        memDb.auditEvents = memDb.auditEvents.slice(0, snap.auditCount);
        if (snap.outboxEvents) {
          memDb.outboxEvents = snap.outboxEvents;
        } else {
          memDb.outboxEvents = memDb.outboxEvents.slice(0, snap.outboxCount);
        }
        if (snap.deadLetterCount !== undefined) memDb.deadLetterEvents = memDb.deadLetterEvents.slice(0, snap.deadLetterCount);
        memDb.inboxEvents = new Map(snap.inbox);
        if (snap.sourceContracts) memDb.sourceContracts = new Map(snap.sourceContracts);
        if (snap.connections) memDb.connections = new Map(snap.connections);
        if (snap.watermarks) memDb.watermarks = new Map(snap.watermarks);
        if (snap.ingestReceipts) memDb.ingestReceipts = new Map(snap.ingestReceipts);
        if (snap.workFactRevisions) memDb.workFactRevisions = new Map(snap.workFactRevisions);
        if (snap.metricDefinitions) memDb.metricDefinitions = new Map(snap.metricDefinitions);
        if (snap.metricSnapshots) memDb.metricSnapshots = new Map(snap.metricSnapshots);
        if (snap.privacyDecisions) memDb.privacyDecisions = new Map(snap.privacyDecisions);
        if (snap.privacyReleases) memDb.privacyReleases = new Map(snap.privacyReleases);
        if (snap.releasedArtifacts) memDb.releasedArtifacts = new Map(snap.releasedArtifacts);
        if (snap.disclosureCount !== undefined) memDb.disclosureLedger = memDb.disclosureLedger.slice(0, snap.disclosureCount);
        if (snap.hazards) memDb.hazards = new Map(snap.hazards);
        if (snap.causes) memDb.causes = new Map(snap.causes);
        if (snap.interventions) memDb.interventions = new Map(snap.interventions);
        if (snap.approvals) memDb.approvals = new Map(snap.approvals);
        if (snap.implementationReceipts) memDb.implementationReceipts = new Map(snap.implementationReceipts);
        if (snap.evaluations) memDb.evaluations = new Map(snap.evaluations);
        if (snap.retentionClasses) memDb.retentionClasses = new Map(snap.retentionClasses);
        if (snap.legalHolds) memDb.legalHolds = new Map(snap.legalHolds);
        if (snap.retentionRuns) memDb.retentionRuns = new Map(snap.retentionRuns);
        if (snap.deletionTombstones) memDb.deletionTombstones = new Map(snap.deletionTombstones);
        if (snap.corrections) memDb.corrections = new Map(snap.corrections);
        if (snap.policyPacks) memDb.policyPacks = new Map(snap.policyPacks);
        if (snap.decisionEnvelopes) memDb.decisionEnvelopes = new Map(snap.decisionEnvelopes);
        if (snap.evidencePackages) memDb.evidencePackages = new Map(snap.evidencePackages);
        if (snap.rightsRequests) memDb.rightsRequests = new Map(snap.rightsRequests);
        if (snap.aiUseCases) memDb.aiUseCases = new Map(snap.aiUseCases);
        if (snap.aiRuns) memDb.aiRuns = new Map(snap.aiRuns);
        if (snap.aiKillSwitches) memDb.aiKillSwitches = new Map(snap.aiKillSwitches);
        if (snap.toolCatalog) memDb.toolCatalog = new Map(snap.toolCatalog);
        if (snap.actionAttempts) memDb.actionAttempts = new Map(snap.actionAttempts);
        if (snap.featureFlags) memDb.featureFlags = new Map(snap.featureFlags);
        if (snap.outcomeDefinitions) memDb.outcomeDefinitions = new Map(snap.outcomeDefinitions);
        if (snap.outcomeEvaluations) memDb.outcomeEvaluations = new Map(snap.outcomeEvaluations);
        if (snap.aiChangeProfiles) memDb.aiChangeProfiles = new Map(snap.aiChangeProfiles);
        if (snap.aiWorkDesignAssessments) memDb.aiWorkDesignAssessments = new Map(snap.aiWorkDesignAssessments);
        if (snap.tenantPolicyBindings) memDb.tenantPolicyBindings = snap.tenantPolicyBindings;
        if (snap.evidenceItems) memDb.evidenceItems = snap.evidenceItems;
        if (snap.platformAuditCount !== undefined) memDb.platformAuditEvents = memDb.platformAuditEvents.slice(0, snap.platformAuditCount);
        if (snap.platformUsers) memDb.platformUsers = new Map(snap.platformUsers);
        if (snap.adminApprovalRequests) memDb.adminApprovalRequests = new Map(snap.adminApprovalRequests);
        if (snap.tenantAiQuotaConfigs) memDb.tenantAiQuotaConfigs = new Map(snap.tenantAiQuotaConfigs);
        if (snap.tenantEntitlements) memDb.tenantEntitlements = new Map(snap.tenantEntitlements);
        if (snap.tenantInvitations) memDb.tenantInvitations = new Map(snap.tenantInvitations);
        if (snap.tenantSectorSettings) memDb.tenantSectorSettings = new Map(snap.tenantSectorSettings);
        if (snap.platformTenantInvites) memDb.platformTenantInvites = new Map(snap.platformTenantInvites);
        if (snap.accessRequests) memDb.accessRequests = new Map(snap.accessRequests);
        if (snap.emailVerificationTokens) memDb.emailVerificationTokens = new Map(snap.emailVerificationTokens);
        if (snap.termsAcceptances) memDb.termsAcceptances = new Map(snap.termsAcceptances);
        if (snap.tenantOnboardings) memDb.tenantOnboardings = new Map(snap.tenantOnboardings);
        if (snap.tenantOffboardingRequests) memDb.tenantOffboardingRequests = new Map(snap.tenantOffboardingRequests);
        if (snap.publicInquiries) memDb.publicInquiries = new Map(snap.publicInquiries);
        if (snap.sectorConsultations) memDb.sectorConsultations = new Map(snap.sectorConsultations);
      }
      this.tenantContext = null;
      this.snapshotState = null;
      this.releaseHeldLocks();
      return { rows: [], rowCount: 0, command: "ROLLBACK", oid: 0, fields: [] };
    }

    // Statement and Lock Timeouts: SET LOCAL statement_timeout / SET LOCAL lock_timeout / SET ...
    if (upper.startsWith("SET LOCAL") || upper.startsWith("SET ")) {
      return { rows: [], rowCount: 0, command: "SET", oid: 0, fields: [] };
    }

    // Advisory lock handling (Tenant-wide serialization lock)
    if (upper.includes("PG_ADVISORY_XACT_LOCK")) {
      const lockKey = params[0] || "default_lock";
      const unlock = await advisoryLockMgr.acquire(lockKey);
      this.heldLocks.push(unlock);
      // Contract (same as Postgres usage here): take the lock before this transaction writes anything
      if (this.snapshotState) this.takeSnapshot();
      return { rows: [{ pg_advisory_xact_lock: null }], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    }

    // SELECT set_config('app.tenant_id', $1, true)
    if (upper.includes("SET_CONFIG('APP.TENANT_ID'")) {
      this.tenantContext = params[0] || null;
      return { rows: [{ set_config: this.tenantContext }], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    }

    // SELECT set_config('app.write_plane', $1, true)
    if (upper.includes("SET_CONFIG('APP.WRITE_PLANE'")) {
      this.writePlane = (params[0] as "A" | "B") || "A";
      return { rows: [{ set_config: this.writePlane }], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    }

    // Fail-Closed RLS Enforcement: If querying tenant-isolated tables without tenant context, return 0 rows
    const isTenantTable = /FROM\s+(principal|organization|effective_membership|idempotency_record|audit_event|outbox_event|dead_letter_event|source_contract|connection|watermark|ingest_receipt|work_fact_revision|identity_map|metric_snapshot|privacy_decision|privacy_release|released_artifact|disclosure_ledger|hazard|cause|intervention|approval|implementation_receipt|evaluation|retention_class|legal_hold|retention_run|deletion_tombstone|tenant_policy_binding|tenant_sector_setting|sector_consultation_attestation|decision_envelope|evidence_package|evidence_item|rights_request|ai_run|action_attempt|outcome_evaluation|ai_change_profile|ai_workdesign_assessment)/i.test(trimmed);
    const workerTable = this.workerMode && /FROM\s+(outbox_event|inbox_event|dead_letter_event)\b/i.test(trimmed);
    const opsTable = this.opsMode && /FROM\s+(principal|organization|effective_membership|tenant_sector_setting|feature_flag)\b/i.test(trimmed);
    if (isTenantTable && !this.tenantContext && !workerTable && !opsTable) {
      return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
    }

    // Idempotency insert
    if (upper.includes("INSERT INTO IDEMPOTENCY_RECORD")) {
      const [tId, op, key, hash, status] = params;
      const primaryKey = `${tId}:${op}:${key}`;
      if (memDb.idempotency.has(primaryKey)) {
        return { rows: [], rowCount: 0, command: "INSERT", oid: 0, fields: [] };
      }
      const record = {
        tenant_id: tId,
        operation: op,
        idempotency_key: key,
        request_hash: hash,
        status: status || "IN_PROGRESS",
        response_status: null,
        response_body: null,
        created_at: new Date().toISOString()
      };
      memDb.idempotency.set(primaryKey, record);
      return { rows: [record], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Idempotency select for update
    if (upper.includes("FROM IDEMPOTENCY_RECORD") && upper.includes("FOR UPDATE")) {
      const [tId, op, key] = params;
      const primaryKey = `${tId}:${op}:${key}`;
      const rec = memDb.idempotency.get(primaryKey);
      if (!rec || rec.tenant_id !== this.tenantContext) {
        return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
      }
      return { rows: [rec], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    }

    // Idempotency update
    if (upper.includes("UPDATE IDEMPOTENCY_RECORD")) {
      const [tId, op, key, body] = params;
      const primaryKey = `${tId}:${op}:${key}`;
      const rec = memDb.idempotency.get(primaryKey);
      if (rec && rec.tenant_id === this.tenantContext) {
        rec.status = "DONE";
        rec.response_status = 200;
        rec.response_body = typeof body === "string" ? JSON.parse(body) : body;
        return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Audit Event Insert (Append-only)
    if (upper.includes("INSERT INTO AUDIT_EVENT")) {
      const [tId, actorId, purpose, cmd, resType, resId, resVer, res, evidence] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant write rejected");
      }
      const event = {
        id: memDb.auditEvents.length + 1,
        tenant_id: tId,
        actor_id: actorId,
        purpose,
        command: cmd,
        resource_type: resType,
        resource_id: resId,
        resource_version: resVer,
        result: res,
        evidence_refs: typeof evidence === "string" ? JSON.parse(evidence) : (evidence || []),
        occurred_at: new Date().toISOString()
      };
      memDb.auditEvents.push(event);
      return { rows: [event], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Audit Event Select (tenant-isolated, newest first)
    if (upper.includes("FROM AUDIT_EVENT")) {
      const rows = memDb.auditEvents.filter(e => e.tenant_id === this.tenantContext).slice().reverse();
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Outbox Event Insert
    if (upper.includes("INSERT INTO OUTBOX_EVENT")) {
      const [id, tId, agg, aggId, aggVer, evtType, schemaVer, purpose, refs, explicitState, explicitPublishedAt] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant write rejected");
      }
      const eventState = explicitState || (upper.includes("'PUBLISHED'") ? "PUBLISHED" : (upper.includes("'DEAD_LETTER'") ? "DEAD_LETTER" : "PENDING"));
      const pubAt = explicitPublishedAt !== undefined ? explicitPublishedAt : (eventState === "PUBLISHED" ? new Date().toISOString() : null);
      const event = {
        id,
        tenant_id: tId,
        aggregate: agg,
        aggregate_id: aggId,
        aggregate_version: aggVer,
        event_type: evtType,
        schema_version: schemaVer,
        purpose,
        refs: typeof refs === "string" ? JSON.parse(refs) : (refs || []),
        created_at: pubAt || new Date().toISOString(),
        published_at: pubAt,
        attempts: 0,
        next_retry_at: new Date().toISOString(),
        last_error: null,
        state: eventState
      };
      memDb.outboxEvents.push(event);
      return { rows: [event], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Organization Insert
    if (upper.includes("INSERT INTO ORGANIZATION")) {
      const [id, tId, parentId, name] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant organization write rejected");
      }
      const org = { id, tenant_id: tId, parent_id: parentId || null, name, version: 1 };
      memDb.organizations.set(id, org);
      return { rows: [org], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Organization Update (Tenant Admin rename/reparent with optimistic version)
    if (upper.includes("UPDATE ORGANIZATION SET")) {
      const orgId = params[params.length - 1];
      const existing = memDb.organizations.get(orgId);
      if (!existing || (this.tenantContext && existing.tenant_id !== this.tenantContext)) {
        return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      }
      if (params.length >= 3) {
        existing.name = params[0];
        existing.parent_id = params[1] ?? null;
      } else if (params.length >= 2) {
        existing.name = params[0];
      }
      existing.version = Number(existing.version || 1) + 1;
      return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    // Organization Select
    if (upper.includes("FROM ORGANIZATION")) {
      let rows = Array.from(memDb.organizations.values()).map((o) => ({ ...o, version: Number(o.version || 1) }));
      if (this.opsMode && !this.tenantContext) {
        if (upper.includes("TENANT_ID = $1") && params.length > 0) {
          rows = rows.filter(o => o.tenant_id === params[0]);
        }
      } else {
        // RLS filter
        rows = rows.filter(o => o.tenant_id === this.tenantContext);
        if (params.length > 0 && upper.includes("WHERE TENANT_ID = $1")) {
          rows = rows.filter(o => o.tenant_id === params[0]);
        } else if (params.length > 0 && upper.includes("WHERE ID = $1")) {
          rows = rows.filter(o => o.id === params[0]);
        }
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Principal + Membership resolution (authenticate & resolveActor)
    if (upper.includes("FROM PRINCIPAL") && upper.includes("EFFECTIVE_MEMBERSHIP")) {
      const [subject, atStr] = params;
      const at = new Date(atStr).getTime();
      const results: any[] = [];
      const tenantRec = this.tenantContext ? memDb.tenants.get(this.tenantContext) : null;
      const tenantState = tenantRec?.state || "ACTIVE";

      for (const p of memDb.principals.values()) {
        if (p.tenant_id !== this.tenantContext || p.external_subject !== subject) continue;
        for (const m of memDb.memberships.values()) {
          if (m.principal_id === p.id && m.tenant_id === this.tenantContext) {
            const vFrom = new Date(m.valid_from).getTime();
            const vTo = m.valid_to ? new Date(m.valid_to).getTime() : Infinity;
            if (vFrom <= at && at < vTo) {
              results.push({
                id: p.id,
                active: p.active !== false,
                tenant_state: tenantState,
                organization_id: m.organization_id,
                domain_role: m.domain_role
              });
            }
          }
        }
      }
      return { rows: results, rowCount: results.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Effective membership select (Domain S06 Privacy Release & Cohort resolution)
    if (upper.includes("FROM EFFECTIVE_MEMBERSHIP") || upper.includes("FROM MEMBERSHIP")) {
      const tId = this.tenantContext || (params && params[0]);
      let rows = Array.from(memDb.memberships.values());
      if (tId) {
        rows = rows.filter(m => m.tenant_id === tId);
      }
      // Filter by principal_id like PostgreSQL does: without it, an approver-authority check saw every
      // membership in the tenant and passed for anyone
      if (/WHERE\s+PRINCIPAL_ID\s*=\s*\$1/.test(upper) && params.length > 0) {
        rows = rows.filter(m => m.principal_id === params[0]);
      }
      // Filter by organization_id if requested
      if (upper.includes("ORGANIZATION_ID =") && params.length >= 2) {
        const orgId = params.length >= 3 ? params[1] : params[0];
        const orgFiltered = rows.filter(m => m.organization_id === orgId);
        if (orgFiltered.length > 0) {
          rows = orgFiltered;
        }
      }
      // Filter valid memberships by periodStart date
      const periodParam = params.find(p => typeof p === "string" && p.includes("-") && p.includes("T"));
      if (periodParam) {
        const periodTime = new Date(periodParam).getTime();
        rows = rows.filter(m => !m.valid_to || new Date(m.valid_to).getTime() > periodTime);
      }
      if (upper.includes("DISTINCT PRINCIPAL_ID")) {
        const distinctIds = Array.from(new Set(rows.map(m => m.principal_id)));
        return {
          rows: distinctIds.map(pid => ({ principal_id: pid })),
          rowCount: distinctIds.length,
          command: "SELECT",
          oid: 0,
          fields: []
        };
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Principal select
    if (upper.includes("FROM PRINCIPAL")) {
      let rows = Array.from(memDb.principals.values()).map((p) => ({
        ...p,
        active: p.active !== false,
        deactivated_at: p.deactivated_at ?? null,
        version: Number(p.version || 1)
      }));
      if (this.tenantContext) {
        rows = rows.filter((p) => p.tenant_id === this.tenantContext);
        if (upper.includes("WHERE ID = $1") && params.length > 0) {
          rows = rows.filter((p) => p.id === params[0]);
        } else if (upper.includes("EXTERNAL_SUBJECT = $1") && params.length > 0) {
          rows = rows.filter((p) => p.external_subject === params[0]);
        }
      } else if (params.length > 0) {
        if (upper.includes("TENANT_ID = $1")) {
          rows = rows.filter((p) => p.tenant_id === params[0]);
          if (upper.includes("EXTERNAL_SUBJECT = $2") && params.length > 1) {
            rows = rows.filter((p) => p.external_subject === params[1]);
          }
        } else if (upper.includes("ID = $1")) {
          rows = rows.filter((p) => p.id === params[0]);
        }
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Tenant select
    // Word boundary: "FROM tenant_policy_binding" must not be answered with tenant rows
    if (/\bFROM\s+TENANT\b/.test(upper)) {
      let rows = Array.from(memDb.tenants.values()).map((t) => ({
        ...t,
        state: t.state || "ACTIVE",
        version: Number(t.version || 1),
        offboard_requested_at: t.offboard_requested_at ?? null,
        offboard_reason: t.offboard_reason ?? null
      }));
      if (this.tenantContext) {
        rows = rows.filter(t => t.id === this.tenantContext);
      } else if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter(t => t.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Outbox Pruning or Direct Delete: DELETE FROM outbox_event WHERE ...
    if (upper.includes("DELETE FROM OUTBOX_EVENT")) {
      if (upper.includes("MAKE_INTERVAL") || (upper.includes("STATE = 'PUBLISHED'") && upper.includes("PUBLISHED_AT"))) {
        const cutoffSeconds = params[0] !== undefined ? Number(params[0]) : 0;
        const limit = params[1] !== undefined ? Number(params[1]) : 500;
        const cutoffTime = Date.now() - cutoffSeconds * 1000;

        const toDeleteIds: string[] = [];
        for (const ev of memDb.outboxEvents) {
          if (ev.state === "PUBLISHED" && ev.published_at) {
            const pubTime = new Date(ev.published_at).getTime();
            if (pubTime < cutoffTime) {
              toDeleteIds.push(ev.id);
              if (toDeleteIds.length >= limit) break;
            }
          }
        }

        if (toDeleteIds.length > 0) {
          const idSet = new Set(toDeleteIds);
          memDb.outboxEvents = memDb.outboxEvents.filter((e) => !idSet.has(e.id));
        }
        return { rows: [], rowCount: toDeleteIds.length, command: "DELETE", oid: 0, fields: [] };
      }

      // Generic delete by id (e.g. test cleanup)
      if (params.length > 0) {
        const idSet = new Set(params.map(String));
        const initialCount = memDb.outboxEvents.length;
        if (this.workerMode) {
          // abate_worker is restricted by RLS policy worker_prune_published: can only delete PUBLISHED rows
          memDb.outboxEvents = memDb.outboxEvents.filter((e) => !(idSet.has(String(e.id)) && e.state === "PUBLISHED"));
        } else {
          memDb.outboxEvents = memDb.outboxEvents.filter((e) => !idSet.has(String(e.id)));
        }
        const deletedCount = initialCount - memDb.outboxEvents.length;
        return { rows: [], rowCount: deletedCount, command: "DELETE", oid: 0, fields: [] };
      }

      return { rows: [], rowCount: 0, command: "DELETE", oid: 0, fields: [] };
    }

    // Outbox Lookup by ID or Aggregate ID
    if (upper.includes("FROM OUTBOX_EVENT") && upper.includes("WHERE ID =")) {
      const id = params[0];
      const ev = memDb.outboxEvents.find(e => e.id === id && (this.workerMode || e.tenant_id === this.tenantContext));
      return { rows: ev ? [ev] : [], rowCount: ev ? 1 : 0, command: "SELECT", oid: 0, fields: [] };
    }

    if (upper.includes("FROM OUTBOX_EVENT") && upper.includes("WHERE AGGREGATE_ID =")) {
      const aggId = params[0];
      const rows = memDb.outboxEvents.filter(
        e => e.aggregate_id === aggId && (this.workerMode || e.tenant_id === this.tenantContext)
      );
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Outbox aggregate max version lookup
    if (upper.includes("FROM OUTBOX_EVENT") && upper.includes("MAX(AGGREGATE_VERSION)")) {
      const aggId = params[0];
      const matching = memDb.outboxEvents.filter(
        e => e.aggregate_id === aggId && (this.workerMode || e.tenant_id === this.tenantContext)
      );
      const maxVer = matching.reduce((max, e) => Math.max(max, Number(e.aggregate_version || 0)), 0);
      return { rows: [{ max_ver: maxVer }], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    }

    // Outbox count
    if (upper.includes("FROM OUTBOX_EVENT") && upper.includes("COUNT(")) {
      const matching = memDb.outboxEvents.filter(e => {
        if (upper.includes("PUBLISHED_AT IS NULL") && e.published_at) return false;
        if (upper.includes("STATE != 'DEAD_LETTER'") && e.state === "DEAD_LETTER") return false;
        return this.workerMode || e.tenant_id === this.tenantContext;
      });
      return { rows: [{ count: matching.length }], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    }

    // Dead-letter count
    if (upper.includes("FROM DEAD_LETTER_EVENT") && upper.includes("COUNT(")) {
      const matching = memDb.deadLetterEvents.filter(d => {
        if (upper.includes("REPLAYED_AT IS NULL") && d.replayed_at) return false;
        return this.workerMode || d.tenant_id === this.tenantContext;
      });
      return { rows: [{ count: matching.length }], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    }

    // Outbox Worker Polling & Drain: SELECT * FROM outbox_event ...
    if (upper.includes("FROM OUTBOX_EVENT")) {
      const isSkipLocked = upper.includes("FOR UPDATE SKIP LOCKED");
      const filterUnpublishedOnly =
        isSkipLocked ||
        upper.includes("PUBLISHED_AT IS NULL") ||
        upper.includes("STATE != 'DEAD_LETTER'");
      let rows = memDb.outboxEvents.filter(e => {
        if (!(this.workerMode || e.tenant_id === this.tenantContext)) return false;
        if (filterUnpublishedOnly) {
          if (e.published_at) return false;
          if (e.state === "DEAD_LETTER" || e.state === "PUBLISHED") return false;
          if (isSkipLocked && e.state === "PROCESSING" && e.next_retry_at && new Date(e.next_retry_at).getTime() > Date.now()) return false;
          if (e.next_retry_at && new Date(e.next_retry_at).getTime() > Date.now()) return false;
        }
        return true;
      });
      if (upper.includes("LIMIT $1") && params.length > 0) {
        rows = rows.slice(0, Number(params[0]));
      } else {
        const litLimit = upper.match(/\bLIMIT\s+(\d+)\b/);
        if (litLimit) rows = rows.slice(0, Number(litLimit[1]));
      }
      if (isSkipLocked) {
        const leaseSec = params.length >= 2 ? Number(params[1]) : 120;
        const leaseUntil = new Date(Date.now() + leaseSec * 1000).toISOString();
        for (const m of rows) {
          m.state = "PROCESSING";
          m.next_retry_at = leaseUntil;
        }
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Outbox state updates / mark published
    if (upper.includes("UPDATE OUTBOX_EVENT")) {
      if (upper.includes("PUBLISHED_AT")) {
        const id = params[params.length - 1];
        const ev = memDb.outboxEvents.find(e => e.id === id);
        if (ev) {
          const nowIso = new Date().toISOString();
          if (upper.includes("PUBLISHED_AT = NULL")) {
            ev.published_at = null;
            if (upper.includes("STATE = 'PENDING'")) ev.state = "PENDING";
            if (upper.includes("NEXT_RETRY_AT = NOW()")) ev.next_retry_at = nowIso;
          } else {
            ev.state = "PUBLISHED";
            const explicitPubAt = params.find(p => typeof p === "string" && !isNaN(Date.parse(p)) && p.includes("T"));
            ev.published_at = explicitPubAt || nowIso;
            if (upper.includes("NEXT_RETRY_AT = NOW()")) {
              ev.next_retry_at = nowIso;
            }
            if (params.length >= 2 && params[0] && typeof params[0] === "string" && !explicitPubAt) {
              ev.last_error = params[0];
            }
          }
        }
        return { rows: ev ? [ev] : [], rowCount: ev ? 1 : 0, command: "UPDATE", oid: 0, fields: [] };
      }
      if (upper.includes("STATE") || upper.includes("ATTEMPTS") || upper.includes("LAST_ERROR") || upper.includes("NEXT_RETRY_AT")) {
        const id = params[params.length - 1];
        const ev = memDb.outboxEvents.find(e => e.id === id);
        if (ev) {
          if (params.length === 5) {
            ev.state = params[0];
            ev.attempts = Number(params[1]);
            ev.next_retry_at = params[2];
            ev.last_error = params[3];
          } else if (params.length === 4) {
            // SET state = 'PENDING', attempts = $1, next_retry_at = $2, last_error = $3 WHERE id = $4
            ev.state = "PENDING";
            ev.attempts = Number(params[0]);
            ev.next_retry_at = params[1];
            ev.last_error = params[2];
          } else if (params.length === 3) {
            // SET state = 'DEAD_LETTER', attempts = $1, last_error = $2 WHERE id = $3
            ev.state = "DEAD_LETTER";
            ev.attempts = Number(params[0]);
            ev.last_error = params[1];
          } else if (params.length === 2) {
            if (upper.includes("NEXT_RETRY_AT = $1")) {
              ev.next_retry_at = params[0];
            } else {
              ev.state = params[0];
            }
          } else if (params.length === 1) {
            if (upper.includes("STATE = 'DEAD_LETTER'") && upper.includes("WHERE ID = $1 AND STATE = 'DEAD_LETTER'")) {
              if (ev.state !== "DEAD_LETTER") {
                return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
              }
            }
            if (upper.includes("STATE = 'PENDING'")) ev.state = "PENDING";
            if (upper.includes("STATE = 'PROCESSING'")) ev.state = "PROCESSING";
            if (upper.includes("STATE = 'PUBLISHED'")) ev.state = "PUBLISHED";
            if (upper.includes("STATE = 'DEAD_LETTER'") && !upper.includes("WHERE ID = $1 AND STATE = 'DEAD_LETTER'")) ev.state = "DEAD_LETTER";
            if (upper.includes("ATTEMPTS = 0")) ev.attempts = 0;
            if (upper.includes("LAST_ERROR = NULL")) ev.last_error = null;
            if (upper.includes("PUBLISHED_AT = NULL")) ev.published_at = null;
            if (upper.includes("NEXT_RETRY_AT = NOW()")) ev.next_retry_at = new Date().toISOString();
          }
        }
        return { rows: ev ? [ev] : [], rowCount: ev ? 1 : 0, command: "UPDATE", oid: 0, fields: [] };
      }
    }

    // Dead-Letter Event Insert (references only, NEVER payloads)
    if (upper.includes("INSERT INTO DEAD_LETTER_EVENT")) {
      const [id, outboxId, tId, agg, aggId, schemaVer, purpose, refs, attempts, lastError] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant dead_letter write rejected");
      }
      const dle = {
        id,
        outbox_id: outboxId,
        tenant_id: tId,
        aggregate: agg,
        aggregate_id: aggId,
        schema_version: schemaVer,
        purpose,
        refs: typeof refs === "string" ? JSON.parse(refs) : (refs || []),
        attempts: Number(attempts),
        last_error: lastError,
        failed_at: new Date().toISOString(),
        replayed_at: null,
        replayed_by: null,
        replay_reason: null
      };
      memDb.deadLetterEvents.push(dle);
      return { rows: [dle], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Dead-Letter Event Replay Update
    if (upper.includes("UPDATE DEAD_LETTER_EVENT")) {
      const [replayedBy, replayReason, id] = params;
      const dle = memDb.deadLetterEvents.find(d => d.id === id && !d.replayed_at);
      if (!dle) {
        return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      }
      dle.replayed_at = new Date().toISOString();
      dle.replayed_by = replayedBy;
      dle.replay_reason = replayReason;
      return { rows: [dle], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    // Dead-Letter Event Select
    if (upper.includes("FROM DEAD_LETTER_EVENT")) {
      // Only the WHERE clause filters; ORDER BY may name the same column
      const filters = upper.split("ORDER BY")[0]!;
      let rows = memDb.deadLetterEvents.filter(d => {
        if (filters.includes("REPLAYED_AT IS NULL") && d.replayed_at) return false;
        return this.workerMode || d.tenant_id === this.tenantContext;
      });
      if ((upper.includes("WHERE ID = $1") || upper.includes("WHERE (ID = $1") || upper.includes("ID = $1 OR OUTBOX_ID = $1") || upper.includes("WHERE OUTBOX_ID = $1")) && params[0]) {
        rows = rows.filter(d => d.id === params[0] || d.outbox_id === params[0]);
      }
      if (upper.includes("ORDER BY (REPLAYED_AT IS NULL) DESC")) {
        rows.sort((a, b) => Number(Boolean(a.replayed_at)) - Number(Boolean(b.replayed_at)));
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Worker Consumer High-Water Version (worker_consumer_version)
    if (upper.includes("FROM WORKER_CONSUMER_VERSION")) {
      const [consumer, aggId] = params;
      const ver = memDb.workerConsumerVersions.get(`${consumer}:${aggId}`);
      if (ver === undefined) {
        return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
      }
      return { rows: [{ last_version: ver }], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    }

    if (upper.includes("INSERT INTO WORKER_CONSUMER_VERSION")) {
      const [consumer, aggId, version] = params;
      const key = `${consumer}:${aggId}`;
      const prev = memDb.workerConsumerVersions.get(key);
      const next = prev !== undefined ? Math.max(prev, Number(version)) : Number(version);
      memDb.workerConsumerVersions.set(key, next);
      return { rows: [{ consumer, aggregate_id: aggId, last_version: next }], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Inbox Event Insert: INSERT INTO inbox_event (consumer, event_id, tenant_id) ... ON CONFLICT DO NOTHING
    if (upper.includes("INSERT INTO INBOX_EVENT")) {
      const [consumer, eventId, tenantId] = params;
      const key = `${consumer}:${eventId}`;
      if (memDb.inboxEvents.has(key)) {
        return { rows: [], rowCount: 0, command: "INSERT", oid: 0, fields: [] };
      }
      const entry = { consumer, event_id: eventId, tenant_id: tenantId, received_at: new Date().toISOString() };
      memDb.inboxEvents.set(key, entry);
      return { rows: [entry], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // -------------------------------------------------------------
    // Phase 5 Jurisdiction Packs & Retention Handlers
    // Kept ahead of Phase 2 so the purge DELETE is not matched as a work fact SELECT.
    // -------------------------------------------------------------

    // Retention Class Insert (append-only versions)
    if (upper.includes("INSERT INTO RETENTION_CLASS")) {
      const [id, tId, category, days, basis, version, packId, packVersion, setBy] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant retention_class write rejected");
      }
      const clash = Array.from(memDb.retentionClasses.values())
        .some(c => c.tenant_id === tId && c.data_category === category && c.version === version);
      if (clash) {
        throw new Error("duplicate key value violates unique constraint retention_class_tenant_id_data_category_version_key");
      }
      const rec = {
        id,
        tenant_id: tId,
        data_category: category,
        retention_days: days,
        basis,
        version,
        status: "ACTIVE",
        pack_id: packId,
        pack_version: packVersion,
        set_by: setBy,
        created_at: new Date().toISOString()
      };
      memDb.retentionClasses.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Retention Class supersession
    if (upper.includes("UPDATE RETENTION_CLASS SET STATUS = 'SUPERSEDED'")) {
      const rec = memDb.retentionClasses.get(params[0]);
      if (rec && rec.tenant_id === this.tenantContext) {
        rec.status = "SUPERSEDED";
        return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Retention Class Select
    if (upper.includes("FROM RETENTION_CLASS")) {
      const rows = Array.from(memDb.retentionClasses.values()).filter(c => c.tenant_id === this.tenantContext);
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Legal Hold Insert
    if (upper.includes("INSERT INTO LEGAL_HOLD")) {
      const [id, tId, category, scopeConnectionId, matterRef, reason, placedBy, placedAt] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant legal_hold write rejected");
      }
      const rec = {
        id,
        tenant_id: tId,
        data_category: category,
        scope_connection_id: scopeConnectionId || null,
        matter_ref: matterRef,
        reason,
        placed_by: placedBy,
        placed_at: placedAt || new Date().toISOString(),
        released_by: null,
        released_at: null,
        release_reason: null
      };
      memDb.legalHolds.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Legal Hold Release
    if (upper.includes("UPDATE LEGAL_HOLD")) {
      const [releasedBy, releasedAt, releaseReason, id] = params;
      const rec = memDb.legalHolds.get(id);
      if (rec && rec.tenant_id === this.tenantContext) {
        rec.released_by = releasedBy;
        rec.released_at = releasedAt;
        rec.release_reason = releaseReason;
        return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Legal Hold Select
    if (upper.includes("FROM LEGAL_HOLD")) {
      const rows = Array.from(memDb.legalHolds.values()).filter(h => h.tenant_id === this.tenantContext);
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Retention Run Insert (append-only receipt)
    if (upper.includes("INSERT INTO RETENTION_RUN")) {
      const [id, tId, category, status, blockedReason, classId, classVersion, cutoff, eligible, held, purged, verified, runBy, completedAt] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant retention_run write rejected");
      }
      const rec = {
        id,
        tenant_id: tId,
        data_category: category,
        status,
        blocked_reason: blockedReason,
        retention_class_id: classId,
        retention_class_version: classVersion,
        cutoff,
        eligible,
        held,
        purged,
        verified,
        run_by: runBy,
        completed_at: completedAt || new Date().toISOString()
      };
      memDb.retentionRuns.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Retention Run Select
    if (upper.includes("FROM RETENTION_RUN")) {
      const rows = Array.from(memDb.retentionRuns.values()).filter(r => r.tenant_id === this.tenantContext);
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Deletion Tombstone Insert
    if (upper.includes("INSERT INTO DELETION_TOMBSTONE")) {
      const [id, tId, runId, category, recordRef, recordDigest, recordKeyDigest] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant deletion_tombstone write rejected");
      }
      const clash = Array.from(memDb.deletionTombstones.values()).some(t => t.tenant_id === tId && t.record_ref === recordRef);
      if (clash) {
        throw new Error("duplicate key value violates unique constraint deletion_tombstone_tenant_id_record_ref_key");
      }
      const rec = {
        id,
        tenant_id: tId,
        run_id: runId,
        data_category: category,
        record_ref: recordRef,
        record_digest: recordDigest,
        record_key_digest: recordKeyDigest,
        deleted_at: new Date().toISOString(),
        verified_at: null
      };
      memDb.deletionTombstones.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Deletion Tombstone verification stamp (the only permitted update)
    if (upper.includes("UPDATE DELETION_TOMBSTONE SET VERIFIED_AT")) {
      const [verifiedAt, recordRef] = params;
      const rec = Array.from(memDb.deletionTombstones.values())
        .find(t => t.tenant_id === this.tenantContext && t.record_ref === recordRef);
      if (rec) rec.verified_at = verifiedAt;
      return { rows: rec ? [rec] : [], rowCount: rec ? 1 : 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Deletion Tombstone Select (optionally by run_id, record_ref, or record_key_digest)
    if (upper.includes("FROM DELETION_TOMBSTONE")) {
      let rows = Array.from(memDb.deletionTombstones.values())
        .filter(t => t.tenant_id === this.tenantContext);
      if (params.length > 0) {
        if (upper.includes("RUN_ID = $1") || upper.includes("RUN_ID=$1")) {
          rows = rows.filter(t => t.run_id === params[0]);
        } else if (upper.includes("RECORD_REF = $1") || upper.includes("RECORD_REF=$1")) {
          rows = rows.filter(t => t.record_ref === params[0]);
        } else {
          rows = rows.filter(t => t.record_key_digest === params[0]);
        }
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Work Fact purge: mirrors the work_fact_purge_guard trigger in 0050_retention_jurisdiction.sql
    if (upper.includes("DELETE FROM WORK_FACT_REVISION")) {
      const entry = Array.from(memDb.workFactRevisions.entries())
        .find(([, r]) => r.id === params[0] && r.tenant_id === this.tenantContext);
      if (!entry) {
        return { rows: [], rowCount: 0, command: "DELETE", oid: 0, fields: [] };
      }
      const [key, fact] = entry;
      const hasTombstone = Array.from(memDb.deletionTombstones.values())
        .some(t => t.tenant_id === fact.tenant_id && t.record_ref === fact.id);
      if (!hasTombstone) {
        throw new Error(`work_fact_revision ${fact.id} cannot be deleted without a deletion tombstone`);
      }
      const held = Array.from(memDb.legalHolds.values()).some(h =>
        h.tenant_id === fact.tenant_id &&
        h.data_category === "WORK_FACT" &&
        !h.released_at &&
        (!h.scope_connection_id || h.scope_connection_id === fact.connection_id)
      );
      if (held) {
        throw new Error(`work_fact_revision ${fact.id} is under legal hold`);
      }
      memDb.workFactRevisions.delete(key);
      return { rows: [fact], rowCount: 1, command: "DELETE", oid: 0, fields: [] };
    }

    // -------------------------------------------------------------
    // Phase 2 Ingestion & Ledger Handlers
    // -------------------------------------------------------------

    // Source Contract Select & Insert
    if (upper.includes("FROM SOURCE_CONTRACT")) {
      let rows = Array.from(memDb.sourceContracts.values()).filter(c => c.tenant_id === this.tenantContext);
      if (params.length > 0) {
        rows = rows.filter(c => c.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    if (upper.includes("INSERT INTO SOURCE_CONTRACT")) {
      const [id, tId, source, version, contractHash, status] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant source_contract write rejected");
      }
      const existing = Array.from(memDb.sourceContracts.values()).find(
        c => c.tenant_id === tId && c.source === source && c.version === version
      );
      if (existing) {
        return { rows: [], rowCount: 0, command: "INSERT", oid: 0, fields: [] };
      }
      const rec = {
        id,
        tenant_id: tId,
        source,
        version,
        contract_hash: contractHash,
        status,
        created_at: new Date().toISOString()
      };
      memDb.sourceContracts.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Connection Insert
    if (upper.includes("INSERT INTO CONNECTION")) {
      const [id, tId, source, contractId, state, expectedCadenceSeconds] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant connection write rejected");
      }
      if (upper.includes("ON CONFLICT") && memDb.connections.has(id)) {
        return { rows: [], rowCount: 0, command: "INSERT", oid: 0, fields: [] };
      }
      const rec = {
        id,
        tenant_id: tId,
        source,
        contract_id: contractId,
        state: state || "ACTIVE",
        last_success_at: null,
        expected_cadence_seconds: Number(expectedCadenceSeconds) || 3600
      };
      memDb.connections.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Connection Select
    if (upper.includes("FROM CONNECTION")) {
      let rows = Array.from(memDb.connections.values()).filter(c => c.tenant_id === this.tenantContext);
      if (params.length > 0) {
        // e.g. WHERE id = $1
        rows = rows.filter(c => c.id === params[0] || (params.length > 1 && c.id === params[1]));
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Connection Update (state / last_success_at)
    if (upper.includes("UPDATE CONNECTION")) {
      if (upper.includes("SET STATE = $1") || upper.includes("SET STATE=$1")) {
        const [newState, connId] = params;
        const conn = memDb.connections.get(connId);
        if (conn && conn.tenant_id === this.tenantContext) {
          conn.state = newState;
          return { rows: [conn], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
        }
      }
      if (upper.includes("LAST_SUCCESS_AT")) {
        const connId = params[0];
        const conn = memDb.connections.get(connId);
        if (conn && conn.tenant_id === this.tenantContext) {
          conn.last_success_at = new Date().toISOString();
          return { rows: [conn], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
        }
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Work Fact Revision Insert (with ON CONFLICT DO NOTHING RETURNING 1)
    if (upper.includes("INSERT INTO WORK_FACT_REVISION")) {
      const [id, tId, connId, recordId, revision, pseudonym, startAt, endAt, workTz, kind, payloadHash, receiptId] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant work_fact write rejected");
      }
      const dedupeKey = `${tId}:${connId}:${recordId}:${revision}`;
      if (memDb.workFactRevisions.has(dedupeKey)) {
        return { rows: [], rowCount: 0, command: "INSERT", oid: 0, fields: [] };
      }
      const record = {
        id,
        tenant_id: tId,
        connection_id: connId,
        source_record_id: recordId,
        revision,
        subject_pseudonym: pseudonym,
        start_at: startAt,
        end_at: endAt,
        work_tz: workTz,
        kind,
        payload_hash: payloadHash,
        receipt_id: receiptId,
        recorded_at: new Date().toISOString()
      };
      memDb.workFactRevisions.set(dedupeKey, record);
      return { rows: [record], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Work Fact Revision Select Previous Hash for Duplicate/Conflict classification
    if (upper.includes("SELECT PAYLOAD_HASH FROM WORK_FACT_REVISION")) {
      const [tId, connId, recordId, revision] = params;
      const dedupeKey = `${tId}:${connId}:${recordId}:${revision}`;
      const existing = memDb.workFactRevisions.get(dedupeKey);
      if (!existing || existing.tenant_id !== this.tenantContext) {
        return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
      }
      return { rows: [{ payload_hash: existing.payload_hash }], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    }

    // Work Fact Revision Select All
    if (upper.includes("FROM WORK_FACT_REVISION")) {
      let rows = Array.from(memDb.workFactRevisions.values()).filter(r => r.tenant_id === this.tenantContext);
      // Conditions inside an IN (SELECT ...) pick which records to load, not which rows: return every revision
      const byRecord = upper.includes(" IN (");
      if (!byRecord && (upper.includes("KIND = 'WORK'") || upper.includes("KIND='WORK'"))) {
        rows = rows.filter(r => r.kind === "WORK");
      }
      if (params.length > 0) {
        if (upper.includes("RECEIPT_ID = $1") || upper.includes("RECEIPT_ID=$1")) {
          rows = rows.filter(r => r.receipt_id === params[0]);
        } else if (upper.includes("SOURCE_RECORD_ID = $1") || upper.includes("SOURCE_RECORD_ID=$1")) {
          rows = rows.filter(r => r.source_record_id === params[0]);
        } else if (upper.includes("SUBJECT_PSEUDONYM = $1") || upper.includes("SUBJECT_PSEUDONYM=$1")) {
          rows = rows.filter(r => r.subject_pseudonym === params[0]);
        }
      }
      if (!byRecord && params.length >= 3 && upper.includes("START_AT >= $2") && upper.includes("END_AT <= $3")) {
        const pStart = new Date(params[1] as string | Date).getTime();
        const pEnd = new Date(params[2] as string | Date).getTime();
        rows = rows.filter(r => new Date(r.start_at).getTime() >= pStart && new Date(r.end_at).getTime() <= pEnd);
      }
      if (upper.includes("COUNT(")) {
        return { rows: [{ count: rows.length }], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Ingest Receipt Insert
    if (upper.includes("INSERT INTO INGEST_RECEIPT")) {
      const [id, tId, connId, batchId, accepted, duplicate, rejected, conflicted] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant receipt write rejected");
      }
      const receipt = {
        id,
        tenant_id: tId,
        connection_id: connId,
        batch_id: batchId,
        accepted,
        duplicate,
        rejected,
        conflicted,
        received_at: new Date().toISOString()
      };
      memDb.ingestReceipts.set(id, receipt);
      return { rows: [receipt], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Ingest Receipt Update
    if (upper.includes("UPDATE INGEST_RECEIPT")) {
      const [accepted, duplicate, conflicted, id] = params;
      const existing = memDb.ingestReceipts.get(id);
      if (existing && (!this.tenantContext || existing.tenant_id === this.tenantContext)) {
        existing.accepted = accepted;
        existing.duplicate = duplicate;
        existing.conflicted = conflicted;
        return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Ingest Receipt Select
    if (upper.includes("FROM INGEST_RECEIPT")) {
      let rows = Array.from(memDb.ingestReceipts.values()).filter(r => r.tenant_id === this.tenantContext);
      if (params.length > 0 && (upper.includes("ID = $1") || upper.includes("ID=$1"))) {
        rows = rows.filter(r => r.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Watermark Update/Insert
    if (upper.includes("WATERMARK")) {
      return { rows: [], rowCount: 1, command: "UPSERT", oid: 0, fields: [] };
    }

    // -------------------------------------------------------------
    // Phase 3 Deterministic Measurement & Privacy Release Handlers
    // -------------------------------------------------------------

    // Metric Definition Insert
    if (upper.includes("INSERT INTO METRIC_DEFINITION")) {
      const [metricId, version, tId, definition, hash, status, approvedBy] = params;
      const key = `${metricId}:${version}`;
      const def = {
        metric_id: metricId,
        version,
        tenant_id: tId || null,
        definition,
        definition_hash: hash,
        status,
        approved_by: approvedBy || null,
        approved_at: new Date().toISOString()
      };
      memDb.metricDefinitions.set(key, def);
      return { rows: [def], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Metric Definition Select
    if (upper.includes("FROM METRIC_DEFINITION")) {
      const seen = new Set<string>();
      let rows = Array.from(memDb.metricDefinitions.values()).filter(d => {
        const k = `${d.metric_id}:${d.version}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      if (params.length >= 2) {
        rows = rows.filter(d => d.metric_id === params[0] && d.version === params[1]);
      } else if (params.length === 1) {
        rows = rows.filter(d => d.metric_id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Metric Snapshot Insert
    if (upper.includes("INSERT INTO METRIC_SNAPSHOT")) {
      const [id, tId, metricId, version, cohortRef, pStart, pEnd, cutoff, codeDigest, memVer, val, quality, count, lineage] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant metric_snapshot write rejected");
      }
      const snap = {
        id,
        tenant_id: tId,
        metric_id: metricId,
        metric_version: version,
        cohort_ref: cohortRef,
        period_start: pStart,
        period_end: pEnd,
        source_cutoff: cutoff,
        code_digest: codeDigest,
        membership_version: memVer,
        value: val,
        quality,
        contributor_count: count,
        lineage,
        computed_at: new Date().toISOString()
      };
      memDb.metricSnapshots.set(id, snap);
      return { rows: [snap], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Metric Snapshot Select
    if (upper.includes("FROM METRIC_SNAPSHOT")) {
      if (this.workerMode) {
        return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
      }
      let rows = Array.from(memDb.metricSnapshots.values()).filter(s => s.tenant_id === this.tenantContext);
      if (params.length > 0) {
        rows = rows.filter(s => s.id === params[0] || (params.length >= 3 && s.metric_id === params[0] && s.cohort_ref === params[1]));
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Metric Snapshot Update / Invalidation
    if (upper.includes("UPDATE METRIC_SNAPSHOT") && upper.includes("IS_STALE = TRUE")) {
      let count = 0;
      for (const snap of memDb.metricSnapshots.values()) {
        if (snap.tenant_id === this.tenantContext) {
          if (params.length >= 3) {
            const pStart = new Date(params[1]).getTime();
            const pEnd = new Date(params[2]).getTime();
            const snapStart = new Date(snap.period_start || 0).getTime();
            const snapEnd = new Date(snap.period_end || 0).getTime();
            if (snapStart <= pEnd && snapEnd >= pStart) {
              snap.is_stale = true;
              count++;
            }
          } else {
            snap.is_stale = true;
            count++;
          }
        }
      }
      return { rows: [], rowCount: count, command: "UPDATE", oid: 0, fields: [] };
    }

    // Identity Map Insert
    if (upper.includes("INSERT INTO IDENTITY_MAP")) {
      const [id, tId, connId, sourceRef, pseudonym] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant identity_map write rejected");
      }
      const key = `${tId}:${connId}:${sourceRef}`;
      if (memDb.identityMaps.has(key)) {
        return { rows: [], rowCount: 0, command: "INSERT", oid: 0, fields: [] };
      }
      const rec = {
        id,
        tenant_id: tId,
        connection_id: connId,
        source_subject_ref: sourceRef,
        subject_pseudonym: pseudonym,
        created_at: new Date().toISOString()
      };
      memDb.identityMaps.set(key, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Identity Map Select
    if (upper.includes("DELETE FROM IDENTITY_MAP")) {
      const [tenantId, subjectPseudonym] = params;
      let deleted = 0;
      for (const [key, mapping] of memDb.identityMaps.entries()) {
        if (mapping.tenant_id === this.tenantContext && mapping.tenant_id === tenantId && mapping.subject_pseudonym === subjectPseudonym) {
          memDb.identityMaps.delete(key);
          deleted++;
        }
      }
      return { rows: [], rowCount: deleted, command: "DELETE", oid: 0, fields: [] };
    }

    // Identity Map Select
    if (upper.includes("FROM IDENTITY_MAP")) {
      if (this.workerMode) {
        return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
      }
      let rows = Array.from(memDb.identityMaps.values()).filter(m => m.tenant_id === this.tenantContext);
      if (params.length > 0 && upper.includes("SUBJECT_PSEUDONYM = $1")) {
        rows = rows.filter(m => m.subject_pseudonym === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Privacy Decision Insert
    if (upper.includes("INSERT INTO PRIVACY_DECISION")) {
      let outcome = "RELEASED";
      let reasonCode = "APPROVED";
      let policyVersion = "v1.0";
      if (upper.includes("'SUPPRESSED'")) {
        outcome = "SUPPRESSED";
        reasonCode = params[3] || "SUPPRESSED";
      } else if (params.length >= 6) {
        outcome = params[3];
        reasonCode = params[4];
        policyVersion = params[5];
      }
      const [id, tId, queryHash] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant privacy_decision write rejected");
      }
      const decision = {
        id,
        tenant_id: tId,
        semantic_query_hash: queryHash,
        outcome,
        reason_code: reasonCode,
        policy_version: policyVersion,
        decided_at: new Date().toISOString()
      };
      memDb.privacyDecisions.set(id, decision);
      return { rows: [decision], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Privacy Release Insert
    if (upper.includes("INSERT INTO PRIVACY_RELEASE")) {
      const [id, tId, decId, snapId, metricId, version, releaseClass, status, planeParam] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant privacy_release write rejected");
      }
      const release = {
        id,
        tenant_id: tId,
        decision_id: decId,
        snapshot_id: snapId,
        metric_id: metricId,
        metric_version: version,
        release_class: releaseClass,
        status: status || "RELEASED",
        plane: planeParam || (upper.includes("'B'") ? "B" : "A"),
        superseded_by: null,
        released_at: new Date().toISOString()
      };
      memDb.privacyReleases.set(id, release);
      return { rows: [release], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Privacy Release Update status
    if (upper.includes("UPDATE PRIVACY_RELEASE SET STATUS")) {
      const status = params.length >= 2
        ? params[0]
        : (upper.includes("'STALE'") ? "STALE" : upper.includes("'SUPERSEDED'") ? "SUPERSEDED" : "RELEASED");
      const releaseId = params.length >= 2 ? params[1] : params[0];
      const r = memDb.privacyReleases.get(releaseId);
      if (r && r.tenant_id === this.tenantContext) {
        if (upper.includes("AND STATUS = 'RELEASED'") && r.status !== "RELEASED") {
          return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
        }
        r.status = status;
        return { rows: [r], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Privacy Decision + Release join (idempotent query hash check)
    if (upper.includes("FROM PRIVACY_DECISION") && upper.includes("PRIVACY_RELEASE")) {
      const tId = params[0] || this.tenantContext;
      const queryHash = params[1];
      const matchingDec = Array.from(memDb.privacyDecisions.values()).find(
        d => (d.tenant_id === tId || !tId) && d.semantic_query_hash === queryHash && (d.outcome === "RELEASED" || d.outcome === "APPROVED")
      );
      if (matchingDec) {
        const matchingRel = Array.from(memDb.privacyReleases.values()).find(
          r => r.decision_id === matchingDec.id && r.status === "RELEASED"
        );
        if (matchingRel) {
          return { rows: [{ id: matchingRel.id, status: matchingRel.status }], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
        }
      }
      return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
    }

    // Privacy Decision Select
    if (upper.includes("FROM PRIVACY_DECISION")) {
      if (this.workerMode) {
        return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
      }
      let rows = Array.from(memDb.privacyDecisions.values()).filter(d => d.tenant_id === this.tenantContext);
      if (params.length > 0 && !upper.includes("TENANT_ID = $1") && !upper.includes("TENANT_ID=$1")) {
        rows = rows.filter(d => d.id === params[0] || d.semantic_query_hash === params[0]);
      }
      if (upper.includes("ORDER BY DECIDED_AT DESC")) {
        rows.reverse();
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Privacy Release Select
    if (upper.includes("FROM PRIVACY_RELEASE") && !upper.includes("JOIN RELEASED_ARTIFACT")) {
      if (this.workerMode) {
        return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
      }
      let rows = Array.from(memDb.privacyReleases.values()).filter(r => r.tenant_id === this.tenantContext);
      if (params.length > 0) {
        rows = rows.filter(r => r.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Released Artifact Insert
    if (upper.includes("INSERT INTO RELEASED_ARTIFACT")) {
      let releaseId: any, tId: any, metricId: any, version: any, val: any, unit: any, pStart: any, pEnd: any, quality: any, interpretation: any, status: any, artifactHash: any, plane: any;
      let cohortRef: any;
      if (params.length === 10 || params.length === 11) {
        [releaseId, tId, metricId, version, val, pStart, pEnd, quality, interpretation, artifactHash, cohortRef] = params;
        unit = "percent";
        status = "RELEASED";
        plane = "A";
      } else {
        [releaseId, tId, metricId, version, val, unit, pStart, pEnd, quality, interpretation, status, artifactHash, plane, cohortRef] = params;
      }
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant released_artifact write rejected");
      }
      const artifact = {
        release_id: releaseId,
        tenant_id: tId,
        metric_id: metricId,
        metric_version: version,
        value: val,
        unit: unit || "percent",
        period_start: pStart,
        period_end: pEnd,
        quality,
        interpretation,
        status: status || "RELEASED",
        artifact_hash: artifactHash,
        cohort_ref: cohortRef ?? null,
        plane: plane || (upper.includes("'B'") ? "B" : "A")
      };
      memDb.releasedArtifacts.set(releaseId, artifact);
      return { rows: [artifact], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Released Artifact Update (e.g. SUPERSEDED during recalculation)
    if (upper.includes("UPDATE RELEASED_ARTIFACT SET STATUS =")) {
      const [status, releaseId] = params;
      const artifact = memDb.releasedArtifacts.get(releaseId);
      if (artifact && (!this.tenantContext || artifact.tenant_id === this.tenantContext)) {
        artifact.status = status;
        return { rows: [artifact], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Released Artifact Select (single read path: joins with privacy_release)
    if (upper.includes("FROM RELEASED_ARTIFACT")) {
      if (upper.includes("PERIOD_START <= $3") && upper.includes("PERIOD_END >= $2")) {
        const [tId, spanStart, spanEnd] = params;
        const sStart = new Date(spanStart).getTime();
        const sEnd = new Date(spanEnd).getTime();
        const rows = Array.from(memDb.releasedArtifacts.values()).filter(
          a => a.tenant_id === (tId || this.tenantContext) &&
            new Date(a.period_start).getTime() <= sEnd &&
            new Date(a.period_end).getTime() >= sStart
        );
        return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
      }
      if (params.length === 0) {
        const rows = Array.from(memDb.releasedArtifacts.values()).filter(a => a.tenant_id === this.tenantContext);
        return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
      }
      const releaseId = params[0];
      const a = memDb.releasedArtifacts.get(releaseId);
      if (a && a.tenant_id === this.tenantContext) {
        const r = memDb.privacyReleases.get(releaseId);
        const combined = {
          ...a,
          rstatus: r ? r.status : a.status,
          plane: (r && r.plane) || a.plane || "A"
        };
        return { rows: [combined], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
    }

    // Disclosure Ledger Insert
    if (upper.includes("INSERT INTO DISCLOSURE_LEDGER")) {
      const [tId, metricId, wStart, wEnd, hash, members, releaseId, contributorSet] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant disclosure_ledger write rejected");
      }
      const entry = {
        id: memDb.disclosureLedger.length + 1,
        tenant_id: tId,
        metric_id: metricId,
        window_start: wStart,
        window_end: wEnd,
        cohort_set_hash: hash,
        cohort_members: typeof members === "string" ? members : JSON.stringify(members),
        release_id: releaseId,
        contributor_set: contributorSet ?? null
      };
      memDb.disclosureLedger.push(entry);
      return { rows: [entry], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Disclosure Ledger Select
    if (upper.includes("FROM DISCLOSURE_LEDGER")) {
      if (this.workerMode) {
        return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
      }
      let rows = memDb.disclosureLedger.filter(d => d.tenant_id === this.tenantContext);
      if (params.length >= 2) {
        rows = rows.filter(d => d.metric_id === params[1]);
      } else if (params.length === 1) {
        rows = rows.filter(d => d.metric_id === params[0] || d.tenant_id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // ==========================================
    // Phase 4: Risk Control & Verification Handlers
    // ==========================================

    // Hazard Insert
    if (upper.includes("INSERT INTO HAZARD")) {
      const [id, tId, title, ownerId, releaseId, disposition, version] = params;
      const rec = {
        id,
        tenant_id: tId,
        title,
        owner_principal_id: ownerId,
        originating_release_id: releaseId,
        disposition: disposition || "OPEN",
        version: version || 1,
        disposition_rationale: null,
        residual_risk: null,
        review_date: null,
        created_at: new Date().toISOString()
      };
      memDb.hazards.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Hazard Update
    if (upper.includes("UPDATE HAZARD")) {
      if (upper.includes("DISPOSITION")) {
        if (this.writePlane !== "A") {
          throw new AppError("FORBIDDEN", "assurance state may only be written by plane A commands");
        }
        let disposition: string, hId: string;
        if (upper.includes("SET DISPOSITION = $1") && params.length >= 5) {
          const [nextDisposition, rationale, residualRisk, reviewDate, hazardId, tenantId] = params;
          disposition = nextDisposition;
          hId = hazardId;
          const rec = memDb.hazards.get(hId);
          if (rec && rec.tenant_id === (tenantId || this.tenantContext)) {
            rec.disposition = disposition;
            rec.disposition_rationale = rationale;
            rec.residual_risk = residualRisk;
            rec.review_date = reviewDate;
            rec.last_write_plane = this.writePlane;
            rec.version += 1;
            return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
          }
          return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
        }
        if (params.length === 2) {
          [disposition, hId] = params;
        } else {
          hId = params[0];
          disposition = upper.includes("'CONTROLLED'") ? "CONTROLLED" : upper.includes("'VERIFIED_CLOSURE'") ? "VERIFIED_CLOSURE" : "OPEN";
        }
        const rec = memDb.hazards.get(hId);
        if (rec && rec.tenant_id === this.tenantContext) {
          rec.disposition = disposition;
          rec.last_write_plane = this.writePlane;
          rec.version += 1;
          return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
        }
      }
    }

    // Hazard Select
    if (upper.includes("FROM HAZARD")) {
      let rows = Array.from(memDb.hazards.values()).filter(h => h.tenant_id === this.tenantContext);
      // Only narrow by $1 when the SQL filters on id / originating_release_id; "WHERE tenant_id = $1" (the list query)
      // would otherwise compare a tenant id against hazard ids and always return []
      if (params.length > 0 && /\b(ID|ORIGINATING_RELEASE_ID)\s*=\s*\$1/.test(upper)) {
        rows = rows.filter(h => h.id === params[0] || h.originating_release_id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Cause Insert
    if (upper.includes("INSERT INTO CAUSE")) {
      let id: string, tId: string, hId: string, statement: string, status: any, reviewedBy: any, reviewedAt: any, version: any;
      if (params.length === 4) {
        [id, tId, hId, statement] = params;
        status = upper.includes("'REVIEWED_ACCEPTED'") ? "REVIEWED_ACCEPTED" : upper.includes("'REVIEWED_REJECTED'") ? "REVIEWED_REJECTED" : "PROPOSED";
        version = 1;
      } else {
        [id, tId, hId, statement, status, reviewedBy, reviewedAt, version] = params;
      }
      const rec = {
        id,
        tenant_id: tId,
        hazard_id: hId,
        statement,
        status: status || (upper.includes("'REVIEWED_ACCEPTED'") ? "REVIEWED_ACCEPTED" : upper.includes("'REVIEWED_REJECTED'") ? "REVIEWED_REJECTED" : "PROPOSED"),
        reviewed_by: reviewedBy || null,
        reviewed_at: reviewedAt || null,
        version: version || 1,
        created_at: new Date().toISOString()
      };
      memDb.causes.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Cause Update
    if (upper.includes("UPDATE CAUSE")) {
      const [status, reviewedBy, reviewedAt, cId, hazardId, tId] = params;
      const expectedTenant = tId || this.tenantContext;
      const rec = memDb.causes.get(cId);
      if (
        rec &&
        rec.tenant_id === expectedTenant &&
        (!hazardId || rec.hazard_id === hazardId)
      ) {
        rec.status = status;
        rec.reviewed_by = reviewedBy;
        rec.reviewed_at = reviewedAt;
        rec.version += 1;
        return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Cause Select
    if (upper.includes("FROM CAUSE")) {
      let rows = Array.from(memDb.causes.values()).filter(c => c.tenant_id === this.tenantContext);
      // Narrow by $1 only when the SQL filters on id / hazard_id (a tenant-wide "WHERE tenant_id = $1" must keep every row)
      if (params.length > 0 && /\b(ID|HAZARD_ID)\s*=\s*\$1/.test(upper)) {
        rows = rows.filter(c => c.hazard_id === params[0] || c.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Intervention Insert
    if (upper.includes("INSERT INTO INTERVENTION")) {
      let id: string, tId: string, hId: string, cId: string, state: string, version: any, scope: string, objective: string, ownerId: string, dueDate: string, vPlan: any, mHash: string;
      if (params.length <= 10) {
        [id, tId, hId, cId, scope, objective, ownerId, dueDate, vPlan, mHash] = params;
        state = upper.includes("'IMPLEMENTED'") ? "IMPLEMENTED" : upper.includes("'CLOSED'") ? "CLOSED" : upper.includes("'APPROVED'") ? "APPROVED" : "PROPOSED";
        version = 1;
      } else {
        [id, tId, hId, cId, state, version, scope, objective, ownerId, dueDate, vPlan, mHash] = params;
      }
      const rec = {
        id,
        tenant_id: tId,
        hazard_id: hId,
        cause_id: cId,
        state: state || (upper.includes("'IMPLEMENTED'") ? "IMPLEMENTED" : upper.includes("'CLOSED'") ? "CLOSED" : "PROPOSED"),
        version: Number(version) || 1,
        scope,
        objective,
        owner_principal_id: ownerId,
        due_date: dueDate,
        verification_plan: typeof vPlan === "string" ? JSON.parse(vPlan) : vPlan,
        material_hash: mHash,
        created_at: new Date().toISOString()
      };
      memDb.interventions.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Intervention Update
    if (upper.includes("UPDATE INTERVENTION")) {
      if (upper.includes("STATE =") && !upper.includes("SCOPE =")) {
        // e.g. UPDATE intervention SET state = $1 WHERE id = $2 or UPDATE intervention SET state = 'CLOSED' WHERE id = $1
        if (this.writePlane !== "A") {
          throw new AppError("FORBIDDEN", "assurance state may only be written by plane A commands");
        }
        let newState: string, iId: string;
        if (params.length === 2) {
          [newState, iId] = params;
        } else {
          iId = params[0];
          newState = upper.includes("'CLOSED'") ? "CLOSED" : upper.includes("'IMPLEMENTED'") ? "IMPLEMENTED" : "PROPOSED";
        }
        const rec = memDb.interventions.get(iId);
        if (rec && rec.tenant_id === this.tenantContext) {
          rec.state = newState;
          return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
        }
      } else if (upper.includes("SCOPE =")) {
        if (params.length === 3) {
          const [scope, mHash, iId] = params;
          const rec = memDb.interventions.get(iId);
          if (rec && rec.tenant_id === this.tenantContext) {
            rec.scope = scope;
            rec.material_hash = mHash;
            rec.version += 1;
            rec.state = "APPROVAL_REQUIRED";
            return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
          }
        } else {
          const [scope, objective, dueDate, vPlan, mHash, state, iId] = params;
          const rec = memDb.interventions.get(iId);
          if (rec && rec.tenant_id === this.tenantContext) {
            rec.scope = scope;
            rec.objective = objective;
            rec.due_date = dueDate;
            rec.verification_plan = typeof vPlan === "string" ? JSON.parse(vPlan) : vPlan;
            rec.material_hash = mHash;
            rec.version += 1;
            rec.state = state;
            return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
          }
        }
      }
    }

    // Intervention Select
    if (upper.includes("FROM INTERVENTION")) {
      let rows = Array.from(memDb.interventions.values()).filter(i => i.tenant_id === this.tenantContext);
      if (params.length > 0 && /\b(ID|HAZARD_ID)\s*=\s*\$1/.test(upper)) {
        rows = rows.filter(i => i.id === params[0] || i.hazard_id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Approval Insert
    if (upper.includes("INSERT INTO APPROVAL")) {
      const [id, tId, iId, appVersion, appMHash, approverId, authRef, policy] = params;
      const rec = {
        id,
        tenant_id: tId,
        intervention_id: iId,
        approved_version: appVersion,
        approved_material_hash: appMHash,
        approver_principal_id: approverId,
        authority_ref: authRef,
        policy_resolution: typeof policy === "string" ? JSON.parse(policy) : policy,
        expires_at: null,
        revoked_at: null,
        approved_at: new Date().toISOString()
      };
      memDb.approvals.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Approval Select
    if (upper.includes("FROM APPROVAL")) {
      let rows = Array.from(memDb.approvals.values()).filter(a => a.tenant_id === this.tenantContext);
      if (params.length > 0) {
        rows = rows.filter(a => a.intervention_id === params[0] || a.id === params[0]);
      }
      if (params.length >= 2 && (upper.includes("APPROVED_VERSION = $2") || upper.includes("APPROVED_VERSION=$2"))) {
        rows = rows.filter(a => a.approved_version === Number(params[1]));
      }
      if (params.length >= 3 && (upper.includes("APPROVED_MATERIAL_HASH = $3") || upper.includes("APPROVED_MATERIAL_HASH=$3"))) {
        rows = rows.filter(a => a.approved_material_hash === params[2]);
      }
      // Sort newest first
      rows.sort((a, b) => new Date(b.approved_at).getTime() - new Date(a.approved_at).getTime());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Implementation Receipt Insert
    if (upper.includes("INSERT INTO IMPLEMENTATION_RECEIPT")) {
      const [id, tId, iId, iVersion, kind, recBy, completedOn, evRefs] = params;
      const rec = {
        id,
        tenant_id: tId,
        intervention_id: iId,
        intervention_version: iVersion,
        kind,
        recorded_by: recBy,
        completed_on: completedOn,
        evidence_refs: typeof evRefs === "string" ? JSON.parse(evRefs) : evRefs,
        recorded_at: new Date().toISOString()
      };
      memDb.implementationReceipts.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Implementation Receipt Select
    if (upper.includes("FROM IMPLEMENTATION_RECEIPT")) {
      let rows = Array.from(memDb.implementationReceipts.values()).filter(r => r.tenant_id === this.tenantContext);
      if (params.length > 0) {
        rows = rows.filter(r => r.intervention_id === params[0] || r.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Evaluation Insert
    if (upper.includes("INSERT INTO EVALUATION")) {
      const [id, tId, iId, plan, baseRelId, postRelId, adjRelIds, seriesBreak, outcome, reviewerId, residualRisk, concludedAt] = params;
      const rec = {
        id,
        tenant_id: tId,
        intervention_id: iId,
        plan: typeof plan === "string" ? JSON.parse(plan) : plan,
        baseline_release_id: baseRelId || null,
        post_release_id: postRelId || null,
        adjacent_release_ids: typeof adjRelIds === "string" ? JSON.parse(adjRelIds) : (adjRelIds || []),
        series_break: Boolean(seriesBreak),
        outcome: outcome || null,
        reviewer_id: reviewerId || null,
        residual_risk: residualRisk || null,
        concluded_at: concludedAt || null,
        created_at: new Date().toISOString()
      };
      memDb.evaluations.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Evaluation Update
    if (upper.includes("UPDATE EVALUATION")) {
      if (this.writePlane !== "A") {
        throw new AppError("FORBIDDEN", "assurance state may only be written by plane A commands");
      }
      if (upper.includes("POST_RELEASE_ID") && params.length >= 6) {
        const [outcome, reviewerId, residualRisk, postReleaseId, concludedAt, eId] = params;
        const rec = memDb.evaluations.get(eId);
        if (rec && rec.tenant_id === this.tenantContext) {
          rec.outcome = outcome;
          rec.reviewer_id = reviewerId;
          rec.residual_risk = residualRisk;
          if (postReleaseId !== undefined) rec.post_release_id = postReleaseId;
          rec.concluded_at = concludedAt;
          if (params[6] !== undefined) rec.adjacent_post_release_ids = JSON.parse(params[6]);
          return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
        }
      } else {
        const [outcome, reviewerId, residualRisk, concludedAt, eId] = params;
        const rec = memDb.evaluations.get(eId);
        if (rec && rec.tenant_id === this.tenantContext) {
          rec.outcome = outcome;
          rec.reviewer_id = reviewerId;
          rec.residual_risk = residualRisk;
          rec.concluded_at = concludedAt;
          return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
        }
      }
    }

    // Evaluation Select
    if (upper.includes("FROM EVALUATION")) {
      let rows = Array.from(memDb.evaluations.values()).filter(e => e.tenant_id === this.tenantContext);
      if (params.length > 0) {
        rows = rows.filter(e => e.intervention_id === params[0] || e.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // -------------------------------------------------------------
    // Phase 5 Governance, Policy Packs, Evidence & Rights Handlers
    // -------------------------------------------------------------

    // Policy Pack Insert (global catalog; columns as in 0051_governance_evidence.sql)
    if (upper.includes("INSERT INTO POLICY_PACK")) {
      const [id, packKey, version, kind, effFrom, effTo, status, sourceRefs, reviewer, reviewDate, content, contentHash] = params;
      const key = `${packKey}:${version}`;
      if (memDb.policyPacks.has(key)) {
        throw new Error("duplicate key value violates unique constraint policy_pack_pack_key_version_key");
      }
      const rec = {
        id,
        pack_key: packKey,
        version: Number(version),
        kind,
        effective_from: effFrom,
        effective_to: effTo ?? null,
        status,
        source_refs: typeof sourceRefs === "string" ? JSON.parse(sourceRefs) : sourceRefs,
        accountable_reviewer: reviewer,
        review_date: reviewDate,
        content: typeof content === "string" ? JSON.parse(content) : content,
        content_hash: contentHash
      };
      memDb.policyPacks.set(key, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Policy Pack close-out of an open-ended predecessor
    if (upper.includes("UPDATE POLICY_PACK SET EFFECTIVE_TO")) {
      const [effectiveTo, packKey, version] = params;
      const rec = memDb.policyPacks.get(`${packKey}:${version}`);
      if (rec) rec.effective_to = effectiveTo;
      return { rows: rec ? [rec] : [], rowCount: rec ? 1 : 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Policy Pack Select (global catalog; columns as in 0051_governance_evidence.sql)
    if (upper.includes("FROM POLICY_PACK")) {
      let rows = Array.from(memDb.policyPacks.values());
      if (params.length >= 1) rows = rows.filter(p => p.pack_key === params[0]);
      if (params.length >= 2) rows = rows.filter(p => p.version === Number(params[1]));
      if (upper.includes("STATUS = 'APPROVED'")) rows = rows.filter(p => p.status === "APPROVED");
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Tenant Policy Binding Insert
    if (upper.includes("INSERT INTO TENANT_POLICY_BINDING")) {
      const [tId, packKey, packVersion, appliesTo, boundFrom, boundTo] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant binding write rejected");
      }
      const rec = {
        tenant_id: tId,
        pack_key: packKey,
        pack_version: Number(packVersion),
        applies_to: typeof appliesTo === "string" ? JSON.parse(appliesTo) : (appliesTo ?? {}),
        bound_from: boundFrom,
        bound_to: boundTo ?? null
      };
      memDb.tenantPolicyBindings.push(rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Tenant Policy Binding Select
    if (upper.includes("FROM TENANT_POLICY_BINDING")) {
      const rows = memDb.tenantPolicyBindings.filter(b => b.tenant_id === this.tenantContext);
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Decision Envelope Insert
    if (upper.includes("INSERT INTO DECISION_ENVELOPE")) {
      const [id, tId, controlId, feature, permitted, gates, derivedFromPacks, evaluatedAt, details] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant decision_envelope write rejected");
      }
      const rec = {
        id,
        tenant_id: tId,
        control_id: controlId || null,
        feature,
        permitted: Boolean(permitted),
        gates: typeof gates === "string" ? JSON.parse(gates) : gates,
        derived_from_packs: typeof derivedFromPacks === "string" ? JSON.parse(derivedFromPacks) : derivedFromPacks,
        evaluated_at: evaluatedAt,
        details: typeof details === "string" ? JSON.parse(details) : details
      };
      memDb.decisionEnvelopes.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Decision Envelope Select
    if (upper.includes("FROM DECISION_ENVELOPE")) {
      let rows = Array.from(memDb.decisionEnvelopes.values()).filter(d => d.tenant_id === this.tenantContext);
      if (params.length > 0) {
        rows = rows.filter(d => d.id === params[0] || d.control_id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Evidence Package Insert (columns as in 0051_governance_evidence.sql)
    if (upper.includes("INSERT INTO EVIDENCE_PACKAGE")) {
      const [id, tId, scope, cutoff, issuer, classification, manifestHash, supersedesId, supersededById, issuedAt] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant evidence_package write rejected");
      }
      const rec = {
        id,
        tenant_id: tId,
        scope: typeof scope === "string" ? JSON.parse(scope) : scope,
        cutoff,
        issuer_principal_id: issuer,
        classification,
        manifest_hash: manifestHash,
        supersedes_id: supersedesId ?? null,
        superseded_by_id: supersededById ?? null,
        state: "ISSUED",
        issued_at: issuedAt || new Date().toISOString()
      };
      memDb.evidencePackages.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Evidence Package Update: supersession (issue) and correction impact
    if (upper.includes("UPDATE EVIDENCE_PACKAGE")) {
      let id: string;
      let apply: (rec: any) => void;
      if (upper.includes("SUPERSEDED_BY_ID = $1")) {
        // SET state = 'SUPERSEDED', superseded_by_id = $1 WHERE id = $2
        id = params[1];
        apply = rec => { rec.state = "SUPERSEDED"; rec.superseded_by_id = params[0]; };
      } else {
        // SET state = $1 WHERE id = $2
        id = params[1];
        apply = rec => { rec.state = params[0]; };
      }
      const rec = memDb.evidencePackages.get(id);
      if (rec && rec.tenant_id === this.tenantContext) {
        apply(rec);
        return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Evidence Package Select
    if (upper.includes("FROM EVIDENCE_PACKAGE")) {
      let rows = Array.from(memDb.evidencePackages.values()).filter(p => p.tenant_id === this.tenantContext);
      if (/WHERE ID = \$1/.test(upper)) {
        rows = rows.filter(p => p.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Evidence Item Insert: no tenant_id column; visible only through a package of the current tenant
    // (mirrors policy evidence_item_via_package in 0061_phase6_hardening.sql)
    if (upper.includes("INSERT INTO EVIDENCE_ITEM")) {
      const [packageId, itemType, itemId, itemVersion, sha256, objectKey] = params;
      const pkg = memDb.evidencePackages.get(packageId);
      if (!pkg || pkg.tenant_id !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: evidence_item must belong to a package of the current tenant");
      }
      const rec = { package_id: packageId, item_type: itemType, item_id: itemId, item_version: Number(itemVersion), sha256, object_key: objectKey };
      memDb.evidenceItems.push(rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Evidence Item Select
    if (upper.includes("FROM EVIDENCE_ITEM")) {
      let rows = memDb.evidenceItems.filter(i => memDb.evidencePackages.get(i.package_id)?.tenant_id === this.tenantContext);
      if (params.length > 0) {
        rows = rows.filter(i => i.package_id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Correction Insert
    if (upper.includes("INSERT INTO CORRECTION")) {
      const [id, tId, connId, sourceRecordId, revision, affStart, affEnd, releases, packages, recordedBy, recordedAt] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant correction write rejected");
      }
      const rec = {
        id,
        tenant_id: tId,
        connection_id: connId,
        source_record_id: sourceRecordId,
        revision,
        affected_start: affStart,
        affected_end: affEnd,
        impacted_releases: typeof releases === "string" ? JSON.parse(releases) : releases,
        impacted_packages: typeof packages === "string" ? JSON.parse(packages) : packages,
        status: "STALE_MARKED",
        recorded_by: recordedBy,
        recorded_at: recordedAt,
        acknowledged_by: null,
        acknowledged_at: null,
        reviewer_notes: null
      };
      memDb.corrections.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Correction acknowledgement
    if (upper.includes("UPDATE CORRECTION")) {
      const [status, by, at, notes, id] = params;
      const rec = memDb.corrections.get(id);
      if (rec && rec.tenant_id === this.tenantContext) {
        Object.assign(rec, { status, acknowledged_by: by, acknowledged_at: at, reviewer_notes: notes });
        return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Correction Select
    if (/\bFROM\s+CORRECTION\b/.test(upper)) {
      let rows = Array.from(memDb.corrections.values()).filter(c => c.tenant_id === this.tenantContext);
      if (params.length > 0) rows = rows.filter(c => c.id === params[0]);
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Rights Request Insert
    if (upper.includes("INSERT INTO RIGHTS_REQUEST")) {
      const [id, tId, subjectRef, status, delCount, heldCount, reqAt, compAt] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant rights_request write rejected");
      }
      const rec = {
        id,
        tenant_id: tId,
        subject_ref: subjectRef,
        status: status || "COMPLETED",
        deleted_count: Number(delCount),
        held_exceptions: Number(heldCount),
        requested_at: reqAt || new Date().toISOString(),
        completed_at: compAt || new Date().toISOString()
      };
      memDb.rightsRequests.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Rights Request Select
    if (upper.includes("FROM RIGHTS_REQUEST")) {
      const rows = Array.from(memDb.rightsRequests.values()).filter(r => r.tenant_id === this.tenantContext);
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // -------------------------------------------------------------
    // Phase 6 Bounded AI & Safe Action Execution Handlers
    // -------------------------------------------------------------

    // AI Use Case Insert
    if (upper.includes("INSERT INTO AI_USE_CASE")) {
      const [key, version, purpose, allowedInputs, outputSchemaRef, promptVersion, modelRef, providerRegion, maxSteps, maxInputTokens, maxOutputTokens, timeoutMs, monthlyBudget, enabled, evalThresholds] = params;
      const rec = {
        key,
        version: Number(version),
        purpose,
        allowed_inputs: typeof allowedInputs === "string" ? JSON.parse(allowedInputs) : allowedInputs,
        output_schema_ref: outputSchemaRef,
        prompt_version: promptVersion,
        model_ref: modelRef,
        provider_region: providerRegion,
        max_steps: Number(maxSteps),
        max_input_tokens: Number(maxInputTokens),
        max_output_tokens: Number(maxOutputTokens),
        timeout_ms: Number(timeoutMs),
        monthly_budget_minor: Number(monthlyBudget),
        enabled: Boolean(enabled),
        eval_thresholds: typeof evalThresholds === "string" ? JSON.parse(evalThresholds) : evalThresholds
      };
      memDb.aiUseCases.set(`${key}:${version}`, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // AI Use Case Update (budget adjustment for tests / ops)
    if (upper.includes("UPDATE AI_USE_CASE")) {
      const [budgetMinor, key, version] = params;
      const rec = memDb.aiUseCases.get(`${key}:${version ?? 1}`);
      if (rec) {
        rec.monthly_budget_minor = Number(budgetMinor);
        return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // AI Use Case Select
    if (upper.includes("FROM AI_USE_CASE")) {
      let rows = Array.from(memDb.aiUseCases.values());
      if (params.length > 0) {
        rows = rows.filter(u => u.key === params[0]);
      }
      if (upper.includes("ENABLED = TRUE")) {
        rows = rows.filter(u => u.enabled);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // AI Kill Switch Upsert
    if (upper.includes("INSERT INTO AI_KILL_SWITCH")) {
      const [scope, active, changedBy, changedAt, reason, expiresAt] = params;
      const rec = {
        scope,
        active: Boolean(active),
        changed_by: changedBy || null,
        changed_at: changedAt || new Date().toISOString(),
        reason: reason ?? null,
        expires_at: expiresAt ?? null
      };
      memDb.aiKillSwitches.set(scope, rec);
      return { rows: [rec], rowCount: 1, command: "UPSERT", oid: 0, fields: [] };
    }

    // AI Kill Switch Select
    if (upper.includes("FROM AI_KILL_SWITCH")) {
      if (params.length > 0) {
        const item = memDb.aiKillSwitches.get(params[0]);
        const rows = item ? [item] : [];
        return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
      }
      const rows = Array.from(memDb.aiKillSwitches.values());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // AI Run Insert
    if (upper.includes("INSERT INTO AI_RUN")) {
      const [id, tId, ucKey, ucVer, actorId, ctxRefs, output, status, valReport, modelRef, promptVer, tokIn, tokOut, costMinor, createdAt] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant ai_run write rejected");
      }
      const rec = {
        id,
        tenant_id: tId,
        use_case_key: ucKey,
        use_case_version: Number(ucVer),
        actor_id: actorId,
        context_refs: typeof ctxRefs === "string" ? JSON.parse(ctxRefs) : ctxRefs,
        output: output ? (typeof output === "string" ? JSON.parse(output) : output) : null,
        status,
        validator_report: valReport ? (typeof valReport === "string" ? JSON.parse(valReport) : valReport) : null,
        model_ref: modelRef,
        prompt_version: promptVer,
        tokens_in: Number(tokIn || 0),
        tokens_out: Number(tokOut || 0),
        cost_minor: Number(costMinor || 0),
        created_at: createdAt || new Date().toISOString()
      };
      memDb.aiRuns.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // AI Run Update
    if (upper.includes("UPDATE AI_RUN SET STATUS")) {
      const [status, runId] = params;
      const rec = memDb.aiRuns.get(runId);
      if (rec && rec.tenant_id === this.tenantContext) {
        rec.status = status;
        return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // AI Run monthly spend (budget): params = [tenantId, useCaseKey, monthStartIso]
    if (upper.includes("FROM AI_RUN") && upper.includes("SUM(COST_MINOR)")) {
      const byUseCase = upper.includes("USE_CASE_KEY = $2");
      const [ucKey, monthStart] = byUseCase ? [params[1], params[2]] : [null, params[1]];
      const spent = Array.from(memDb.aiRuns.values())
        .filter(r => r.tenant_id === this.tenantContext && (!byUseCase || r.use_case_key === ucKey) && r.created_at >= monthStart)
        .reduce((acc, r) => acc + Number(r.cost_minor || 0), 0);
      return { rows: [{ spent }], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
    }

    // AI Run Select
    if (upper.includes("FROM AI_RUN")) {
      let rows = Array.from(memDb.aiRuns.values()).filter(r => r.tenant_id === this.tenantContext);
      // "WHERE tenant_id = $1" (the list query) must keep every row; only id lookups narrow
      if (params.length > 0 && /\bID\s*=\s*\$1/.test(upper)) {
        rows = rows.filter(r => r.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Tool Catalog Insert/Select
    if (upper.includes("INSERT INTO TOOL_CATALOG")) {
      const [tool, schemaRef, enabled] = params;
      const rec = { tool, schema_ref: schemaRef, enabled: Boolean(enabled) };
      memDb.toolCatalog.set(tool, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }
    if (upper.includes("FROM TOOL_CATALOG")) {
      const rows = Array.from(memDb.toolCatalog.values());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Action Attempt Insert
    if (upper.includes("INSERT INTO ACTION_ATTEMPT")) {
      const [id, tId, tool, target, paramHash, resVer, approvalRef, effectKey, createdAt] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant action_attempt write rejected");
      }
      const rec = {
        id,
        tenant_id: tId,
        tool,
        target,
        param_hash: paramHash,
        resource_version: Number(resVer),
        approval_ref: approvalRef || null,
        effect_key: effectKey,
        state: "PENDING",
        lease_owner: null,
        lease_expires_at: null,
        fencing_token: 0,
        provider_receipt: null,
        created_at: createdAt || new Date().toISOString()
      };
      memDb.actionAttempts.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Action Attempt Update
    if (upper.includes("UPDATE ACTION_ATTEMPT")) {
      if (upper.includes("SET STATE = 'LEASED'")) {
        const attemptId = params.length >= 3 ? params[2] : params[0];
        const rec = memDb.actionAttempts.get(attemptId);
        // Mirrors: state = 'PENDING' OR (state = 'LEASED' AND lease_expires_at < $5)
        const claimable = params.length < 5 || rec?.state === "PENDING" ||
          (rec?.state === "LEASED" && rec.lease_expires_at && new Date(rec.lease_expires_at) < new Date(params[4]));
        if (rec && rec.tenant_id === this.tenantContext && claimable) {
          rec.state = "LEASED";
          if (params.length >= 3) {
            rec.lease_owner = params[0];
            rec.lease_expires_at = params[1];
          }
          rec.fencing_token = Number(rec.fencing_token || 0) + 1;
          return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
        }
        return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      }

      if (upper.includes("SET STATE = 'SUCCEEDED'")) {
        const attemptId = params.length >= 3 ? params[1] : params[0];
        const rec = memDb.actionAttempts.get(attemptId);
        const tokenMatch = upper.match(/FENCING_TOKEN\s*=\s*(\d+)/);
        const expectedToken = tokenMatch ? Number(tokenMatch[1]) : (params.length >= 4 ? Number(params[3]) : null);
        if (rec && rec.tenant_id === this.tenantContext) {
          if (expectedToken !== null && Number(rec.fencing_token) !== expectedToken) {
            // Fencing token mismatch: stale worker blocked!
            return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
          }
          rec.state = "SUCCEEDED";
          if (params.length >= 3 && params[0]) {
            rec.provider_receipt = typeof params[0] === "string" ? JSON.parse(params[0]) : params[0];
          }
          return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
        }
        return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      }

      if (upper.includes("SET STATE = $1, PROVIDER_RECEIPT = $2")) {
        const [targetState, receipt, attemptId, tId, fencingToken] = params;
        const rec = memDb.actionAttempts.get(attemptId);
        if (rec && rec.tenant_id === (this.tenantContext || tId)) {
          if (Number(rec.fencing_token) !== Number(fencingToken)) {
            return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
          }
          rec.state = targetState;
          rec.provider_receipt = typeof receipt === "string" ? JSON.parse(receipt) : receipt;
          return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
        }
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Action Attempt Select
    if (upper.includes("FROM ACTION_ATTEMPT")) {
      let rows = Array.from(memDb.actionAttempts.values()).filter(a => a.tenant_id === this.tenantContext);
      if (upper.includes("COUNT(")) {
        return { rows: [{ count: rows.length }], rowCount: 1, command: "SELECT", oid: 0, fields: [] };
      }
      if (upper.includes("EFFECT_KEY = $2") && params.length >= 2) {
        rows = rows.filter(a => a.effect_key === params[1]);
      } else if (params.length > 0) {
        rows = rows.filter(a => a.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // ==========================================
    // Phase 7: Work-Design Outcomes & AI Change
    // ==========================================

    // Feature Flag Insert/Upsert
    if (upper.includes("INTO FEATURE_FLAG")) {
      const [tId, flag, enabled, changedBy, changedAt] = params;
      const key = `${tId || "platform"}:${flag}`;
      const rec = {
        tenant_id: tId || null,
        flag,
        enabled: Boolean(enabled),
        changed_by: changedBy || null,
        changed_at: changedAt || new Date().toISOString()
      };
      memDb.featureFlags.set(key, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Feature Flag Select
    if (upper.includes("FROM FEATURE_FLAG")) {
      let rows = Array.from(memDb.featureFlags.values());
      if (upper.includes("FLAG = $2") && params.length >= 2) {
        const [targetTenant, targetFlag] = params;
        rows = rows.filter(f => (f.tenant_id === targetTenant || f.tenant_id === null) && f.flag === targetFlag);
        // Order by tenant_id nulls last (tenant-specific takes priority)
        rows.sort((a) => (a.tenant_id ? -1 : 1));
      } else if (params.length > 0) {
        rows = rows.filter(f => f.tenant_id === params[0] || f.tenant_id === null);
      } else if (this.tenantContext) {
        rows = rows.filter(f => f.tenant_id === this.tenantContext || f.tenant_id === null);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Outcome Definition Insert (tenant local definitions plus shared, read-only prototypes)
    if (upper.includes("INSERT INTO OUTCOME_DEFINITION")) {
      const hasTenantId = upper.includes("ID, TENANT_ID, OUTCOME_ID");
      const hasUid = params.length >= (hasTenantId ? 14 : 13);
      const id = hasUid ? params[0] : crypto.randomUUID();
      const tenantId = hasTenantId ? params[1] : null;
      const offset = hasUid ? (hasTenantId ? 2 : 1) : 0;
      const outcomeId = params[offset + 0];
      const version = params[offset + 1];
      const outcomeClass = params[offset + 2];
      const family = params[offset + 3];
      const purpose = params[offset + 4];
      const prohibitedInterpretation = params[offset + 5];
      const unit = params[offset + 6];
      const definition = params[offset + 7];
      const qualityRules = params[offset + 8];
      const privacyClass = params[offset + 9];
      const status = params[offset + 10];
      const hash = params[offset + 11];
      const key = `${tenantId || "global"}:${outcomeId}:${version}`;
      if (Array.from(memDb.outcomeDefinitions.values()).some((d: any) =>
        d.tenant_id === tenantId && d.outcome_id === outcomeId && d.version === Number(version)
      )) {
        throw new AppError("CONFLICT", "Outcome definition already exists for this tenant and version.");
      }
      const rec = {
        id,
        tenant_id: tenantId,
        is_prototype: false,
        outcome_id: outcomeId,
        version: Number(version),
        outcome_class: outcomeClass,
        family,
        purpose,
        prohibited_interpretation: prohibitedInterpretation,
        unit,
        definition: typeof definition === "string" ? JSON.parse(definition) : definition,
        quality_rules: typeof qualityRules === "string" ? JSON.parse(qualityRules) : qualityRules,
        privacy_class: privacyClass,
        status: status || "DRAFT",
        definition_hash: hash
      };
      memDb.outcomeDefinitions.set(key, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Outcome Definition Update
    if (upper.includes("UPDATE OUTCOME_DEFINITION")) {
      if (upper.includes("SET STATUS = 'APPROVED'")) {
        const outcomeId = params[0];
        const version = params[1] || 1;
        const tenantId = params[2] || this.tenantContext;
        const rec = Array.from(memDb.outcomeDefinitions.values()).find((d: any) =>
          d.tenant_id === tenantId && d.outcome_id === outcomeId && d.version === Number(version) && !d.is_prototype
        );
        if (rec) {
          rec.status = "APPROVED";
          return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
        }
      }
      if (upper.includes("OUTCOME_CLASS")) {
        // Trigger simulation: assert_outcome_class_immutable
        const outcomeId = params[params.length - 2] || params[0];
        const rec = Array.from(memDb.outcomeDefinitions.values()).find((d: any) => d.outcome_id === outcomeId);
        if (rec && rec.status === "APPROVED") {
          throw new AppError("FORBIDDEN", "outcome_class is immutable after approval");
        }
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // Outcome Definition Select
    if (upper.includes("FROM OUTCOME_DEFINITION")) {
      let rows = Array.from(memDb.outcomeDefinitions.values());
      if (upper.includes("OUTCOME_ID = $1")) {
        rows = rows.filter((d: any) => d.outcome_id === params[0]);
        if (upper.includes("VERSION = $2")) {
          rows = rows.filter((d: any) => d.version === Number(params[1]));
        }
        if (
          upper.includes("IS_PROTOTYPE = TRUE") &&
          upper.includes("TENANT_ID IS NULL") &&
          !upper.includes("OR (TENANT_ID IS NULL")
        ) {
          rows = rows.filter((d: any) => d.is_prototype && d.tenant_id === null);
        } else if (
          params.length >= 3 &&
          upper.includes("TENANT_ID = $3") &&
          upper.includes("AND IS_PROTOTYPE = FALSE") &&
          !upper.includes("OR (TENANT_ID IS NULL")
        ) {
          rows = rows.filter((d: any) => d.tenant_id === params[2] && !d.is_prototype);
        } else if (params.length >= 3 && upper.includes("TENANT_ID = $3")) {
          const tenantId = params[2];
          rows = rows.filter((d: any) =>
            (d.tenant_id === tenantId && !d.is_prototype) || (d.tenant_id === null && d.is_prototype)
          );
          rows.sort((a: any, b: any) => (a.tenant_id ? 0 : 1) - (b.tenant_id ? 0 : 1));
        }
      } else if (params.length > 0 && upper.includes("TENANT_ID = $1")) {
        const tenantId = params[0];
        rows = rows.filter((d: any) =>
          (d.tenant_id === tenantId && !d.is_prototype) || (d.tenant_id === null && d.is_prototype)
        );
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Outcome Evaluation Insert (Plane B)
    if (upper.includes("INSERT INTO OUTCOME_EVALUATION")) {
      const [id, tId, outcomeId, outcomeVersion, interventionId, comparisonBasis, confounders, seriesBreak, outcomeConfidence, permittedClaims, evidenceRefs, releaseId, plane, createdAt] = params;
      if (plane !== "B") {
        throw new AppError("VALIDATION", "outcome_evaluation plane must be 'B'");
      }
      const safeParseJson = (val: any) => {
        if (!val) return null;
        if (typeof val !== "string") return val;
        try { return JSON.parse(val); } catch { return val; }
      };
      const rec = {
        id,
        tenant_id: tId,
        outcome_id: outcomeId,
        outcome_version: Number(outcomeVersion),
        intervention_id: interventionId || null,
        comparison_basis: comparisonBasis,
        confounders: safeParseJson(confounders),
        series_break: Boolean(seriesBreak),
        outcome_confidence: outcomeConfidence,
        permitted_claims: safeParseJson(permittedClaims) || [],
        evidence_refs: safeParseJson(evidenceRefs) || [],
        release_id: releaseId,
        plane: "B",
        created_at: createdAt || new Date().toISOString()
      };
      memDb.outcomeEvaluations.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // Outcome Evaluation Select
    if (upper.includes("FROM OUTCOME_EVALUATION")) {
      let rows = Array.from(memDb.outcomeEvaluations.values()).filter(e => e.tenant_id === this.tenantContext);
      // Filter on the column the query actually names: "WHERE tenant_id = $1" lists the tenant's evaluations,
      // it must not be read as an id lookup.
      if (/WHERE\s+ID\s*=\s*\$1/.test(upper)) {
        rows = rows.filter(e => e.id === params[0]);
      } else if (/WHERE\s+INTERVENTION_ID\s*=\s*\$1/.test(upper)) {
        rows = rows.filter(e => e.intervention_id === params[0]);
      } else if (/WHERE\s+TENANT_ID\s*=\s*\$1/.test(upper)) {
        rows = rows.filter(e => e.tenant_id === params[0]);
      }
      if (upper.includes("ORDER BY CREATED_AT DESC")) {
        rows = rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // AI Change Profile Insert
    if (upper.includes("INSERT INTO AI_CHANGE_PROFILE")) {
      const safeParse = (val: any) => {
        if (!val) return [];
        if (typeof val !== "string") return val;
        try { return JSON.parse(val); } catch { return [val]; }
      };
      const [id, tId, title, version, affectedRoles, affectedTasks, automationMode, decisionRights, humanOverride, monitoringChanges, throughputAssumptions, rolloutDate, trainingSupport] = params;
      const rec = {
        id,
        tenant_id: tId,
        title,
        version: Number(version) || 1,
        affected_roles: safeParse(affectedRoles),
        affected_tasks: safeParse(affectedTasks),
        automation_mode: automationMode,
        decision_rights: decisionRights,
        human_override: humanOverride,
        monitoring_changes: monitoringChanges,
        throughput_assumptions: throughputAssumptions,
        rollout_date: rolloutDate,
        training_support: trainingSupport
      };
      memDb.aiChangeProfiles.set(`${id}:${rec.version}`, rec);
      memDb.aiChangeProfiles.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // AI Change Profile Select
    if (upper.includes("FROM AI_CHANGE_PROFILE")) {
      let rows = Array.from(memDb.aiChangeProfiles.values()).filter(p => p.tenant_id === this.tenantContext);
      const seen = new Set<string>();
      rows = rows.filter(r => {
        const k = `${r.id}:${r.version}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      if (upper.includes("VERSION = $3") && params.length >= 3) {
        rows = rows.filter(p => p.id === params[0] && p.version === Number(params[2]));
      } else if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter(p => p.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // AI Work-Design Assessment Insert
    if (upper.includes("INSERT INTO AI_WORKDESIGN_ASSESSMENT")) {
      const safeParse = (val: any) => {
        if (!val) return [];
        if (typeof val !== "string") return val;
        try { return JSON.parse(val); } catch { return [val]; }
      };
      const [id, tId, profileId, profileVersion, stage, hazardIds, controlIds, baselineReleaseIds, verificationRefs, version] = params;
      const rec = {
        id,
        tenant_id: tId,
        profile_id: profileId,
        profile_version: Number(profileVersion) || 1,
        stage: stage || "REGISTERED",
        hazard_ids: safeParse(hazardIds),
        control_ids: safeParse(controlIds),
        baseline_release_ids: safeParse(baselineReleaseIds),
        verification_refs: safeParse(verificationRefs),
        version: Number(version) || 1
      };
      memDb.aiWorkDesignAssessments.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    // AI Work-Design Assessment Update
    if (upper.includes("UPDATE AI_WORKDESIGN_ASSESSMENT")) {
      const safeParse = (val: any) => {
        if (!val) return [];
        if (typeof val !== "string") return val;
        try { return JSON.parse(val); } catch { return [val]; }
      };
      const [toStage, newHazards, newControls, newBaselines, newVerifications, nextVersion, id, tId] = params;
      const rec = memDb.aiWorkDesignAssessments.get(id);
      if (rec && rec.tenant_id === (this.tenantContext || tId)) {
        rec.stage = toStage;
        rec.hazard_ids = safeParse(newHazards);
        rec.control_ids = safeParse(newControls);
        rec.baseline_release_ids = safeParse(newBaselines);
        rec.verification_refs = safeParse(newVerifications);
        rec.version = Number(nextVersion);
        return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
    }

    // AI Work-Design Assessment Select
    if (upper.includes("FROM AI_WORKDESIGN_ASSESSMENT")) {
      let rows = Array.from(memDb.aiWorkDesignAssessments.values()).filter(a => a.tenant_id === this.tenantContext);
      if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter(a => a.id === params[0]);
      } else if (upper.includes("ORDER BY VERSION DESC")) {
        rows = rows.sort((a, b) => (b.version || 0) - (a.version || 0));
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Tenant Sector Setting Upsert / Select
    if (upper.includes("INSERT INTO TENANT_SECTOR_SETTING")) {
      const [tId, sectorKey, packKey, updatedBy] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant tenant_sector_setting write rejected");
      }
      const rec = {
        tenant_id: tId,
        sector_key: sectorKey,
        pack_key: packKey,
        updated_by: updatedBy ?? null,
        updated_at: new Date().toISOString()
      };
      memDb.tenantSectorSettings.set(tId, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("FROM TENANT_SECTOR_SETTING")) {
      if (this.tenantContext) {
        const rec = memDb.tenantSectorSettings.get(this.tenantContext);
        return { rows: rec ? [rec] : [], rowCount: rec ? 1 : 0, command: "SELECT", oid: 0, fields: [] };
      }
      const rows = params.length > 0
        ? [memDb.tenantSectorSettings.get(params[0])].filter(Boolean)
        : Array.from(memDb.tenantSectorSettings.values());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Super Admin Platform Operations (0092 / 0094)
    if (upper.includes("INSERT INTO PLATFORM_AUDIT_EVENT")) {
      const [id, operator, role, action, targetType, targetId, reason, details, requestId, approver, stepUpVerified] = params;
      const rec = {
        id,
        occurred_at: new Date().toISOString(),
        operator,
        role,
        action,
        target_type: targetType,
        target_id: targetId,
        reason: reason ?? null,
        details: typeof details === "string" ? JSON.parse(details) : (details ?? {}),
        request_id: requestId ?? null,
        approver: approver ?? null,
        step_up_verified: Boolean(stepUpVerified)
      };
      memDb.platformAuditEvents.push(rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("FROM PLATFORM_AUDIT_EVENT")) {
      const rows = [...memDb.platformAuditEvents].sort(
        (a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime()
      );
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    if (upper.includes("INSERT INTO TENANT ")) {
      const [id, name, region, jurisdictionConfigRef, state] = params;
      const rec = {
        id,
        name,
        region,
        jurisdiction_config_ref: jurisdictionConfigRef ?? null,
        state: state || "ACTIVE",
        version: 1,
        offboard_requested_at: null,
        offboard_reason: null,
        created_at: new Date().toISOString()
      };
      memDb.tenants.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE TENANT SET")) {
      const id = params[params.length - 1];
      const existing = memDb.tenants.get(id);
      if (!existing) return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      if (upper.includes("OFFBOARD_REQUESTED_AT")) {
        existing.state = "OFFBOARDING";
        existing.offboard_requested_at = new Date().toISOString();
        existing.offboard_reason = params[0];
        existing.version = Number(existing.version || 1) + 1;
      } else if (upper.includes("STATE = $1") && params.length === 2) {
        existing.state = params[0];
        existing.version = Number(existing.version || 1) + 1;
      } else if (params.length >= 4) {
        existing.name = params[0];
        existing.region = params[1];
        existing.jurisdiction_config_ref = params[2];
        existing.version = Number(existing.version || 1) + 1;
      }
      return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("INSERT INTO PRINCIPAL")) {
      const [id, tId, externalSubject, kind] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant principal write rejected");
      }
      const rec = { id, tenant_id: tId, external_subject: externalSubject, kind, active: true, deactivated_at: null, version: 1 };
      memDb.principals.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE PRINCIPAL SET")) {
      const id = params[params.length - 1];
      const existing = memDb.principals.get(id);
      if (!existing || (this.tenantContext && existing.tenant_id !== this.tenantContext)) {
        return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      }
      const activeVal = Boolean(params[0]);
      existing.active = activeVal;
      existing.deactivated_at = activeVal ? null : new Date().toISOString();
      existing.version = Number(existing.version || 1) + 1;
      return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("INSERT INTO EFFECTIVE_MEMBERSHIP")) {
      const [id, tId, principalId, orgId, domainRole, validFrom, validTo] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant effective_membership write rejected");
      }
      const rec = {
        id,
        tenant_id: tId,
        principal_id: principalId,
        organization_id: orgId,
        domain_role: domainRole,
        valid_from: validFrom || new Date().toISOString(),
        valid_to: validTo ?? null,
        version: 1
      };
      memDb.memberships.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE EFFECTIVE_MEMBERSHIP SET VALID_TO")) {
      const hasExplicitDate = upper.includes("VALID_TO = $1");
      const id = hasExplicitDate ? params[1] : params[0];
      const targetTenant = hasExplicitDate ? (params[2] || this.tenantContext) : (params[1] || this.tenantContext);
      const existing = memDb.memberships.get(id);
      if (!existing || (targetTenant && existing.tenant_id !== targetTenant)) {
        return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      }
      existing.valid_to = hasExplicitDate ? params[0] : new Date().toISOString();
      existing.version = Number(existing.version || 1) + 1;
      return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    // Platform Users (0094)
    if (upper.includes("INSERT INTO PLATFORM_USER")) {
      const [id, subject, displayName, platformRole, breakGlass] = params;
      for (const existing of memDb.platformUsers.values()) {
        if (existing.subject === subject) {
          throw new Error(`duplicate key value violates unique constraint "platform_user_subject_key"`);
        }
      }
      const now = new Date().toISOString();
      const rec = {
        id,
        subject,
        display_name: displayName,
        platform_role: platformRole,
        status: "ACTIVE",
        break_glass: Boolean(breakGlass),
        mfa_enforced: true,
        created_at: now,
        updated_at: now,
        version: 1
      };
      memDb.platformUsers.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE PLATFORM_USER SET")) {
      const id = params[params.length - 1];
      const existing = memDb.platformUsers.get(id);
      if (!existing) return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      if (upper.includes("PLATFORM_ROLE = $1")) {
        existing.platform_role = params[0];
      } else if (upper.includes("STATUS = $1")) {
        existing.status = params[0];
      }
      existing.updated_at = new Date().toISOString();
      existing.version = Number(existing.version || 1) + 1;
      return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("FROM PLATFORM_USER")) {
      let rows = Array.from(memDb.platformUsers.values());
      if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter((u) => u.id === params[0]);
      } else if (upper.includes("WHERE SUBJECT = $1") && params.length > 0) {
        rows = rows.filter((u) => u.subject === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Four-Eyes Approval Queue (0094)
    if (upper.includes("INSERT INTO ADMIN_APPROVAL_REQUEST")) {
      const [id, actionType, targetType, targetId, payload, reason, requestedBy, expiresAt, requestId] = params;
      const now = new Date().toISOString();
      const rec = {
        id,
        action_type: actionType,
        target_type: targetType,
        target_id: targetId,
        payload: typeof payload === "string" ? JSON.parse(payload) : (payload ?? {}),
        reason,
        requested_by: requestedBy,
        requested_at: now,
        status: "PENDING",
        approved_by: null,
        approved_at: null,
        decision_reason: null,
        executed_at: null,
        expires_at: expiresAt,
        request_id: requestId ?? null,
        version: 1
      };
      memDb.adminApprovalRequests.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE ADMIN_APPROVAL_REQUEST SET")) {
      const id = params[params.length - 1];
      const existing = memDb.adminApprovalRequests.get(id);
      if (!existing) return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      const [status, approvedBy, decisionReason] = params;
      if (approvedBy && approvedBy === existing.requested_by) {
        throw new Error(`new row violates check constraint "chk_four_eyes_distinct_approver"`);
      }
      const now = new Date().toISOString();
      existing.status = status;
      existing.approved_by = approvedBy ?? existing.approved_by;
      existing.approved_at = now;
      existing.decision_reason = decisionReason ?? null;
      if (status === "EXECUTED") existing.executed_at = now;
      existing.version = Number(existing.version || 1) + 1;
      return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("FROM ADMIN_APPROVAL_REQUEST")) {
      let rows = Array.from(memDb.adminApprovalRequests.values());
      if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter((r) => r.id === params[0]);
      }
      rows.sort((a, b) => new Date(b.requested_at).getTime() - new Date(a.requested_at).getTime());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Per-Tenant AI Quota Config (0094)
    if (upper.includes("INSERT INTO TENANT_AI_QUOTA_CONFIG")) {
      const [tId, budget, updatedBy] = params;
      const existing = memDb.tenantAiQuotaConfigs.get(tId);
      const rec = {
        tenant_id: tId,
        monthly_budget_minor: Number(budget),
        updated_by: updatedBy ?? null,
        updated_at: new Date().toISOString(),
        version: existing ? Number(existing.version || 1) + 1 : 1
      };
      memDb.tenantAiQuotaConfigs.set(tId, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("FROM TENANT_AI_QUOTA_CONFIG")) {
      let rows = Array.from(memDb.tenantAiQuotaConfigs.values());
      if (this.tenantContext) {
        rows = rows.filter((r) => r.tenant_id === this.tenantContext);
      } else if (upper.includes("WHERE TENANT_ID = $1") && params.length > 0) {
        rows = rows.filter((r) => r.tenant_id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Per-Tenant Commercial Entitlements (0094)
    if (upper.includes("INSERT INTO TENANT_ENTITLEMENT")) {
      const [tId, featureKey, enabled, notes, updatedBy] = params;
      const k = `${tId}:${featureKey}`;
      const existing = memDb.tenantEntitlements.get(k);
      const rec = {
        tenant_id: tId,
        feature_key: featureKey,
        enabled: Boolean(enabled),
        notes: notes ?? null,
        updated_by: updatedBy ?? null,
        updated_at: new Date().toISOString(),
        version: existing ? Number(existing.version || 1) + 1 : 1
      };
      memDb.tenantEntitlements.set(k, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("FROM TENANT_ENTITLEMENT")) {
      let rows = Array.from(memDb.tenantEntitlements.values());
      if (this.tenantContext) {
        rows = rows.filter((r) => r.tenant_id === this.tenantContext);
      } else if (upper.includes("WHERE TENANT_ID = $1") && params.length > 0) {
        rows = rows.filter((r) => r.tenant_id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Tenant Admin OIDC Invitations (0094 / 0095, strictly tenant RLS isolated)
    if (upper.includes("INSERT INTO TENANT_INVITATION")) {
      const [id, tId, orgId, maskedEmail, emailHash, externalSubject, domainRole, validFrom, validTo, invitedBy, reason, expiresAt, tokenHash] = params;
      if (!this.tenantContext || tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant tenant_invitation write rejected");
      }
      const rec = {
        id,
        tenant_id: tId,
        organization_id: orgId,
        masked_email: maskedEmail,
        email_hash: emailHash,
        token_hash: tokenHash ?? null,
        external_subject: externalSubject ?? null,
        domain_role: domainRole,
        valid_from: validFrom || new Date().toISOString(),
        valid_to: validTo ?? null,
        status: "PENDING",
        invited_by: invitedBy,
        reason: reason ?? null,
        created_at: new Date().toISOString(),
        expires_at: expiresAt,
        accepted_at: null,
        revoked_at: null,
        version: 1
      };
      memDb.tenantInvitations.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE TENANT_INVITATION SET")) {
      if (!this.tenantContext) {
        return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      }
      if (upper.includes("WHERE EMAIL_HASH = $2")) {
        const [status, emailHash] = params;
        let count = 0;
        for (const inv of memDb.tenantInvitations.values()) {
          if (inv.tenant_id === this.tenantContext && inv.email_hash === emailHash && inv.status === "PENDING") {
            inv.status = status;
            if (status === "REVOKED") inv.revoked_at = new Date().toISOString();
            inv.version = Number(inv.version || 1) + 1;
            count++;
          }
        }
        return { rows: [], rowCount: count, command: "UPDATE", oid: 0, fields: [] };
      }
      const id = params[params.length - 1];
      const existing = memDb.tenantInvitations.get(id);
      if (!existing || existing.tenant_id !== this.tenantContext) {
        return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      }
      const status = params[0];
      existing.status = status;
      if (status === "REVOKED") existing.revoked_at = new Date().toISOString();
      if (status === "ACCEPTED") existing.accepted_at = new Date().toISOString();
      if (status === "EXPIRED") existing.revoked_at = new Date().toISOString();
      existing.version = Number(existing.version || 1) + 1;
      return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("FROM TENANT_INVITATION")) {
      if (!this.tenantContext) {
        return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
      }
      let rows = Array.from(memDb.tenantInvitations.values()).filter((i) => i.tenant_id === this.tenantContext);
      if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter((i) => i.id === params[0]);
      } else if (upper.includes("WHERE TOKEN_HASH = $1") && params.length > 0) {
        rows = rows.filter((i) => i.token_hash === params[0]);
      }
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Demo Request Intake (0095)
    if (upper.includes("INSERT INTO DEMO_REQUEST")) {
      const [id, email, fullName, orgName, region, areaOfInterest, consentGiven, noEmpConfirmed] = params;
      const rec = {
        id,
        email,
        full_name: fullName,
        organization_name: orgName,
        region,
        area_of_interest: areaOfInterest,
        consent_given: Boolean(consentGiven),
        no_employee_data_confirmed: Boolean(noEmpConfirmed),
        status: "PENDING",
        provisioned_tenant_id: null,
        notes: null,
        created_at: new Date().toISOString(),
        reviewed_by: null,
        reviewed_at: null
      };
      memDb.demoRequests.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE DEMO_REQUEST SET")) {
      const id = params[params.length - 1];
      const existing = memDb.demoRequests.get(id);
      if (!existing) return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      const [status, provisionedTenantId, notes, reviewedBy] = params;
      existing.status = status;
      if (provisionedTenantId !== undefined) existing.provisioned_tenant_id = provisionedTenantId;
      if (notes !== undefined) existing.notes = notes;
      existing.reviewed_by = reviewedBy ?? existing.reviewed_by;
      existing.reviewed_at = new Date().toISOString();
      return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("FROM DEMO_REQUEST")) {
      let rows = Array.from(memDb.demoRequests.values());
      if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter((r) => r.id === params[0]);
      }
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Platform Admin First-Tenant-Admin Bootstrap Invites (0095)
    if (upper.includes("INSERT INTO PLATFORM_TENANT_INVITE")) {
      const [id, tId, orgId, maskedEmail, emailHash, tokenHash, invitedBy, reason, expiresAt] = params;
      const rec = {
        id,
        tenant_id: tId,
        organization_id: orgId,
        masked_email: maskedEmail,
        email_hash: emailHash,
        token_hash: tokenHash,
        domain_role: "EMPLOYER_ADMIN",
        status: "PENDING",
        invited_by: invitedBy,
        reason: reason ?? null,
        created_at: new Date().toISOString(),
        expires_at: expiresAt,
        accepted_at: null,
        revoked_at: null,
        version: 1
      };
      memDb.platformTenantInvites.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE PLATFORM_TENANT_INVITE SET")) {
      if (upper.includes("WHERE TENANT_ID = $2 AND EMAIL_HASH = $3")) {
        const [status, tId, emailHash] = params;
        let count = 0;
        for (const inv of memDb.platformTenantInvites.values()) {
          if (inv.tenant_id === tId && inv.email_hash === emailHash && inv.status === "PENDING") {
            inv.status = status;
            if (status === "REVOKED") inv.revoked_at = new Date().toISOString();
            inv.version = Number(inv.version || 1) + 1;
            count++;
          }
        }
        return { rows: [], rowCount: count, command: "UPDATE", oid: 0, fields: [] };
      }
      const id = params[params.length - 1];
      const existing = memDb.platformTenantInvites.get(id);
      if (!existing) return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      const status = params[0];
      existing.status = status;
      if (status === "ACCEPTED") existing.accepted_at = new Date().toISOString();
      if (status === "REVOKED" || status === "EXPIRED") existing.revoked_at = new Date().toISOString();
      existing.version = Number(existing.version || 1) + 1;
      return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("FROM PLATFORM_TENANT_INVITE")) {
      let rows = Array.from(memDb.platformTenantInvites.values());
      if (this.tenantContext) {
        rows = rows.filter((i) => i.tenant_id === this.tenantContext);
      }
      if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter((i) => i.id === params[0]);
      } else if (upper.includes("WHERE TENANT_ID = $1") && params.length > 0) {
        rows = rows.filter((i) => i.tenant_id === params[0]);
      } else if (upper.includes("WHERE TOKEN_HASH = $1") && params.length > 0) {
        rows = rows.filter((i) => i.token_hash === params[0]);
      }
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Server-side Tenant Auth Sessions (0095)
    if (upper.includes("INSERT INTO AUTH_SESSION")) {
      const [id, tId, principalId, subject, role, authMethod, mfaVerified, refreshTokenHash, createdAt, idleExpiresAt, absoluteExpiresAt] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant auth_session write rejected");
      }
      const rec = {
        id,
        tenant_id: tId,
        principal_id: principalId,
        subject,
        role,
        auth_method: authMethod,
        mfa_verified: Boolean(mfaVerified),
        refresh_token_hash: refreshTokenHash ?? null,
        created_at: createdAt || new Date().toISOString(),
        last_seen_at: createdAt || new Date().toISOString(),
        idle_expires_at: idleExpiresAt,
        absolute_expires_at: absoluteExpiresAt,
        revoked_at: null,
        revoked_reason: null
      };
      memDb.authSessions.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE AUTH_SESSION SET")) {
      if (upper.includes("SET LAST_SEEN_AT = $1, IDLE_EXPIRES_AT = $2 WHERE ID = $3")) {
        const [lastSeenAt, idleExpiresAt, id] = params;
        const existing = memDb.authSessions.get(id);
        if (!existing || (this.tenantContext && existing.tenant_id !== this.tenantContext)) {
          return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
        }
        existing.last_seen_at = lastSeenAt;
        existing.idle_expires_at = idleExpiresAt;
        return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
      }
      if (upper.includes("WHERE TENANT_ID = $3 AND PRINCIPAL_ID = $4")) {
        const [revokedAt, revokedReason, tId, principalId] = params;
        let count = 0;
        for (const s of memDb.authSessions.values()) {
          if (s.tenant_id === tId && s.principal_id === principalId && !s.revoked_at) {
            s.revoked_at = revokedAt;
            s.revoked_reason = revokedReason;
            s.refresh_token_hash = null;
            count++;
          }
        }
        return { rows: [], rowCount: count, command: "UPDATE", oid: 0, fields: [] };
      }
      if (upper.includes("WHERE TENANT_ID = $3 AND SUBJECT = $4")) {
        const [revokedAt, revokedReason, tId, subject] = params;
        let count = 0;
        for (const s of memDb.authSessions.values()) {
          if (s.tenant_id === tId && s.subject === subject && !s.revoked_at) {
            s.revoked_at = revokedAt;
            s.revoked_reason = revokedReason;
            s.refresh_token_hash = null;
            count++;
          }
        }
        return { rows: [], rowCount: count, command: "UPDATE", oid: 0, fields: [] };
      }
      if (upper.includes("WHERE TENANT_ID = $3 AND REVOKED_AT IS NULL")) {
        const [revokedAt, revokedReason, tId] = params;
        let count = 0;
        for (const s of memDb.authSessions.values()) {
          if (s.tenant_id === tId && !s.revoked_at) {
            s.revoked_at = revokedAt;
            s.revoked_reason = revokedReason;
            s.refresh_token_hash = null;
            count++;
          }
        }
        return { rows: [], rowCount: count, command: "UPDATE", oid: 0, fields: [] };
      }
      const [revokedAt, revokedReason, id] = params;
      const existing = memDb.authSessions.get(id);
      if (!existing || (this.tenantContext && existing.tenant_id !== this.tenantContext) || existing.revoked_at) {
        return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      }
      existing.revoked_at = revokedAt;
      existing.revoked_reason = revokedReason;
      existing.refresh_token_hash = null;
      return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("FROM AUTH_SESSION")) {
      let rows = Array.from(memDb.authSessions.values());
      if (this.tenantContext) {
        rows = rows.filter((s) => s.tenant_id === this.tenantContext);
      }
      if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter((s) => s.id === params[0]);
      } else if (upper.includes("WHERE TENANT_ID = $1 AND PRINCIPAL_ID = $2")) {
        rows = rows.filter((s) => s.tenant_id === params[0] && s.principal_id === params[1]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Server-side Platform Admin Sessions (0095)
    if (upper.includes("INSERT INTO ADMIN_SESSION")) {
      const [id, operator, authMethod, expiresAt] = params;
      if (!memDb.adminSessions.has(id)) {
        memDb.adminSessions.set(id, {
          id,
          operator,
          auth_method: authMethod,
          created_at: new Date().toISOString(),
          expires_at: expiresAt,
          revoked_at: null,
          revoked_reason: null
        });
      }
      return { rows: [memDb.adminSessions.get(id)], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE ADMIN_SESSION SET")) {
      const [revokedAt, revokedReason, id] = params;
      const existing = memDb.adminSessions.get(id);
      if (!existing || existing.revoked_at) {
        return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      }
      existing.revoked_at = revokedAt;
      existing.revoked_reason = revokedReason;
      return { rows: [existing], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("FROM ADMIN_SESSION")) {
      let rows = Array.from(memDb.adminSessions.values());
      if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter((s) => s.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Tenant Rights Request listing
    if (upper.includes("FROM RIGHTS_REQUEST")) {
      if (!this.tenantContext) {
        return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
      }
      const rows = Array.from(memDb.rightsRequests.values())
        .filter((r) => r.tenant_id === this.tenantContext)
        .sort((a, b) => new Date(b.requested_at || b.created_at || 0).getTime() - new Date(a.requested_at || a.created_at || 0).getTime());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Durable Async Jobs (0087_async_jobs_and_role_policies.sql)
    if (upper.includes("INSERT INTO ASYNC_JOB")) {
      const id = params[0];
      const tId = params[1];
      const jobType = params[2];
      const hasExplicitState = params.length >= 6;
      const state = hasExplicitState ? params[3] : "COMPLETED";
      const progress = hasExplicitState ? Number(params[4] ?? 100) : 100;
      const rawSummary = hasExplicitState ? params[5] : params[3];
      const errorCode = hasExplicitState ? (params[6] ?? null) : null;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant async_job write rejected");
      }
      const now = new Date().toISOString();
      const rec = {
        id,
        tenant_id: tId,
        job_type: jobType,
        state: state || "COMPLETED",
        progress,
        result_summary: typeof rawSummary === "string" ? JSON.parse(rawSummary) : (rawSummary ?? null),
        error_code: errorCode,
        created_at: now,
        updated_at: now
      };
      memDb.asyncJobs.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("FROM ASYNC_JOB")) {
      let rows = Array.from(memDb.asyncJobs.values()).filter((j) => j.tenant_id === this.tenantContext);
      if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter((j) => j.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Narrow operational view: ops_active_tenants (id, region, state only)
    if (upper.includes("FROM OPS_ACTIVE_TENANTS")) {
      const rows = Array.from(memDb.tenants.values())
        .filter((t) => (t.state || "ACTIVE") === "ACTIVE")
        .map((t) => ({ id: t.id, region: t.region, state: t.state || "ACTIVE" }));
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // Narrow operational view: ops_connector_health (metadata only; zero tenant payloads)
    if (upper.includes("FROM OPS_CONNECTOR_HEALTH")) {
      const rows = Array.from(memDb.connections.values()).map((c) => ({
        id: c.id,
        source: c.source,
        state: c.state,
        last_success_at: c.last_success_at,
        expected_cadence_seconds: c.expected_cadence_seconds
      }));
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    // -------------------------------------------------------------------------
    // Migration 0096: Access Requests, Email Verification, Terms, Onboarding & Offboarding
    // -------------------------------------------------------------------------
    if (upper.includes("INSERT INTO ACCESS_REQUEST")) {
      const [
        id, fullName, workEmail, workEmailHash, organisationName, jobTitle,
        sizeBand, sectorInterest, country, regionInterest, message,
        consentPrivacy, consentContact, noEmpConfirmed, idempotencyKey, retainUntil
      ] = params;
      if (idempotencyKey) {
        const existing = Array.from(memDb.accessRequests.values()).find((r) => r.idempotency_key === idempotencyKey);
        if (existing) {
          const err: any = new Error("duplicate key value violates unique constraint access_request_idempotency_key_key");
          err.code = "23505";
          throw err;
        }
      }
      const now = new Date().toISOString();
      const rec = {
        id,
        full_name: fullName,
        work_email: workEmail,
        work_email_hash: workEmailHash,
        organisation_name: organisationName,
        job_title: jobTitle,
        size_band: sizeBand,
        sector_interest: sectorInterest,
        country,
        region_interest: regionInterest,
        message: message ?? null,
        consent_privacy: Boolean(consentPrivacy),
        consent_contact: Boolean(consentContact),
        no_employee_data_confirmed: Boolean(noEmpConfirmed),
        status: "PENDING_VERIFICATION",
        email_verified_at: null,
        reviewed_by: null,
        review_reason: null,
        reviewed_at: null,
        provisioned_tenant_id: null,
        idempotency_key: idempotencyKey ?? null,
        retain_until: retainUntil || new Date(Date.now() + 90 * 86400 * 1000).toISOString(),
        created_at: now,
        updated_at: now
      };
      memDb.accessRequests.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE ACCESS_REQUEST SET")) {
      const id = params[params.length - 1];
      const rec = memDb.accessRequests.get(id);
      if (!rec) return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      const now = new Date().toISOString();
      if (upper.includes("EMAIL_VERIFIED_AT")) {
        rec.status = params[0];
        rec.email_verified_at = now;
        rec.updated_at = now;
      } else if (upper.includes("PROVISIONED_TENANT_ID")) {
        rec.status = params[0];
        rec.reviewed_by = params[1];
        rec.review_reason = params[2];
        rec.provisioned_tenant_id = params[3];
        rec.reviewed_at = now;
        rec.updated_at = now;
      } else if (upper.includes("REVIEWED_BY")) {
        rec.status = params[0];
        rec.reviewed_by = params[1];
        rec.review_reason = params[2];
        rec.reviewed_at = now;
        rec.updated_at = now;
      }
      return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("DELETE FROM ACCESS_REQUEST")) {
      const cutoffMs = params[0] ? Date.parse(String(params[0])) : Date.now();
      const removedIds: string[] = [];
      for (const [id, rec] of memDb.accessRequests.entries()) {
        const retainMs = Date.parse(String(rec.retain_until || ""));
        if (rec.status !== "PROVISIONED" && Number.isFinite(retainMs) && retainMs <= cutoffMs) {
          memDb.accessRequests.delete(id);
          removedIds.push(id);
        }
      }
      if (removedIds.length > 0) {
        const removedSet = new Set(removedIds);
        for (const [tid, tok] of memDb.emailVerificationTokens.entries()) {
          if (removedSet.has(tok.access_request_id)) {
            memDb.emailVerificationTokens.delete(tid);
          }
        }
      }
      return { rows: removedIds.map((id) => ({ id })), rowCount: removedIds.length, command: "DELETE", oid: 0, fields: [] };
    }

    if (upper.includes("DELETE FROM EMAIL_VERIFICATION_TOKEN")) {
      const cutoffMs = params[0] ? Date.parse(String(params[0])) : Date.now();
      let removed = 0;
      for (const [tid, tok] of memDb.emailVerificationTokens.entries()) {
        const expMs = Date.parse(String(tok.expires_at || ""));
        if (Number.isFinite(expMs) && expMs <= cutoffMs) {
          memDb.emailVerificationTokens.delete(tid);
          removed++;
        }
      }
      return { rows: [], rowCount: removed, command: "DELETE", oid: 0, fields: [] };
    }

    if (upper.includes("FROM ACCESS_REQUEST")) {
      let rows = Array.from(memDb.accessRequests.values());
      if (upper.includes("WHERE WORK_EMAIL_HASH = $1 AND STATUS = $2") && params.length >= 2) {
        rows = rows.filter((r) => r.work_email_hash === params[0] && r.status === params[1]);
      } else if (upper.includes("WHERE WORK_EMAIL_HASH = $1") && params.length > 0) {
        rows = rows.filter((r) => r.work_email_hash === params[0]);
      } else if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter((r) => r.id === params[0]);
      } else if (upper.includes("WHERE STATUS = $1") && params.length > 0) {
        rows = rows.filter((r) => r.status === params[0]);
      } else if (upper.includes("WHERE IDEMPOTENCY_KEY = $1") && params.length > 0) {
        rows = rows.filter((r) => r.idempotency_key === params[0]);
      }
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    if (upper.includes("INSERT INTO EMAIL_VERIFICATION_TOKEN")) {
      const [id, accessRequestId, tokenHash, expiresAt] = params;
      const rec = {
        id,
        access_request_id: accessRequestId,
        token_hash: tokenHash,
        expires_at: expiresAt,
        used_at: null,
        created_at: new Date().toISOString()
      };
      memDb.emailVerificationTokens.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE EMAIL_VERIFICATION_TOKEN SET EXPIRES_AT")) {
      const accessRequestId = params[0];
      const nowIso = new Date().toISOString();
      let updated = 0;
      for (const tok of memDb.emailVerificationTokens.values()) {
        if (tok.access_request_id === accessRequestId && !tok.used_at) {
          tok.expires_at = nowIso;
          updated++;
        }
      }
      return { rows: [], rowCount: updated, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE EMAIL_VERIFICATION_TOKEN SET USED_AT")) {
      const id = params[0];
      const rec = memDb.emailVerificationTokens.get(id);
      if (!rec || rec.used_at) return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      rec.used_at = new Date().toISOString();
      return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("INSERT INTO PUBLIC_INQUIRY")) {
      const [id, sourcePath, category, email, organizationName, notes, noEmployeeDataConfirmed, idempotencyKey, retainUntil] = params;
      if (idempotencyKey) {
        const existing = Array.from(memDb.publicInquiries.values()).find((r) => r.idempotency_key === idempotencyKey);
        if (existing) {
          const err: any = new Error("duplicate key value violates unique constraint public_inquiry_idempotency_key_key");
          err.code = "23505";
          throw err;
        }
      }
      const rec = {
        id,
        source_path: sourcePath,
        category,
        email: email ?? null,
        organization_name: organizationName ?? null,
        notes,
        no_employee_data_confirmed: Boolean(noEmployeeDataConfirmed),
        status: "RECEIVED",
        idempotency_key: idempotencyKey ?? null,
        retain_until: retainUntil || new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString(),
        created_at: new Date().toISOString()
      };
      memDb.publicInquiries.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE PUBLIC_INQUIRY SET STATUS")) {
      const [status, id] = params;
      const rec = memDb.publicInquiries.get(id);
      if (!rec) return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      rec.status = status;
      return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("INSERT INTO SECTOR_CONSULTATION_ATTESTATION")) {
      const [id, tId, sectorKey, workItemRef, applicableGate, signerName, mitigationAction, recordedByPrincipalId] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant write rejected");
      }
      const rec = {
        id,
        tenant_id: tId,
        sector_key: sectorKey,
        work_item_ref: workItemRef,
        applicable_gate: applicableGate,
        signer_name: signerName,
        mitigation_action: mitigationAction,
        recorded_by_principal_id: recordedByPrincipalId,
        recorded_at: new Date().toISOString()
      };
      memDb.sectorConsultations.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("FROM SECTOR_CONSULTATION_ATTESTATION")) {
      let rows = Array.from(memDb.sectorConsultations.values());
      if (this.tenantContext) {
        rows = rows.filter((r) => r.tenant_id === this.tenantContext);
      } else {
        rows = [];
      }
      if (upper.includes("WHERE WORK_ITEM_REF = $1") && params.length > 0) {
        rows = rows.filter((r) => r.work_item_ref === params[0]);
      }
      rows.sort((a, b) => new Date(b.recorded_at).getTime() - new Date(a.recorded_at).getTime());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    if (upper.includes("FROM PUBLIC_INQUIRY")) {
      let rows = Array.from(memDb.publicInquiries.values());
      if (upper.includes("WHERE STATUS = $1") && params.length > 0) {
        rows = rows.filter((r) => r.status === params[0]);
      } else if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter((r) => r.id === params[0]);
      }
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    if (upper.includes("FROM EMAIL_VERIFICATION_TOKEN")) {
      let rows = Array.from(memDb.emailVerificationTokens.values());
      if (upper.includes("WHERE TOKEN_HASH = $1") && params.length > 0) {
        rows = rows.filter((t) => t.token_hash === params[0]);
      } else if (upper.includes("WHERE ACCESS_REQUEST_ID = $1") && params.length > 0) {
        rows = rows.filter((t) => t.access_request_id === params[0]);
      } else if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter((t) => t.id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    if (upper.includes("FROM TERMS_VERSION")) {
      let rows = Array.from(memDb.termsVersions.values());
      if (upper.includes("WHERE ID = $1") && params.length > 0) {
        rows = rows.filter((t) => t.id === params[0]);
      } else if (upper.includes("WHERE DOC_TYPE = $1 AND VERSION = $2") && params.length >= 2) {
        rows = rows.filter((t) => t.doc_type === params[0] && t.version === params[1]);
      }
      rows.sort((a, b) => String(a.doc_type).localeCompare(String(b.doc_type)));
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    if (upper.includes("INSERT INTO TERMS_ACCEPTANCE")) {
      const [id, tId, termsVersionId, docType, version, principalId, subject] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant terms_acceptance write rejected");
      }
      const existing = Array.from(memDb.termsAcceptances.values()).find(
        (a) => a.tenant_id === tId && a.doc_type === docType && a.version === version
      );
      if (existing) {
        return { rows: [existing], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
      }
      const rec = {
        id,
        tenant_id: tId,
        terms_version_id: termsVersionId,
        doc_type: docType,
        version,
        accepted_by_principal_id: principalId,
        accepted_by_subject: subject,
        accepted_at: new Date().toISOString()
      };
      memDb.termsAcceptances.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("FROM TERMS_ACCEPTANCE")) {
      let rows = Array.from(memDb.termsAcceptances.values());
      if (!this.opsMode) {
        if (!this.tenantContext) return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
        rows = rows.filter((a) => a.tenant_id === this.tenantContext);
      } else if (upper.includes("WHERE TENANT_ID = $1") && params.length > 0) {
        rows = rows.filter((a) => a.tenant_id === params[0]);
      }
      rows.sort((a, b) => new Date(b.accepted_at).getTime() - new Date(a.accepted_at).getTime());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    if (upper.includes("INSERT INTO TENANT_ONBOARDING")) {
      const [tId, currentStep, stepsCompleted, status, completedBy, completedAt] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant tenant_onboarding write rejected");
      }
      const existing = memDb.tenantOnboardings.get(tId);
      const parsedSteps = typeof stepsCompleted === "string" ? JSON.parse(stepsCompleted) : (stepsCompleted ?? {});
      if (existing && upper.includes("ON CONFLICT (TENANT_ID) DO NOTHING")) {
        return { rows: [], rowCount: 0, command: "INSERT", oid: 0, fields: [] };
      }
      const rec = {
        tenant_id: tId,
        current_step: Number(currentStep ?? existing?.current_step ?? 1),
        steps_completed: parsedSteps,
        status: status || existing?.status || "IN_PROGRESS",
        completed_by_principal_id: completedBy ?? existing?.completed_by_principal_id ?? null,
        completed_at: completedAt ?? existing?.completed_at ?? null,
        updated_at: new Date().toISOString()
      };
      memDb.tenantOnboardings.set(tId, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("UPDATE TENANT_ONBOARDING SET")) {
      const tId = params[params.length - 1];
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant tenant_onboarding update rejected");
      }
      const rec = memDb.tenantOnboardings.get(tId);
      if (!rec) return { rows: [], rowCount: 0, command: "UPDATE", oid: 0, fields: [] };
      if (upper.includes("COMPLETED_BY_PRINCIPAL_ID")) {
        rec.status = "COMPLETED";
        rec.current_step = 8;
        rec.completed_by_principal_id = params[0];
        rec.completed_at = new Date().toISOString();
        rec.updated_at = new Date().toISOString();
      } else {
        rec.current_step = Number(params[0]);
        rec.steps_completed = typeof params[1] === "string" ? JSON.parse(params[1]) : params[1];
        rec.updated_at = new Date().toISOString();
      }
      return { rows: [rec], rowCount: 1, command: "UPDATE", oid: 0, fields: [] };
    }

    if (upper.includes("FROM TENANT_ONBOARDING")) {
      let rows = Array.from(memDb.tenantOnboardings.values());
      if (!this.opsMode) {
        if (!this.tenantContext) return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
        rows = rows.filter((o) => o.tenant_id === this.tenantContext);
      } else if (upper.includes("WHERE TENANT_ID = $1") && params.length > 0) {
        rows = rows.filter((o) => o.tenant_id === params[0]);
      }
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    if (upper.includes("INSERT INTO TENANT_OFFBOARDING_REQUEST")) {
      const [id, tId, principalId, subject, reason, activeHoldsCount, retentionSnap, status] = params;
      if (this.tenantContext && tId !== this.tenantContext) {
        throw new Error("RLS WITH CHECK violation: cross-tenant offboarding request rejected");
      }
      const now = new Date().toISOString();
      const rec = {
        id,
        tenant_id: tId,
        requested_by_principal_id: principalId,
        requested_by_subject: subject,
        reason,
        active_legal_holds_count: Number(activeHoldsCount ?? 0),
        retention_classes_snapshot: typeof retentionSnap === "string" ? JSON.parse(retentionSnap) : (retentionSnap ?? []),
        status: status || "REQUESTED",
        created_at: now,
        updated_at: now
      };
      memDb.tenantOffboardingRequests.set(id, rec);
      return { rows: [rec], rowCount: 1, command: "INSERT", oid: 0, fields: [] };
    }

    if (upper.includes("FROM TENANT_OFFBOARDING_REQUEST")) {
      let rows = Array.from(memDb.tenantOffboardingRequests.values());
      if (!this.opsMode) {
        if (!this.tenantContext) return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
        rows = rows.filter((o) => o.tenant_id === this.tenantContext);
      } else if (upper.includes("WHERE TENANT_ID = $1") && params.length > 0) {
        rows = rows.filter((o) => o.tenant_id === params[0]);
      }
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    }

    return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
  }

  release() {
    this.tenantContext = null;
    this.releaseHeldLocks();
  }
}

