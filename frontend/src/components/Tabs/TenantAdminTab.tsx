// frontend/src/components/Tabs/TenantAdminTab.tsx
// Tenant Admin Console (Step 3 & Step 4):
// Scoped strictly to the caller's own tenant via /api/v2/tenant-admin/* + tenant routes:
// 1. Users & Roles (effective dates, recheck approver authority, deactivate/reactivate)
// 2. OIDC Invitations (create, list masked emails, revoke)
// 3. Organization Structure (create & edit/reparent units/teams)
// 4. Connections (create, Suspend, Resume, Disconnect permanently with confirm dialog, receipts)
// 5. Sector Settings (vocabulary & demand windows view; preview packs disabled)
// 6. Data Lifecycle (retention classes with placeholder labels, legal holds, rights requests, evidence packages)
// 7. Own Audit Log (searchable/filterable) & Usage (AI quota, entitlements, connector health)

import { useState, useEffect, useCallback, type FormEvent } from "react";
import {
  api,
  ApiError,
  fetchTenantAdminUsers,
  assignTenantAdminMembership,
  endTenantAdminMembership,
  setTenantAdminUserStatus,
  revokeTenantUserSessions,
  fetchTenantInvitations,
  createTenantInvitation,
  resendTenantInvitation,
  revokeTenantInvitation,
  updateTenantOrganization,
  fetchTenantAdminAudit,
  fetchTenantAdminRightsRequests,
  fetchTenantAdminUsage,
  fetchSourceContracts,
  fetchConnections,
  registerConnection,
  setConnectionState,
  fetchRetentionState,
  placeLegalHold,
  releaseLegalHold,
  submitRightsRequest,
  updateTenantTimezone,
  PRESET_TENANTS,
  type Organization,
  type AuditEvent,
  type TenantSectorProfile,
  type TenantAdminUserRecord,
  type TenantInvitationRecord,
  type TenantUsageOverview,
  type SourceContract,
  type Connection,
  type RetentionState
} from "../../api/client";
import { StateView, type ViewState } from "../StateView";
import { SectorPackSelector } from "../SectorPackSelector";
import { ConfirmWithReasonDialog } from "../Admin/AdminDialogs";
import { OnboardingWizardPanel } from "./OnboardingWizardPanel";
import { Badge, PageHeader } from "../ui";
import { formatTenantDate } from "../../utils/datetime";
import { TenantAdminAccountPanel } from "./tenant-admin/TenantAdminAccountPanel";
import { TenantAdminLifecyclePanel } from "./tenant-admin/TenantAdminLifecyclePanel";
import { TenantAdminAuditPanel, TenantAdminUsagePanel } from "./tenant-admin/TenantAdminAuditUsagePanel";
import { DEFAULT_TENANT_TIMEZONE } from "../../utils/datetime";

interface TenantAdminTabProps {
  currentTenant: typeof PRESET_TENANTS[0];
  token: string | null;
  organizations: Organization[];
  sectorProfile?: TenantSectorProfile | null;
  allowedActions?: string[];
  displayTimezone?: string | null;
  initialSection?: TenantAdminSection;
  onSectorProfileChange?: (profile: TenantSectorProfile) => void;
  onRefresh: () => void | Promise<void>;
}

export type TenantAdminSection =
  | "onboarding"
  | "users"
  | "invitations"
  | "organizations"
  | "connections"
  | "sector"
  | "lifecycle"
  | "audit"
  | "usage"
  | "account"
  | "offboarding";

type Feedback = { kind: "success" | "error" | "conflict"; title: string; message: string } | null;

const DOMAIN_ROLES = [
  "EMPLOYER_ADMIN",
  "RISK_OWNER",
  "CONTROL_OWNER",
  "APPROVER",
  "REVIEWER",
  "IMPLEMENTATION_OWNER",
  "DPO",
  "PRIVACY_OFFICER",
  "VIEWER",
  "WORKER_REP"
] as const;

/** Plain-language name and one-line duty for each role, written to match PERMISSION_REGISTRY in backend/src/domains/tenant/auth.ts. */
const ROLE_INFO: Record<string, { label: string; duty: string }> = {
  EMPLOYER_ADMIN: { label: "Employer Admin", duty: "Manages people, invitations and teams. Cannot approve hazards or controls." },
  RISK_OWNER: { label: "Risk Owner", duty: "Owns workplace risk: records hazards, decides on them and approves controls." },
  CONTROL_OWNER: { label: "Control Owner", duty: "Creates controls (the fixes for a hazard) and proposes actions." },
  APPROVER: { label: "Approver", duty: "Approves controls and decides on hazards." },
  REVIEWER: { label: "Reviewer", duty: "Records hazards and checks that controls worked." },
  IMPLEMENTATION_OWNER: { label: "Implementation Owner", duty: "Puts approved controls into practice." },
  DPO: { label: "Data Protection Officer", duty: "Looks after personal data: retention, legal holds and erasure requests." },
  PRIVACY_OFFICER: { label: "Privacy Officer", duty: "Handles retention, legal holds and erasure requests." },
  VIEWER: { label: "Viewer", duty: "Can read records. Cannot change anything." },
  WORKER_REP: { label: "Worker Representative", duty: "Represents workers and can read records." },
  INGESTION_OPERATOR: { label: "Data Import Operator", duty: "Imports work data from connected systems." },
  MEMBER: { label: "Team Member", duty: "Part of the team. No admin powers; counted only in team-level figures, never individually." }
};
const roleLabel = (role: string) => ROLE_INFO[role]?.label ?? role;

const fmt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toISOString().slice(0, 19).replace("T", " ") + " UTC" : "—";
/** A date a person can read at a glance in en-GB tenant/UTC format. The exact time stays in the tooltip via fmt. */
const fmtDay = (iso: string) => formatTenantDate(iso, "UTC");
/** "auth0|user-123" -> { name: "user-123", provider: "auth0" }: the provider says how the person signs in. */
const splitSubject = (subject: string) => {
  const bar = subject.indexOf("|");
  return bar > 0 ? { name: subject.slice(bar + 1), provider: subject.slice(0, bar) } : { name: subject, provider: null };
};
const newKey = () => `idem-${crypto.randomUUID()}`;

