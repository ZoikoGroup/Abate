// frontend/src/components/Tabs/OrganizationsTab.tsx
import { useState } from "react";
import { api, ApiError, type Organization, type TenantSectorProfile, PRESET_TENANTS } from "../../api/client";
import { getSectorVocabulary } from "../../utils/vocabulary";
import { DataTable, type DataTableColumn } from "../DataTable";
import { SectorPackSelector } from "../SectorPackSelector";

interface OrganizationsTabProps {
  currentTenant: typeof PRESET_TENANTS[0];
  token: string | null;
  organizations: Organization[];
  sectorProfile?: TenantSectorProfile | null;
  onSectorProfileChange?: (profile: TenantSectorProfile) => void;
  onRefresh: () => void;
}

export function OrganizationsTab({
  currentTenant,
  token,
  organizations,
  sectorProfile,
  onSectorProfileChange,
  onRefresh
}: OrganizationsTabProps) {
  const vocab = getSectorVocabulary(sectorProfile);
  const [orgName, setOrgName] = useState("");
  const [orgSearch, setOrgSearch] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(`idem-${crypto.randomUUID().slice(0, 8)}`);
  const [injectProhibitedField, setInjectProhibitedField] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastSubmission, setLastSubmission] = useState<{
    orgName: string;
    key: string;
    response: any;
  } | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "conflict" | "error";
    message: string;
    details?: string;
  } | null>(null);

  const handleGenerateKey = () => {
    setIdempotencyKey(`idem-${crypto.randomUUID().slice(0, 8)}`);
  };

  const handleCreate = async (customPayload?: any, customKey?: string) => {
    setSubmitting(true);
    setFeedback(null);

    // Auto-generate fresh key if current key is blank and this is not an intentional keyless test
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
        orgName: payload.name,
        key: keyToUse,
        response: res
      });

      setFeedback({
        type: "success",
        message: `Successfully processed command via runCommand pipeline!`,
        details: `Org ID: ${res.id} | Name: "${res.name}" | Idempotency Key: "${keyToUse}"`
      });

      setOrgName("");
      // Automatically generate a fresh unique key for the next organization creation
      setIdempotencyKey(`idem-${crypto.randomUUID().slice(0, 8)}`);
      onRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "CONFLICT") {
          setFeedback({
            type: "conflict",
            message: `409 CONFLICT: Idempotency Key collision with modified payload. Reload and try again with a fresh key.`,
            details: `No automatic retry is attempted on 409. Key: "${keyToUse}".${err.fields.length ? ` Fields: ${err.fields.join(", ")}.` : ""} Request ID: ${err.requestId}`
          });
        } else if (err.code === "VALIDATION") {
          const fieldList = err.fields.length > 0
            ? err.fields.join(", ")
            : injectProhibitedField ? "keystroke_tracker_payload" : "invalid payload";
          setFeedback({
            type: injectProhibitedField ? "success" : "error",
            message: injectProhibitedField
              ? `✔ CONSTITUTIONAL BOUNDARY DEFENDED (HTTP 400 VALIDATION)`
              : `400 VALIDATION ERROR: Schema rejected invalid or missing field(s).`,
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

  // Replay exact request with same key and same body
  const handleReplayExact = async () => {
    if (!lastSubmission) return;
    await handleCreate({ name: lastSubmission.orgName }, lastSubmission.key);
  };

  // Tamper request: send different body with same key to trigger 409 CONFLICT
  const handleTamperCollision = async () => {
    if (!lastSubmission) return;
    await handleCreate({ name: `${lastSubmission.orgName} [TAMPERED]` }, lastSubmission.key);
  };

  return (
    <div className="tab-pane">
      {onSectorProfileChange && (
        <SectorPackSelector token={token} sectorProfile={sectorProfile} onChanged={onSectorProfileChange} />
      )}
      <div className="card">
        <div className="card-header">
          <div>
            <h3>Create Organization Unit (Domain S01)</h3>
            <p className="card-desc">
              Executes through the <code>runCommand</code> pipeline with strict Zod parsing, atomic idempotency claim, and transactional outbox emission.
            </p>
          </div>
          <span className="badge badge-aubergine">IDEMPOTENT PIPELINE</span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleCreate();
          }}
          className="form-grid"
        >
          <div className="form-group">
            <label htmlFor="org-name" className="form-label">Organization / Team Name:</label>
            <input
              id="org-name"
              type="text"
              className="text-control"
              placeholder="e.g. Operations Group"
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <div className="label-with-action">
              <label htmlFor="idempotency-key" className="form-label">Idempotency-Key Header:</label>
              <button
                type="button"
                className="btn-link"
                onClick={handleGenerateKey}
              >
                ⟳ Generate New Key
              </button>
            </div>
            <input
              id="idempotency-key"
              type="text"
              className="text-control monospace"
              value={idempotencyKey}
              onChange={(e) => setIdempotencyKey(e.target.value)}
              required
            />
          </div>

          <div className="form-checkbox-group">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={injectProhibitedField}
                onChange={(e) => setInjectProhibitedField(e.target.checked)}
              />
              <span><strong>Adversarial Test:</strong> Inject prohibited field (<code>keystroke_tracker</code>) to test Zod strict rejection</span>
            </label>
          </div>

          <div className="form-actions">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !token}
            >
              {submitting ? "Executing Command..." : "Create Organization via runCommand"}
            </button>
          </div>
        </form>

        {feedback && (
          <div className={`feedback-alert alert-${feedback.type}`} role="alert">
            <div className="feedback-title">
              {feedback.type === "success" && "✔ COMMAND COMPLETED (SUCCESS)"}
              {feedback.type === "conflict" && "⚠ CONFLICT DETECTED (SAFE BEHAVIOR)"}
              {feedback.type === "error" && "✖ VALIDATION OR SECURITY REJECTION"}
            </div>
            <p>{feedback.message}</p>
            {feedback.details && <p className="feedback-details monospace">{feedback.details}</p>}
          </div>
        )}

        {lastSubmission && (
          <div className="idempotency-demo-panel">
            <h4>Live Idempotency Verification Controls:</h4>
            <p>
              Last submitted key: <code className="monospace">{lastSubmission.key}</code> for unit &ldquo;<strong>{lastSubmission.orgName}</strong>&rdquo;.
            </p>
            <div className="button-group">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleReplayExact}
                disabled={submitting}
              >
                ⟲ Replay Exact Same Request (Expect 200 Cached)
              </button>
              <button
                type="button"
                className="btn btn-warning btn-sm"
                onClick={handleTamperCollision}
                disabled={submitting}
              >
                ⚠ Tamper Payload with Same Key (Expect 409 Conflict)
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <h3>Active Tenant Organizations ({currentTenant.name})</h3>
          <span className="badge badge-dark">{organizations.length} Units</span>
        </div>
        <p className="card-desc">
          Only organizations belonging to <code>{currentTenant.name}</code> are listed below, guaranteed by PostgreSQL Row-Level Security.
        </p>

        <DataTable
          caption={`Active Tenant Organizations (${currentTenant.name})`}
          columns={[
            {
              key: "name",
              header: "Unit Name",
              sortValue: (org) => org.name,
              render: (org) => <strong>{org.name}</strong>
            },
            {
              key: "id",
              header: "Organization ID",
              className: "monospace text-sm",
              sortValue: (org) => org.id,
              render: (org) => <>{org.id}</>
            },
            {
              key: "tenant_id",
              header: "Tenant ID",
              className: "monospace text-sm",
              render: (org) => <>{org.tenant_id}</>
            },
            {
              key: "parent_id",
              header: "Parent ID",
              className: "monospace text-sm",
              render: (org) => <>{org.parent_id || "None (Root)"}</>
            }
          ] as DataTableColumn<Organization>[]}
          rows={
            orgSearch.trim()
              ? organizations.filter((o) =>
                  `${o.name} ${o.id}`.toLowerCase().includes(orgSearch.trim().toLowerCase())
                )
              : organizations
          }
          getRowKey={(org) => org.id}
          defaultSortKey="name"
          defaultSortDir="asc"
          state={
            organizations.length === 0
              ? { kind: "empty", reason: "No organization units registered yet for this tenant." }
              : { kind: "ok" }
          }
          toolbar={
            organizations.length > 0 ? (
              <input
                type="search"
                className="form-input"
                value={orgSearch}
                onChange={(e) => setOrgSearch(e.target.value)}
                placeholder="Filter organization units..."
                aria-label="Filter organization units"
                style={{ minWidth: "220px" }}
              />
            ) : undefined
          }
        />
      </div>
    </div>
  );
}
