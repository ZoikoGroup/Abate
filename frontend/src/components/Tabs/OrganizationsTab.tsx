// frontend/src/components/Tabs/OrganizationsTab.tsx
// Stage 4, Screen 10 — Organizations (hierarchy, details, effective memberships where authorized).
import { useEffect, useMemo, useState } from "react";
import {
  api,
  ApiError,
  fetchTenantAdminUsers,
  type Organization,
  type TenantAdminUserRecord,
  type TenantSectorProfile,
  PRESET_TENANTS
} from "../../api/client";
import { getSectorVocabulary } from "../../utils/vocabulary";
import { Badge, Card, DataTable, SearchInput, StateView, type DataTableColumn } from "../ui";
import { SectorPackSelector } from "../SectorPackSelector";
import { buildOrgHierarchy } from "./workspace/workspaceHelpers";

interface OrganizationsTabProps {
  currentTenant: typeof PRESET_TENANTS[0];
  token: string | null;
  organizations: Organization[];
  sectorProfile?: TenantSectorProfile | null;
  tenantName?: string | null;
  canViewMemberships?: boolean;
  onSectorProfileChange?: (profile: TenantSectorProfile) => void;
  onRefresh: () => void;
}

export function OrganizationsTab({
  currentTenant,
  token,
  organizations,
  sectorProfile,
  tenantName,
  canViewMemberships = false,
  onSectorProfileChange,
  onRefresh
}: OrganizationsTabProps) {
  const vocab = getSectorVocabulary(sectorProfile);
  const displayTenantName = tenantName || currentTenant.name;
  const [orgName, setOrgName] = useState("");
  const [orgSearch, setOrgSearch] = useState("");
  const [viewMode, setViewMode] = useState<"hierarchy" | "table">("hierarchy");
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(() => organizations[0]?.id || null);
  const [users, setUsers] = useState<TenantAdminUserRecord[]>([]);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(`idem-${crypto.randomUUID().slice(0, 8)}`);
  const [injectProhibitedField, setInjectProhibitedField] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastSubmission, setLastSubmission] = useState<{
    orgName: string;
    key: string;
    response: Organization;
  } | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "conflict" | "error";
    message: string;
    details?: string;
  } | null>(null);

  useEffect(() => {
    if (!token || !canViewMemberships) return;
    let cancelled = false;
    void fetchTenantAdminUsers(token)
      .then((res) => {
        if (!cancelled) {
          setUsers(res.items || []);
          setUsersError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          if (err instanceof ApiError && err.status === 403) {
            setUsersError("Effective memberships require Tenant Admin authorization.");
          } else {
            setUsersError(err instanceof Error ? err.message : "Could not load memberships.");
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, currentTenant.id, canViewMemberships]);

  const filteredOrgs = useMemo(() => {
    const q = orgSearch.trim().toLowerCase();
    if (!q) return organizations;
    return organizations.filter((o) => `${o.name} ${o.id}`.toLowerCase().includes(q));
  }, [organizations, orgSearch]);

  const treeNodes = useMemo(() => buildOrgHierarchy(filteredOrgs), [filteredOrgs]);
  const selectedOrg = organizations.find((o) => o.id === selectedOrgId) || organizations[0] || null;
  const parentOrg = selectedOrg?.parent_id ? organizations.find((o) => o.id === selectedOrg.parent_id) || null : null;

  const orgMemberships = useMemo(() => {
    if (!selectedOrg) return [];
    return users.flatMap((u) =>
      (u.memberships || [])
        .filter((m) => m.activeNow && (!m.organizationId || m.organizationId === selectedOrg.id))
        .map((m) => ({
          key: `${u.principalId}-${m.membershipId}`,
          subject: u.externalSubject || u.principalId,
          role: m.domainRole,
          validFrom: m.validFrom,
          validTo: m.validTo,
          scope: m.organizationId ? "Unit" : "Tenant-wide"
        }))
    );
  }, [users, selectedOrg]);

  const handleGenerateKey = () => {
    setIdempotencyKey(`idem-${crypto.randomUUID().slice(0, 8)}`);
  };

  const handleCreate = async (customPayload?: Record<string, unknown>, customKey?: string) => {
    setSubmitting(true);
    setFeedback(null);

    let keyToUse = customKey !== undefined ? customKey : idempotencyKey.trim();
    if (customKey === undefined && !keyToUse) {
      keyToUse = `idem-${crypto.randomUUID().slice(0, 8)}`;
      setIdempotencyKey(keyToUse);
    }

    const basePayload = { name: orgName || `Strategic ${vocab.unit}` };
    const payload = customPayload || (injectProhibitedField
      ? { ...basePayload, keystroke_tracker_payload: "ILLEGAL_SURVEILLANCE_FIELD" }
      : basePayload);

    try {
      const res = await api<Organization>("/api/v2/organizations", {
        method: "POST",
        token,
        idempotencyKey: keyToUse,
        body: JSON.stringify(payload)
      });

      setLastSubmission({
        orgName: String(payload.name || res.name),
        key: keyToUse,
        response: res
      });
      setSelectedOrgId(res.id);

      setFeedback({
        type: "success",
        message: "Successfully processed command via runCommand pipeline!",
        details: `Org ID: ${res.id} | Name: "${res.name}" | Idempotency Key: "${keyToUse}"`
      });

      setOrgName("");
      setIdempotencyKey(`idem-${crypto.randomUUID().slice(0, 8)}`);
      onRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "CONFLICT") {
          setFeedback({
            type: "conflict",
            message: "409 CONFLICT: Idempotency Key collision with modified payload. Reload and try again with a fresh key.",
            details: `No automatic retry is attempted on 409. Key: "${keyToUse}".${err.fields.length ? ` Fields: ${err.fields.join(", ")}.` : ""} Request ID: ${err.requestId}`
          });
        } else if (err.code === "VALIDATION") {
          const fieldList = err.fields.length > 0
            ? err.fields.join(", ")
            : injectProhibitedField ? "keystroke_tracker_payload" : "invalid payload";
          setFeedback({
            type: injectProhibitedField ? "success" : "error",
            message: injectProhibitedField
              ? "✔ CONSTITUTIONAL BOUNDARY DEFENDED (HTTP 400 VALIDATION)"
              : "400 VALIDATION ERROR: Schema rejected invalid or missing field(s).",
            details: `Rejected field(s): ${fieldList}. Submitted values are never echoed or persisted. Request ID: ${err.requestId}`
          });
        } else {
          setFeedback({
            type: "error",
            message: `[${err.code}] ${err.message}`,
            details: `Request ID: ${err.requestId}`
          });
        }
      } else {
        setFeedback({
          type: "error",
          message: (err as Error).message
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="tab-pane ds-stack">
      {onSectorProfileChange && (
        <SectorPackSelector token={token} sectorProfile={sectorProfile} onChanged={onSectorProfileChange} />
      )}

      <Card
        title="Create Organization Unit (Domain S01)"
        subtitle="Executes through the runCommand pipeline with strict Zod parsing, atomic idempotency claim, and transactional outbox emission."
        actions={<Badge tone="aubergine">IDEMPOTENT PIPELINE</Badge>}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleCreate();
          }}
          className="form-grid"
        >
          <div className="form-group">
            <label htmlFor="org-name" className="form-label">Organization / Team Name:</label>
            <input
              id="org-name"
              type="text"
              className="form-input"
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder={`e.g. Regional ${vocab.unit}`}
            />
          </div>

          <div className="form-group">
            <label htmlFor="org-idem-key" className="form-label">Idempotency-Key Header:</label>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <input
                id="org-idem-key"
                type="text"
                className="form-input monospace"
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
                required
              />
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleGenerateKey}>
                ⟳ Generate New Key
              </button>
            </div>
          </div>

          <div className="form-group" style={{ gridColumn: "1 / -1" }}>
            <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={injectProhibitedField}
                onChange={(e) => setInjectProhibitedField(e.target.checked)}
              />
              <span>Inject prohibited field (<code>keystroke_tracker_payload</code>) to test strict Zod rejection</span>
            </label>
          </div>

          <div className="button-group" style={{ gridColumn: "1 / -1" }}>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? "Executing Command..." : "Create Organization via runCommand"}
            </button>
          </div>
        </form>

        {feedback && (
          <div
            className={`feedback-alert ${feedback.type === "success" ? "alert-success" : feedback.type === "conflict" ? "alert-warning" : "alert-error"}`}
            role={feedback.type === "error" ? "alert" : "status"}
            style={{ marginTop: "1rem" }}
          >
            <div className="feedback-title">{feedback.message}</div>
            {feedback.details && <p className="monospace text-sm">{feedback.details}</p>}
          </div>
        )}

        {lastSubmission && (
          <div className="ds-auth-callout" style={{ marginTop: "1rem" }}>
            <p className="text-sm">
              Last submitted key: <code className="monospace">{lastSubmission.key}</code> for unit &ldquo;<strong>{lastSubmission.orgName}</strong>&rdquo;.
            </p>
            <div className="button-group" style={{ marginTop: "0.5rem" }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handleCreate({ name: lastSubmission.orgName }, lastSubmission.key)}
                disabled={submitting}
              >
                ⟲ Replay Exact Same Request (Expect 200 Cached)
              </button>
              <button
                type="button"
                className="btn btn-warning btn-sm"
                onClick={() => void handleCreate({ name: `${lastSubmission.orgName} [TAMPERED]` }, lastSubmission.key)}
                disabled={submitting}
              >
                ⚠ Tamper Payload with Same Key (Expect 409 Conflict)
              </button>
            </div>
          </div>
        )}
      </Card>

      <div className="ds-split-two">
        <Card
          title={`Active Tenant Organizations (${displayTenantName})`}
          subtitle="Scoped strictly to your authenticated tenant via PostgreSQL Row-Level Security."
          actions={
            <div className="ds-toolbar-row">
              <Badge tone="neutral">{organizations.length} Units</Badge>
              <button
                type="button"
                className={`btn btn-sm ${viewMode === "hierarchy" ? "btn-primary" : "btn-secondary"}`}
                aria-pressed={viewMode === "hierarchy"}
                onClick={() => setViewMode("hierarchy")}
              >
                Hierarchy
              </button>
              <button
                type="button"
                className={`btn btn-sm ${viewMode === "table" ? "btn-primary" : "btn-secondary"}`}
                aria-pressed={viewMode === "table"}
                onClick={() => setViewMode("table")}
              >
                Table
              </button>
            </div>
          }
        >
          {organizations.length > 0 && (
            <div style={{ marginBottom: "0.75rem" }}>
              <SearchInput
                value={orgSearch}
                onChange={setOrgSearch}
                placeholder="Filter organization units..."
                ariaLabel="Filter organization units"
              />
            </div>
          )}

          {viewMode === "hierarchy" ? (
            organizations.length === 0 ? (
              <StateView state={{ kind: "empty", reason: "No organization units registered yet for this tenant." }} />
            ) : treeNodes.length === 0 ? (
              <StateView state={{ kind: "empty", reason: "No organization units match your current filter." }} />
            ) : (
              <ul className="ds-tree-list" aria-label="Organization hierarchy">
                {treeNodes.map(({ org, depth }) => (
                  <li key={org.id} style={{ paddingLeft: `${depth * 1.25}rem` }}>
                    <button
                      type="button"
                      className={`ds-tree-row${selectedOrg?.id === org.id ? " ds-tree-row--selected" : ""}`}
                      onClick={() => setSelectedOrgId(org.id)}
                    >
                      <span>
                        {depth > 0 && <span aria-hidden="true" style={{ marginRight: "0.4rem", color: "var(--ds-ink-400)" }}>└</span>}
                        <strong>{org.name}</strong>
                      </span>
                      <span className="monospace text-sm" style={{ color: "var(--ds-ink-600)" }}>
                        {org.id.slice(0, 8)}…
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <DataTable
              caption={`Organization units table for ${displayTenantName}`}
              columns={[
                { key: "name", header: "Unit Name", sortValue: (org) => org.name, render: (org) => <strong>{org.name}</strong> },
                { key: "id", header: "Organization ID", className: "monospace text-sm", sortValue: (org) => org.id, render: (org) => <>{org.id}</> },
                { key: "tenant_id", header: "Tenant ID", className: "monospace text-sm", render: (org) => <>{org.tenant_id}</> },
                { key: "parent_id", header: "Parent ID", className: "monospace text-sm", render: (org) => <>{org.parent_id || "None (Root)"}</> }
              ] as DataTableColumn<Organization>[]}
              rows={filteredOrgs}
              getRowKey={(org) => org.id}
              defaultSortKey="name"
              defaultSortDir="asc"
              onRowActivate={(org) => setSelectedOrgId(org.id)}
              state={
                organizations.length === 0
                  ? { kind: "empty", reason: "No organization units registered yet for this tenant." }
                  : filteredOrgs.length === 0
                    ? { kind: "empty", reason: "No organization units match your filter." }
                    : { kind: "ok" }
              }
            />
          )}
        </Card>

        <Card title="Unit Details & Memberships" subtitle={selectedOrg ? selectedOrg.name : "Select an organization unit."}>
          {!selectedOrg ? (
            <StateView state={{ kind: "empty", reason: "Select a unit from the list to inspect details." }} />
          ) : (
            <div className="ds-stack">
              <dl className="ds-detail-dl">
                <div>
                  <dt className="ds-detail-dt">Name</dt>
                  <dd className="ds-detail-dd"><strong>{selectedOrg.name}</strong></dd>
                </div>
                <div>
                  <dt className="ds-detail-dt">Parent Unit</dt>
                  <dd className="ds-detail-dd">{parentOrg ? parentOrg.name : "None (Root)"}</dd>
                </div>
                <div>
                  <dt className="ds-detail-dt">Organization ID</dt>
                  <dd className="ds-detail-dd monospace text-sm">{selectedOrg.id}</dd>
                </div>
                <div>
                  <dt className="ds-detail-dt">Tenant ID</dt>
                  <dd className="ds-detail-dd monospace text-sm">{selectedOrg.tenant_id}</dd>
                </div>
              </dl>

              <div>
                <h4 style={{ fontSize: "0.9rem", color: "var(--ds-aubergine-900)", marginBottom: "0.4rem" }}>
                  Effective Memberships
                </h4>
                {!canViewMemberships ? (
                  <p className="text-sm" style={{ color: "var(--ds-ink-600)" }}>
                    Effective membership listings require Tenant Admin permission (<code>TENANT_ADMIN</code>).
                  </p>
                ) : usersError ? (
                  <p className="text-sm" role="alert" style={{ color: "var(--danger)" }}>{usersError}</p>
                ) : orgMemberships.length === 0 ? (
                  <p className="text-sm" style={{ color: "var(--ds-ink-600)" }}>
                    No active role memberships scoped to this unit.
                  </p>
                ) : (
                  <ul className="ds-tree-list">
                    {orgMemberships.map((m) => (
                      <li key={m.key} className="ds-kpi-card" style={{ padding: "0.6rem 0.75rem" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                          <strong className="text-sm monospace">{m.subject}</strong>
                          <Badge tone="aubergine">{m.role}</Badge>
                        </div>
                        <span className="ds-kpi-meta">
                          {m.scope} · Effective: {m.validFrom ? m.validFrom.slice(0, 10) : "Immediate"} → {m.validTo ? m.validTo.slice(0, 10) : "Open"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