export function TenantAdminTab({
  currentTenant,
  token,
  organizations,
  sectorProfile,
  allowedActions,
  displayTimezone,
  initialSection,
  onSectorProfileChange,
  onRefresh
}: TenantAdminTabProps) {
  const [section, setSection] = useState<TenantAdminSection>(initialSection || "users");
  const [lastInitialSection, setLastInitialSection] = useState<TenantAdminSection | undefined>(initialSection);
  const [selectedTimezone, setSelectedTimezone] = useState<string>(displayTimezone || DEFAULT_TENANT_TIMEZONE);
  const [lastPropTimezone, setLastPropTimezone] = useState<string | null | undefined>(displayTimezone);

  if (initialSection && initialSection !== lastInitialSection) {
    setLastInitialSection(initialSection);
    setSection(initialSection);
  }
  if (displayTimezone && displayTimezone !== lastPropTimezone) {
    setLastPropTimezone(displayTimezone);
    setSelectedTimezone(displayTimezone);
  }
  const [previewTimestamp] = useState<string>(() => new Date().toISOString());
  const [savingTimezone, setSavingTimezone] = useState(false);

  const handleSaveTimezone = async () => {
    if (!token) return;
    setSavingTimezone(true);
    try {
      const res = await updateTenantTimezone(token, selectedTimezone);
      setFeedback({
        kind: "success",
        title: "Time Zone Updated",
        message: `Tenant display time zone updated to ${res.displayTimezone}.`
      });
      await Promise.resolve(onRefresh());
    } catch (err: unknown) {
      setFeedback({
        kind: "error",
        title: "Time Zone Update Failed",
        message: err instanceof ApiError ? `${err.message} (Request ID: ${err.requestId})` : "Failed to update time zone."
      });
    } finally {
      setSavingTimezone(false);
    }
  };
  const [viewState, setViewState] = useState<ViewState>({ kind: "loading", message: "Loading Tenant Admin workspace..." });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const [users, setUsers] = useState<TenantAdminUserRecord[]>([]);
  const [invitations, setInvitations] = useState<TenantInvitationRecord[]>([]);
  const [contracts, setContracts] = useState<SourceContract[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [retention, setRetention] = useState<RetentionState | null>(null);
  const [rightsHistory, setRightsHistory] = useState<any[]>([]);
  const [auditItems, setAuditItems] = useState<AuditEvent[]>([]);
  const [usage, setUsage] = useState<TenantUsageOverview | null>(null);

  // Confirm dialog state
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    impactText: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: (reason: string) => Promise<void>;
  } | null>(null);

  // Role assignment form
  const [roleSubject, setRoleSubject] = useState("");
  const [roleOrgId, setRoleOrgId] = useState(organizations[0]?.id || "");
  const [roleName, setRoleName] = useState<string>("REVIEWER");
  const [roleValidFrom, setRoleValidFrom] = useState("");
  const [roleValidTo, setRoleValidTo] = useState("");
  const [roleReason, setRoleReason] = useState("");

  // OIDC invitation form
  const [invEmail, setInvEmail] = useState("");
  const [invOrgId, setInvOrgId] = useState(organizations[0]?.id || "");
  const [invRole, setInvRole] = useState<string>("REVIEWER");
  const [invDays, setInvDays] = useState("2");
  const [invReason, setInvReason] = useState("");
  const [lastIssuedInvite, setLastIssuedInvite] = useState<{ maskedEmail: string; inviteToken?: string; invitePath?: string; expiresAt: string } | null>(null);
  const [resendingInvite, setResendingInvite] = useState<TenantInvitationRecord | null>(null);
  const [resendEmail, setResendEmail] = useState("");
  const [resendHours, setResendHours] = useState("48");
  const [resendReason, setResendReason] = useState("Resend single-use invitation link");

  // Org structure form
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgParentId, setNewOrgParentId] = useState("");
  const [editingOrg, setEditingOrg] = useState<{ id: string; name: string; parentId: string; version: number } | null>(null);
  const [editOrgReason, setEditOrgReason] = useState("");

  // Connection form
  const [selectedContractId, setSelectedContractId] = useState("");

  // Lifecycle forms
  const [holdRef, setHoldRef] = useState("");
  const [holdReason, setHoldReason] = useState("");
  const [rightsSubjectRef, setRightsSubjectRef] = useState("");

  // Audit search filters
  const [auditQuery, setAuditQuery] = useState("");
  const [auditCommand, setAuditCommand] = useState("");

  const canManageUsers = !allowedActions || allowedActions.includes("tenant.users.manage");
  const canManageInvites = !allowedActions || allowedActions.includes("tenant.invitations.manage");
  const canManageOrgs = !allowedActions || allowedActions.includes("tenant.organization.manage") || allowedActions.includes("organization.create");

  const loadAll = useCallback(async (tok: string) => {
    const [uRes, invRes, ctrRes, connRes, retRes, rrRes, audRes, useRes] = await Promise.all([
      fetchTenantAdminUsers(tok),
      fetchTenantInvitations(tok),
      fetchSourceContracts(tok).catch(() => []),
      fetchConnections(tok).catch(() => []),
      fetchRetentionState(tok).catch(() => null),
      fetchTenantAdminRightsRequests(tok).catch(() => ({ tenantId: "", items: [] })),
      fetchTenantAdminAudit(tok),
      fetchTenantAdminUsage(tok).catch(() => null)
    ]);
    return { uRes, invRes, ctrRes, connRes, retRes, rrRes, audRes, useRes };
  }, []);

  const applyAll = useCallback(
    (data: Awaited<ReturnType<typeof loadAll>>) => {
      setUsers(data.uRes.items);
      setInvitations(data.invRes.items);
      setContracts(data.ctrRes);
      setConnections(data.connRes);
      setRetention(data.retRes);
      setRightsHistory(data.rrRes.items);
      setAuditItems(data.audRes.items);
      setUsage(data.useRes);
      setViewState({ kind: "ok" });
    },
    []
  );

  const reload = useCallback(async () => {
    if (!token) return;
    try {
      const data = await loadAll(token);
      applyAll(data);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        if (err.status === 401 && /mfa|multi-factor/i.test(err.message)) {
          setViewState({
            kind: "failed",
            requestId: err.requestId,
            message: "Multi-factor authentication (MFA) is required for Tenant Admin access. Sign out and re-authenticate with MFA through your identity provider."
          });
        } else if (err.status === 401 || err.status === 403) {
          setViewState({ kind: "unauthorized" });
        } else {
          setViewState({ kind: "failed", requestId: err.requestId, message: err.message });
        }
      } else {
        setViewState({ kind: "failed", requestId: "client-error", message: "Could not load Tenant Admin data." });
      }
    }
  }, [token, loadAll, applyAll]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void loadAll(token)
      .then((data) => {
        if (!cancelled) applyAll(data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError) {
          if (err.status === 401 && /mfa|multi-factor/i.test(err.message)) {
            setViewState({
              kind: "failed",
              requestId: err.requestId,
              message: "Multi-factor authentication (MFA) is required for Tenant Admin access. Sign out and re-authenticate with MFA through your identity provider."
            });
          } else if (err.status === 401 || err.status === 403) {
            setViewState({ kind: "unauthorized" });
          } else {
            setViewState({ kind: "failed", requestId: err.requestId, message: err.message });
          }
        } else {
          setViewState({ kind: "failed", requestId: "client-error", message: "Could not load Tenant Admin data." });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, loadAll, applyAll]);

  const effectiveOrgId = roleOrgId || organizations[0]?.id || "";
  const effectiveInvOrgId = invOrgId || organizations[0]?.id || "";

  const runAction = async (title: string, fn: () => Promise<string>) => {
    setBusy(true);
    try {
      const message = await fn();
      setFeedback({ kind: "success", title, message });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        if (err.status === 409) {
          setFeedback({
            kind: "conflict",
            title: "Conflict (409) — Reload and retry",
            message: `${err.message} Reload latest state before retrying. (Request ID: ${err.requestId})`
          });
        } else {
          setFeedback({
            kind: "error",
            title: `Refused [${err.code}]`,
            message: `${err.message} (Request ID: ${err.requestId})`
          });
        }
      } else {
        setFeedback({
          kind: "error",
          title: "Action Failed",
          message: err instanceof Error ? err.message : "Unexpected error."
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAssignRole = (e: FormEvent) => {
    e.preventDefault();
    if (!token || !roleSubject.trim() || !effectiveOrgId || roleReason.trim().length < 5) return;
    void runAction("Role membership assigned", async () => {
      const res = await assignTenantAdminMembership(
        {
          externalSubject: roleSubject.trim(),
          organizationId: effectiveOrgId,
          domainRole: roleName,
          validFrom: roleValidFrom ? new Date(roleValidFrom).toISOString() : undefined,
          validTo: roleValidTo ? new Date(roleValidTo).toISOString() : null,
          reason: roleReason.trim()
        },
        newKey(),
        token
      );
      setRoleSubject("");
      setRoleReason("");
      await reload();
      return `Assigned ${res.domainRole} to ${res.externalSubject} effective ${fmt(res.validFrom)} (approver authority: ${res.grantsApproverAuthority ? "YES" : "NO"}).`;
    });
  };

  const handleCreateInvitation = (e: FormEvent) => {
    e.preventDefault();
    if (!token || !invEmail.trim() || !effectiveInvOrgId || invReason.trim().length < 5) return;
    void runAction("OIDC invitation created", async () => {
      const inv = await createTenantInvitation(
        {
          email: invEmail.trim(),
          organizationId: effectiveInvOrgId,
          domainRole: invRole,
          expiresInDays: Number(invDays) || 7,
          reason: invReason.trim()
        },
        newKey(),
        token
      );
      setInvEmail("");
      setInvReason("");
      setLastIssuedInvite({
        maskedEmail: inv.maskedEmail,
        inviteToken: inv.inviteToken,
        invitePath: inv.invitePath,
        expiresAt: inv.expiresAt
      });
      await reload();
      return `Created OIDC invitation for ${inv.maskedEmail} as ${inv.domainRole} (expires ${fmt(inv.expiresAt)}).`;
    });
  };

  const handleResendInvitation = (e: FormEvent) => {
    e.preventDefault();
    if (!token || !resendingInvite || !resendEmail.trim() || resendReason.trim().length < 5) return;
    void runAction("Invitation resent (previous link cancelled)", async () => {
      const inv = await resendTenantInvitation(
        resendingInvite.id,
        {
          email: resendEmail.trim(),
          expiresInHours: Number(resendHours) || 48,
          reason: resendReason.trim()
        },
        newKey(),
        token
      );
      setLastIssuedInvite({
        maskedEmail: inv.maskedEmail,
        inviteToken: inv.inviteToken,
        invitePath: inv.invitePath,
        expiresAt: inv.expiresAt
      });
      setResendingInvite(null);
      setResendEmail("");
      await reload();
      return `Cancelled previous link and issued a fresh single-use invitation for ${inv.maskedEmail} (expires ${fmt(inv.expiresAt)}).`;
    });
  };

  const handleCreateOrg = (e: FormEvent) => {
    e.preventDefault();
    if (!token || !newOrgName.trim()) return;
    void runAction("Organization unit created", async () => {
      const res = await api<Organization>("/api/v2/organizations", {
        method: "POST",
        token,
        idempotencyKey: newKey(),
        body: JSON.stringify({
          name: newOrgName.trim(),
          ...(newOrgParentId ? { parentId: newOrgParentId } : {})
        })
      });
      setNewOrgName("");
      await Promise.resolve(onRefresh());
      await reload();
      return `Created unit "${res.name}" (${res.id.slice(0, 8)}...).`;
    });
  };

  const handleSaveOrgEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!token || !editingOrg || editOrgReason.trim().length < 5) return;
    void runAction("Organization updated", async () => {
      const res = await updateTenantOrganization(
        editingOrg.id,
        {
          name: editingOrg.name.trim(),
          parentId: editingOrg.parentId || null,
          reason: editOrgReason.trim()
        },
        newKey(),
        token,
        editingOrg.version
      );
      setEditingOrg(null);
      setEditOrgReason("");
      await Promise.resolve(onRefresh());
      await reload();
      return `Updated organization "${res.name}" to v${res.version}.`;
    });
  };

  const handleConnectionTransition = (c: Connection, action: "suspend" | "resume" | "disconnect") => {
    if (!token) return;
    const isTerminal = action === "disconnect";
    setConfirmDialog({
      title: isTerminal ? `Disconnect Permanently: ${c.source}` : `${action === "suspend" ? "Suspend" : "Resume"} Connection: ${c.source}`,
      impactText: isTerminal
        ? "Disconnecting permanently is terminal and cannot be undone. Existing ledger records remain governed by retention and legal holds."
        : action === "suspend"
          ? "Suspending pauses ingestion batches until resumed."
          : "Resuming re-enables ingestion on this connection.",
      confirmLabel: isTerminal ? "Disconnect Permanently" : action === "suspend" ? "Suspend" : "Resume",
      destructive: isTerminal,
      onConfirm: async () => {
        setConfirmDialog(null);
        await runAction(`Connection ${action}`, async () => {
          await setConnectionState(c.id, action, token);
          await reload();
          return `Connection ${c.source} (${c.id.slice(0, 8)}...) transitioned via ${action}.`;
        });
      }
    });
  };

  const handleSearchAudit = (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    void runAction("Tenant audit log filtered", async () => {
      const res = await fetchTenantAdminAudit(token, {
        q: auditQuery.trim() || undefined,
        command: auditCommand.trim() || undefined
      });
      setAuditItems(res.items);
      return `Found ${res.items.length} audit event(s) for ${currentTenant.name}.`;
    });
  };

  return (
    <div className="tab-pane">
      <div className="ds-card">
        <PageHeader
          headingLevel="h2"
          title={`Tenant Admin Console — ${currentTenant.name}`}
          description="Customer administration strictly isolated to your tenant. Cannot see other tenants, cannot change the privacy floor, and does not grant hazard or control approval authority from the admin role alone."
          badge={<Badge tone="aubergine">TENANT ISOLATED (FORCE RLS)</Badge>}
        />

        <div className="ds-kpi-grid" style={{ margin: "0.85rem 0 1rem 0" }}>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Workspace People</span>
            <span className="ds-kpi-value">{users.length}</span>
            <span className="ds-kpi-meta">{users.filter((u) => u.active).length} active</span>
          </div>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">OIDC Invitations</span>
            <span className="ds-kpi-value">{invitations.length}</span>
            <span className="ds-kpi-meta">{invitations.filter((i) => i.status === "PENDING").length} pending</span>
          </div>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Org Units</span>
            <span className="ds-kpi-value">{organizations.length}</span>
            <span className="ds-kpi-meta">Scoped under Forced RLS</span>
          </div>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Connections</span>
            <span className="ds-kpi-value">{connections.length}</span>
            <span className="ds-kpi-meta">{connections.filter((c) => c.state === "ACTIVE" || c.state === "RESUMED").length} ingestable</span>
          </div>
        </div>

        <div className="tabs-navigation" role="tablist" aria-label="Tenant Admin Sections" style={{ marginBottom: "1rem", padding: 0 }}>
          {([
            ["onboarding", "Onboarding Wizard"],
            ["users", "Users & Roles"],
            ["invitations", "OIDC Invitations"],
            ["organizations", "Organization Structure"],
            ["connections", "Connections"],
            ["sector", "Sector Settings"],
            ["lifecycle", "Data Lifecycle"],
            ["audit", "Own Audit Log"],
            ["usage", "Usage & Quotas"],
            ["account", "Account & Sessions"],
            ["offboarding", "Offboarding"]
          ] as Array<[TenantAdminSection, string]>).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={section === key}
              className={`tab-button ${section === key ? "active" : ""}`}
              onClick={() => setSection(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {feedback && (
          <div
            className={`feedback-alert ${feedback.kind === "success" ? "alert-success" : "alert-error"}`}
            role={feedback.kind === "success" ? "status" : "alert"}
            style={{ marginBottom: "1rem" }}
          >
            <strong>{feedback.title}:</strong> {feedback.message}
          </div>
        )}

        <StateView state={viewState}>
          {section === "onboarding" && (
            <OnboardingWizardPanel token={token} mode="onboarding" />
          )}

          {section === "account" && (
            <TenantAdminAccountPanel
              token={token}
              selectedTimezone={selectedTimezone}
              onChangeSelectedTimezone={setSelectedTimezone}
              savingTimezone={savingTimezone}
              previewTimestamp={previewTimestamp}
              onSaveTimezone={handleSaveTimezone}
            />
          )}

          {section === "offboarding" && (
            <OnboardingWizardPanel token={token} mode="offboarding" />
          )}

          {section === "users" && (
            <section>
              <h3>People &amp; Roles</h3>
              <p className="card-desc" style={{ marginBottom: "0.75rem" }}>
                Everyone who belongs to this workspace, what they are allowed to do, and since when.
                {" "}{users.length} {users.length === 1 ? "person" : "people"}
                {" · "}{users.filter((u) => u.active).length} can sign in
                {" · "}{users.filter((u) => u.hasApprovalAuthorityNow).length} can approve hazards and controls.
              </p>
              {!canManageUsers && (
                <div className="callout-info" style={{ marginBottom: "1rem" }}>
                  You can view this list but not change it. Only an <strong>Employer Admin</strong> can give or end roles, sign people out, or deactivate accounts.
                </div>
              )}

              <details style={{ marginBottom: "1rem" }}>
                <summary style={{ cursor: "pointer", fontWeight: 600 }}>How to read this table</summary>
                <ul style={{ margin: "0.5rem 0 0 1.25rem", lineHeight: 1.6 }}>
                  <li><strong>Person</strong>: the login ID from your company sign-in, such as <code>auth0|…</code>. Use it exactly as shown when assigning a role. A service account is a system, not a person.</li>
                  <li><strong>Can sign in?</strong>: a deactivated account cannot sign in, but its past actions stay in the audit log.</li>
                  <li><strong>Can approve?</strong>: only a Risk Owner or Approver can approve hazards and controls. Being an admin does not give this power.</li>
                  <li><strong>Role</strong>: what the person does here and the dates it applies. "Since" with no end date means the role is ongoing. Ended roles stay listed so the history is never lost.</li>
                </ul>
                <ul style={{ margin: "0.5rem 0 0 1.25rem", lineHeight: 1.6 }}>
                  {Object.entries(ROLE_INFO).map(([code, info]) => (
                    <li key={code}><strong>{info.label}</strong>: {info.duty}</li>
                  ))}
                </ul>
              </details>

              {canManageUsers && (
                <form onSubmit={handleAssignRole} style={{ display: "grid", gridTemplateColumns: "1.5fr 1.2fr 1fr 1fr 1fr 1.5fr auto", gap: "0.5rem", alignItems: "end", marginBottom: "1.25rem" }}>
                  <div>
                    <label htmlFor="ta-role-subject" className="context-label">Principal Subject</label>
                    <input id="ta-role-subject" className="select-control" style={{ width: "100%" }} value={roleSubject} onChange={(e) => setRoleSubject(e.target.value)} placeholder="auth0|user-approver" required />
                  </div>
                  <div>
                    <label htmlFor="ta-role-org" className="context-label">Unit / Team</label>
                    <select id="ta-role-org" className="select-control" style={{ width: "100%" }} value={effectiveOrgId} onChange={(e) => setRoleOrgId(e.target.value)}>
                      {organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ta-role-name" className="context-label">Role</label>
                    <select id="ta-role-name" className="select-control" style={{ width: "100%" }} value={roleName} onChange={(e) => setRoleName(e.target.value)}>
                      {DOMAIN_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ta-role-from" className="context-label">Effective From</label>
                    <input id="ta-role-from" type="datetime-local" className="select-control" style={{ width: "100%" }} value={roleValidFrom} onChange={(e) => setRoleValidFrom(e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="ta-role-to" className="context-label">Effective Until</label>
                    <input id="ta-role-to" type="datetime-local" className="select-control" style={{ width: "100%" }} value={roleValidTo} onChange={(e) => setRoleValidTo(e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="ta-role-reason" className="context-label">Reason (min 5)</label>
                    <input id="ta-role-reason" className="select-control" style={{ width: "100%" }} value={roleReason} onChange={(e) => setRoleReason(e.target.value)} minLength={5} required />
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={busy}>Assign Role</button>
                </form>
              )}

              <div className="ds-table-wrap">
                <table className="ds-table">
                  <thead>
                    <tr><th>Person</th><th>Can sign in?</th><th>Can approve?</th><th>Role</th><th>Actions</th></tr>
                  </thead>
                  <tbody>
                    {users.map((u) => {
                      const { provider } = splitSubject(u.externalSubject);
                      return (
                        <tr key={u.principalId}>
                          <td title={`Record version ${u.version}`}>
                            {/* The full login ID stays visible: the Assign Role form needs it exactly as shown. */}
                            <code>{u.externalSubject}</code>
                            <br />
                            <small style={{ color: "var(--muted-text)" }}>
                              {u.kind === "WORKLOAD" ? "Service account (a system, not a person)" : provider ? `Signs in with ${provider}` : "Person"}
                            </small>
                          </td>
                          <td>
                            <span className={`badge ${u.active ? "badge-success" : "badge-dark"}`}>{u.active ? "Yes" : "No"}</span>
                            {!u.active && u.deactivatedAt && (
                              <><br /><small style={{ color: "var(--muted-text)" }} title={fmt(u.deactivatedAt)}>Deactivated {fmtDay(u.deactivatedAt)}</small></>
                            )}
                          </td>
                          <td>
                            <span className={`badge ${u.hasApprovalAuthorityNow ? "badge-aubergine" : "badge-dark"}`}>
                              {u.hasApprovalAuthorityNow ? "Yes" : "No"}
                            </span>
                            {u.hasApprovalAuthorityNow && (
                              <><br /><small style={{ color: "var(--muted-text)" }}>as {u.activeApproverRoles.map(roleLabel).join(", ")}</small></>
                            )}
                          </td>
                          <td>
                            {u.memberships.length === 0 && <small style={{ color: "var(--muted-text)" }}>No role</small>}
                            {u.memberships.map((m) => {
                              const upcoming = !m.activeNow && new Date(m.validFrom).getTime() > Date.now();
                              return (
                                <div key={m.membershipId} style={{ marginBottom: "0.4rem", opacity: m.activeNow ? 1 : 0.65 }}>
                                  <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
                                    <strong title={`${m.domainRole}: ${ROLE_INFO[m.domainRole]?.duty ?? ""}`}>{roleLabel(m.domainRole)}</strong>
                                    {!m.activeNow && <span className="badge badge-dark">{upcoming ? "Not started" : "Ended"}</span>}
                                  </div>
                                  <small style={{ color: "var(--muted-text)" }} title={`${fmt(m.validFrom)} → ${m.validTo ? fmt(m.validTo) : "no end date"}`}>
                                    {m.validTo ? `${fmtDay(m.validFrom)} – ${fmtDay(m.validTo)}` : `Since ${fmtDay(m.validFrom)}`}
                                  </small>
                                  {canManageUsers && m.activeNow && (
                                    <button
                                      type="button"
                                      className="btn btn-secondary btn-sm"
                                      style={{ marginLeft: "0.5rem" }}
                                      onClick={() =>
                                        setConfirmDialog({
                                          title: `End Role Membership (${m.domainRole})`,
                                          impactText: `Ends ${m.domainRole} for ${u.externalSubject} immediately and rechecks remaining control/hazard approver authority.`,
                                          confirmLabel: "End Membership",
                                          destructive: true,
                                          onConfirm: async (reason) => {
                                            setConfirmDialog(null);
                                            if (!token) return;
                                            await runAction("Membership ended", async () => {
                                              const res = await endTenantAdminMembership(m.membershipId, { reason }, newKey(), token, m.version);
                                              await reload();
                                              return `Ended ${res.endedRole} (remaining approval authority: ${res.retainsApprovalAuthorityAfterEnd ? "YES" : "NO"}).`;
                                            });
                                          }
                                        })
                                      }
                                      disabled={busy}
                                    >
                                      End Role
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </td>
                          <td>
                            {!canManageUsers && <small style={{ color: "var(--muted-text)" }}>Employer Admin only</small>}
                            {canManageUsers && (
                              <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() =>
                                    setConfirmDialog({
                                      title: `Force Sign Out: ${u.externalSubject}`,
                                      impactText: "Immediately revokes all active server sessions and refresh tokens for this user in this tenant.",
                                      confirmLabel: "Force Sign Out",
                                      destructive: true,
                                      onConfirm: async (reason) => {
                                        setConfirmDialog(null);
                                        if (!token) return;
                                        await runAction("User sessions revoked", async () => {
                                          const res = await revokeTenantUserSessions(u.principalId, reason, newKey(), token);
                                          await reload();
                                          return `Revoked ${res.revokedSessions} active session(s) for ${u.externalSubject}.`;
                                        });
                                      }
                                    })
                                  }
                                  disabled={busy}
                                >
                                  Force Sign Out
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() =>
                                    setConfirmDialog({
                                      title: u.active ? `Deactivate User: ${u.externalSubject}` : `Reactivate User: ${u.externalSubject}`,
                                      impactText: u.active
                                        ? "Deactivating immediately revokes active sessions and blocks future sign-ins while retaining immutable audit attribution."
                                        : "Reactivating restores sign-in access for active memberships.",
                                      confirmLabel: u.active ? "Deactivate User" : "Reactivate User",
                                      destructive: u.active,
                                      onConfirm: async (reason) => {
                                        setConfirmDialog(null);
                                        if (!token) return;
                                        await runAction(u.active ? "User deactivated" : "User reactivated", async () => {
                                          const res = await setTenantAdminUserStatus(
                                            u.principalId,
                                            u.active ? "deactivate" : "reactivate",
                                            reason,
                                            newKey(),
                                            token,
                                            u.version
                                          );
                                          await reload();
                                          return `User ${u.externalSubject} is now ${res.active ? "ACTIVE" : "DEACTIVATED"} (v${res.version}).`;
                                        });
                                      }
                                    })
                                  }
                                  disabled={busy}
                                >
                                  {u.active ? "Deactivate" : "Reactivate"}
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {section === "invitations" && (
            <section>
              <h3>OIDC Invitations</h3>
              {canManageInvites && (
                <form onSubmit={handleCreateInvitation} style={{ display: "grid", gridTemplateColumns: "1.5fr 1.2fr 1fr 0.7fr 1.5fr auto", gap: "0.5rem", alignItems: "end", marginBottom: "1.25rem" }}>
                  <div>
                    <label htmlFor="inv-email" className="context-label">Invitee Work Email</label>
                    <input id="inv-email" type="email" className="select-control" style={{ width: "100%" }} value={invEmail} onChange={(e) => setInvEmail(e.target.value)} placeholder="alex.patel@example.org" required />
                  </div>
                  <div>
                    <label htmlFor="inv-org" className="context-label">Organization Unit</label>
                    <select id="inv-org" className="select-control" style={{ width: "100%" }} value={effectiveInvOrgId} onChange={(e) => setInvOrgId(e.target.value)}>
                      {organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="inv-role" className="context-label">Assigned Role</label>
                    <select id="inv-role" className="select-control" style={{ width: "100%" }} value={invRole} onChange={(e) => setInvRole(e.target.value)}>
                      {DOMAIN_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="inv-days" className="context-label">Expiry (Days)</label>
                    <input id="inv-days" type="number" min={1} max={30} className="select-control" style={{ width: "100%" }} value={invDays} onChange={(e) => setInvDays(e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="inv-reason" className="context-label">Reason (min 5)</label>
                    <input id="inv-reason" className="select-control" style={{ width: "100%" }} value={invReason} onChange={(e) => setInvReason(e.target.value)} minLength={5} required />
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={busy}>Send OIDC Invite</button>
                </form>
              )}

              {lastIssuedInvite && (
                <div className="feedback-alert alert-success" role="status" style={{ marginBottom: "1rem" }}>
                  <strong>Single-Use Signed Invitation Link ({lastIssuedInvite.maskedEmail})</strong>
                  <div>Expires: {fmt(lastIssuedInvite.expiresAt)}</div>
                  {lastIssuedInvite.invitePath && <div>Path: <code>{lastIssuedInvite.invitePath}</code></div>}
                  {lastIssuedInvite.inviteToken && (
                    <div style={{ wordBreak: "break-all", fontFamily: "monospace", fontSize: "0.8rem" }}>
                      Token: {lastIssuedInvite.inviteToken}
                    </div>
                  )}
                </div>
              )}

              {resendingInvite && (
                <form onSubmit={handleResendInvitation} className="ds-card" style={{ background: "var(--ds-surface-muted, #F8FAFC)", marginBottom: "1rem" }}>
                  <h4>Resend Invitation ({resendingInvite.maskedEmail} — {resendingInvite.domainRole})</h4>
                  <p className="card-desc">Resending cancels the previous single-use link and issues a fresh signed link bound to this email.</p>
                  <div style={{ display: "grid", gridTemplateColumns: "1.6fr 0.7fr 1.6fr auto auto", gap: "0.5rem", alignItems: "end" }}>
                    <div>
                      <label htmlFor="resend-inv-email" className="context-label">Confirm Invitee Work Email</label>
                      <input id="resend-inv-email" type="email" className="select-control" style={{ width: "100%" }} value={resendEmail} onChange={(e) => setResendEmail(e.target.value)} required />
                    </div>
                    <div>
                      <label htmlFor="resend-inv-hours" className="context-label">Expiry (24-72h)</label>
                      <input id="resend-inv-hours" type="number" min={24} max={72} className="select-control" style={{ width: "100%" }} value={resendHours} onChange={(e) => setResendHours(e.target.value)} />
                    </div>
                    <div>
                      <label htmlFor="resend-inv-reason" className="context-label">Reason (min 5)</label>
                      <input id="resend-inv-reason" className="select-control" style={{ width: "100%" }} value={resendReason} onChange={(e) => setResendReason(e.target.value)} minLength={5} required />
                    </div>
                    <button type="submit" className="btn btn-primary" disabled={busy}>Resend Link</button>
                    <button type="button" className="btn btn-secondary" onClick={() => setResendingInvite(null)}>Cancel</button>
                  </div>
                </form>
              )}

              <StateView state={invitations.length === 0 ? { kind: "empty", reason: "No OIDC invitations created for this tenant yet." } : { kind: "ok" }}>
                <div className="ds-table-wrap">
                  <table className="ds-table">
                    <thead>
                      <tr><th>Masked Email</th><th>Role</th><th>Status</th><th>Delivery</th><th>Expires</th><th>Action</th></tr>
                    </thead>
                    <tbody>
                      {invitations.map((inv) => (
                        <tr key={inv.id}>
                          <td className="monospace-badge">{inv.maskedEmail}</td>
                          <td><code>{inv.domainRole}</code></td>
                          <td><span className={`badge ${inv.status === "PENDING" ? "badge-warning" : inv.status === "ACCEPTED" ? "badge-success" : "badge-dark"}`}>{inv.status}</span></td>
                          <td>
                            <span
                              className={`badge ${inv.deliveryStatus === "DELIVERED" || inv.deliveryStatus === "SENT"
                                ? "badge-success"
                                : inv.deliveryStatus === "BOUNCED" || inv.deliveryStatus === "FAILED"
                                  ? "badge-coral"
                                  : "badge-dark"
                                }`}
                            >
                              {inv.deliveryStatus || "PENDING"}
                            </span>
                            {inv.bounceReason && (
                              <div className="text-xs text-muted" style={{ marginTop: "0.2rem" }}>
                                {inv.bounceReason}
                              </div>
                            )}
                          </td>
                          <td>{fmt(inv.expiresAt)}</td>
                          <td>
                            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                              {canManageInvites && inv.status === "PENDING" && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => {
                                      setResendingInvite(inv);
                                      setResendEmail("");
                                      setResendHours("48");
                                    }}
                                    disabled={busy}
                                  >
                                    Resend
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() =>
                                      setConfirmDialog({
                                        title: `Revoke Invitation (${inv.maskedEmail})`,
                                        impactText: "Revoking invalidates this pending OIDC invitation immediately.",
                                        confirmLabel: "Revoke Invitation",
                                        destructive: true,
                                        onConfirm: async (reason) => {
                                          setConfirmDialog(null);
                                          if (!token) return;
                                          await runAction("Invitation revoked", async () => {
                                            await revokeTenantInvitation(inv.id, reason, newKey(), token, inv.version);
                                            await reload();
                                            return `Revoked OIDC invitation for ${inv.maskedEmail}.`;
                                          });
                                        }
                                      })
                                    }
                                    disabled={busy}
                                  >
                                    Revoke
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </StateView>
            </section>
          )}

          {section === "organizations" && (
            <section>
              <h3>Organization Structure (Units &amp; Teams)</h3>
              {canManageOrgs && (
                <form onSubmit={handleCreateOrg} style={{ display: "grid", gridTemplateColumns: "2fr 1.5fr auto", gap: "0.75rem", alignItems: "end", marginBottom: "1rem" }}>
                  <div>
                    <label htmlFor="ta-org-name" className="context-label">New Unit / Team Name</label>
                    <input id="ta-org-name" className="select-control" style={{ width: "100%" }} value={newOrgName} onChange={(e) => setNewOrgName(e.target.value)} placeholder="Operations Delivery Team" required />
                  </div>
                  <div>
                    <label htmlFor="ta-org-parent" className="context-label">Parent Unit (Optional)</label>
                    <select id="ta-org-parent" className="select-control" style={{ width: "100%" }} value={newOrgParentId} onChange={(e) => setNewOrgParentId(e.target.value)}>
                      <option value="">Top-Level Unit</option>
                      {organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                    </select>
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={busy}>Create Unit</button>
                </form>
              )}

              {editingOrg && (
                <form onSubmit={handleSaveOrgEdit} className="ds-card" style={{ background: "var(--ds-surface-muted, #F8FAFC)", marginBottom: "1rem" }}>
                  <h4>Edit Unit (v{editingOrg.version})</h4>
                  <div style={{ display: "grid", gridTemplateColumns: "1.5fr 1.2fr 1.5fr auto auto", gap: "0.5rem", alignItems: "end" }}>
                    <div>
                      <label htmlFor="ta-edit-org-name" className="context-label">Name</label>
                      <input id="ta-edit-org-name" className="select-control" value={editingOrg.name} onChange={(e) => setEditingOrg({ ...editingOrg, name: e.target.value })} required />
                    </div>
                    <div>
                      <label htmlFor="ta-edit-org-parent" className="context-label">Parent</label>
                      <select id="ta-edit-org-parent" className="select-control" value={editingOrg.parentId} onChange={(e) => setEditingOrg({ ...editingOrg, parentId: e.target.value })}>
                        <option value="">Top-Level Unit</option>
                        {organizations.filter((o) => o.id !== editingOrg.id).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="ta-edit-org-reason" className="context-label">Reason (min 5)</label>
                      <input id="ta-edit-org-reason" className="select-control" value={editOrgReason} onChange={(e) => setEditOrgReason(e.target.value)} minLength={5} required />
                    </div>
                    <button type="submit" className="btn btn-primary" disabled={busy}>Save</button>
                    <button type="button" className="btn btn-secondary" onClick={() => setEditingOrg(null)}>Cancel</button>
                  </div>
                </form>
              )}

              <div className="ds-table-wrap">
                <table className="ds-table">
                  <thead><tr><th>Unit / Team Name</th><th>Parent Unit</th><th>ID</th><th>Action</th></tr></thead>
                  <tbody>
                    {organizations.map((o: any) => {
                      const parent = organizations.find((p) => p.id === o.parent_id);
                      return (
                        <tr key={o.id}>
                          <td><strong>{o.name}</strong></td>
                          <td>{parent ? parent.name : "Root"}</td>
                          <td className="monospace-badge">{o.id.slice(0, 12)}...</td>
                          <td>
                            {canManageOrgs && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => {
                                  setEditingOrg({ id: o.id, name: o.name, parentId: o.parent_id || "", version: Number(o.version || 1) });
                                  setEditOrgReason("Unit structure alignment");
                                }}
                              >
                                Edit
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {section === "connections" && (
            <section>
              <h3>Source Connections &amp; Freshness</h3>
              <div style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem", alignItems: "end" }}>
                <div>
                  <label htmlFor="ta-conn-source" className="context-label">Approved Source Contract</label>
                  <select
                    id="ta-conn-source"
                    className="select-control"
                    value={selectedContractId || contracts[0]?.id || ""}
                    onChange={(e) => setSelectedContractId(e.target.value)}
                  >
                    {contracts.map((ct) => (
                      <option key={ct.id} value={ct.id}>
                        {ct.source} ({ct.version})
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    const effectiveContractId = selectedContractId || contracts[0]?.id || "";
                    const contract = contracts.find((ct) => ct.id === effectiveContractId);
                    if (!token || !contract) return;
                    void runAction("Connection registered", async () => {
                      const created = await registerConnection(
                        { source: contract.source, contractId: contract.id, expectedCadenceSeconds: 3600 },
                        newKey(),
                        token
                      );
                      await reload();
                      return `Registered ${created.source} connection (${created.id.slice(0, 8)}...).`;
                    });
                  }}
                  disabled={busy || contracts.length === 0}
                >
                  Register Connection
                </button>
              </div>

              <div className="ds-table-wrap">
                <table className="ds-table">
                  <thead><tr><th>Source</th><th>State</th><th>Last Sync</th><th>Actions</th></tr></thead>
                  <tbody>
                    {connections.map((c) => (
                      <tr key={c.id}>
                        <td><strong>{c.source}</strong><br /><small className="monospace-badge">{c.id.slice(0, 12)}...</small></td>
                        <td><span className={`badge ${c.state === "ACTIVE" || c.state === "RESUMED" ? "badge-success" : "badge-dark"}`}>{c.state}</span></td>
                        <td>{fmt(c.last_success_at)}</td>
                        <td>
                          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                            {c.state !== "DISCONNECTED" && c.state !== "REVOKED" && (
                              <>
                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleConnectionTransition(c, "suspend")} disabled={busy}>Suspend</button>
                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleConnectionTransition(c, "resume")} disabled={busy}>Resume</button>
                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleConnectionTransition(c, "disconnect")} disabled={busy}>Disconnect Permanently</button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {section === "sector" && (
            <section>
              <h3>Sector Vocabulary &amp; Demand Windows</h3>
              <SectorPackSelector
                token={token}
                sectorProfile={sectorProfile}
                onChanged={(p) => onSectorProfileChange?.(p)}
              />
              {sectorProfile && (
                <div className="ds-card" style={{ background: "var(--ds-surface-muted, #F8FAFC)" }}>
                  <h4>Active Pack Vocabulary ({sectorProfile.displayName})</h4>
                  <ul>
                    <li><strong>Work Item:</strong> {sectorProfile.vocabulary.workItem} ({sectorProfile.vocabulary.workItems})</li>
                    <li><strong>Unit Label:</strong> {sectorProfile.vocabulary.unit}</li>
                    <li><strong>Demand Window Label:</strong> {sectorProfile.vocabulary.demandWindow}</li>
                    <li><strong>Supervisor Role Label:</strong> {sectorProfile.vocabulary.supervisor}</li>
                    <li><strong>Demand Windows:</strong> {sectorProfile.demandWindows.join(", ")}</li>
                    <li><strong>High-Demand Windows:</strong> {(sectorProfile.highDemandWindows ?? []).join(", ")}</li>
                  </ul>
                </div>
              )}
            </section>
          )}

          {section === "lifecycle" && (
            <TenantAdminLifecyclePanel
              retention={retention}
              rightsHistory={rightsHistory}
              holdRef={holdRef}
              onChangeHoldRef={setHoldRef}
              holdReason={holdReason}
              onChangeHoldReason={setHoldReason}
              rightsSubjectRef={rightsSubjectRef}
              onChangeRightsSubjectRef={setRightsSubjectRef}
              busy={busy}
              formatDate={fmt}
              onPlaceHold={(e) => {
                e.preventDefault();
                if (!token || !holdRef.trim() || holdReason.trim().length < 5) return;
                void runAction("Legal hold placed", async () => {
                  await placeLegalHold({ dataCategory: "WORK_FACT", caseRef: holdRef.trim(), reason: holdReason.trim() }, newKey(), token);
                  setHoldRef("");
                  setHoldReason("");
                  await reload();
                  return `Placed legal hold for reference ${holdRef.trim()}.`;
                });
              }}
              onSubmitRights={(e) => {
                e.preventDefault();
                if (!token || !rightsSubjectRef.trim()) return;
                void runAction("Rights request submitted", async () => {
                  await submitRightsRequest(rightsSubjectRef.trim(), newKey(), token);
                  setRightsSubjectRef("");
                  await reload();
                  return `Submitted erasure rights request.`;
                });
              }}
              onRequestReleaseHold={(h) =>
                setConfirmDialog({
                  title: `Release Legal Hold (${h.case_ref || h.id.slice(0, 8)})`,
                  impactText: "Releasing this hold allows eligible expired records to follow standard retention rules.",
                  confirmLabel: "Release Hold",
                  onConfirm: async (reason) => {
                    setConfirmDialog(null);
                    if (!token) return;
                    await runAction("Legal hold released", async () => {
                      await releaseLegalHold(h.id, reason, newKey(), token);
                      await reload();
                      return `Released legal hold ${h.id.slice(0, 8)}...`;
                    });
                  }
                })
              }
            />
          )}

          {section === "audit" && (
            <TenantAdminAuditPanel
              auditItems={auditItems}
              auditQuery={auditQuery}
              onChangeAuditQuery={setAuditQuery}
              auditCommand={auditCommand}
              onChangeAuditCommand={setAuditCommand}
              busy={busy}
              formatDate={fmt}
              onSearchAudit={handleSearchAudit}
            />
          )}

          {section === "usage" && (
            <TenantAdminUsagePanel usage={usage} formatDate={fmt} />
          )}
        </StateView>
      </div>

      <ConfirmWithReasonDialog
        open={Boolean(confirmDialog)}
        title={confirmDialog?.title || ""}
        impactText={confirmDialog?.impactText || ""}
        confirmLabel={confirmDialog?.confirmLabel}
        destructive={confirmDialog?.destructive}
        busy={busy}
        onCancel={() => setConfirmDialog(null)}
        onConfirm={(reason) => confirmDialog?.onConfirm(reason)}
      />
    </div>
  );
}
