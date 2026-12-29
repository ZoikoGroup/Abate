// frontend/src/components/SuperAdmin/AccessRequestQueuePanel.tsx
// Super Admin Access-Request Review Queue:
// List, Detail, Approve & Atomically Provision, Request Info, Reject — each with mandatory reason dialog.

import { useState, useEffect, useCallback } from "react";
import {
  fetchAdminAccessRequests,
  approveAdminAccessRequest,
  rejectAdminAccessRequest,
  requestInfoAdminAccessRequest,
  pruneExpiredAdminAccessRequests,
  fetchAdminInquiries,
  updateAdminInquiryStatus,
  ApiError,
  type AdminAccessRequestRecord,
  type AdminPublicInquiryRecord
} from "../../api/client";
import { StateView, type ViewState } from "../StateView";
import { ConfirmWithReasonDialog } from "../Admin/AdminDialogs";

interface AccessRequestQueuePanelProps {
  adminToken: string;
  onRequireStepUp?: () => void;
  onTenantProvisioned?: () => void | Promise<void>;
}

export function AccessRequestQueuePanel({
  adminToken,
  onRequireStepUp,
  onTenantProvisioned
}: AccessRequestQueuePanelProps) {
  const [items, setItems] = useState<AdminAccessRequestRecord[]>([]);
  const [selected, setSelected] = useState<AdminAccessRequestRecord | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [viewState, setViewState] = useState<ViewState>({ kind: "loading", message: "Loading access requests..." });
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [issuedInviteToken, setIssuedInviteToken] = useState<{ tenantId: string; maskedEmail: string; token: string } | null>(null);
  const [dialog, setDialog] = useState<{
    mode: "approve" | "reject" | "request-info" | "prune";
    item: AdminAccessRequestRecord | null;
  } | null>(null);

  // Public governance/contact/security/consultation inquiries (0103_public_inquiries)
  const [inquiries, setInquiries] = useState<AdminPublicInquiryRecord[]>([]);
  const [inquiryFilter, setInquiryFilter] = useState<string>("");
  const [inquiryDialog, setInquiryDialog] = useState<{
    item: AdminPublicInquiryRecord;
    targetStatus: "REVIEWED" | "CLOSED";
  } | null>(null);

  const loadInquiries = useCallback(async () => {
    try {
      const res = await fetchAdminInquiries(adminToken, inquiryFilter || undefined);
      setInquiries(res.items || []);
    } catch {
      /* keep existing rows on transient poll error */
    }
  }, [adminToken, inquiryFilter]);

  useEffect(() => {
    let active = true;
    fetchAdminInquiries(adminToken, inquiryFilter || undefined)
      .then((res) => {
        if (!active) return;
        setInquiries(res.items || []);
      })
      .catch(() => {
        /* non-blocking for access-request queue */
      });
    return () => {
      active = false;
    };
  }, [adminToken, inquiryFilter]);

  const handleConfirmInquiryStatus = async (reason: string) => {
    if (!inquiryDialog) return;
    setFeedback(null);
    try {
      const res = await updateAdminInquiryStatus(
        inquiryDialog.item.id,
        inquiryDialog.targetStatus,
        reason,
        adminToken
      );
      setFeedback({
        kind: "success",
        text: `Public inquiry (${res.category}) marked ${res.status} and logged to platform audit.`
      });
      setInquiryDialog(null);
      await loadInquiries();
    } catch (err: unknown) {
      setFeedback({
        kind: "error",
        text: err instanceof ApiError ? `${err.message} (Request ID: ${err.requestId})` : "Failed to update inquiry status."
      });
    }
  };

  const load = useCallback(async (showSpinner = false) => {
    if (showSpinner) setViewState({ kind: "loading", message: "Loading access request queue..." });
    try {
      const res = await fetchAdminAccessRequests(adminToken, statusFilter || undefined);
      setItems(res.items || []);
      setViewState(res.items.length === 0 ? { kind: "empty", reason: "No pilot access requests match this filter." } : { kind: "ok" });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setViewState({ kind: "failed", requestId: err.requestId || "unknown", message: err.message });
      } else {
        setViewState({ kind: "failed", requestId: "client-error", message: "Failed to load access requests." });
      }
    }
  }, [adminToken, statusFilter]);

  useEffect(() => {
    let active = true;
    fetchAdminAccessRequests(adminToken, statusFilter || undefined)
      .then((res) => {
        if (!active) return;
        setItems(res.items || []);
        setViewState(res.items.length === 0 ? { kind: "empty", reason: "No pilot access requests match this filter." } : { kind: "ok" });
      })
      .catch((err: unknown) => {
        if (!active) return;
        const requestId = err instanceof ApiError ? err.requestId || "unknown" : "client-error";
        const message = err instanceof ApiError ? err.message : "Failed to load access requests.";
        setViewState({ kind: "failed", requestId, message });
      });
    return () => {
      active = false;
    };
  }, [adminToken, statusFilter]);

  const handleConfirm = async (reason: string) => {
    if (!dialog) return;
    setFeedback(null);
    setIssuedInviteToken(null);
    const { mode, item } = dialog;
    try {
      if (mode === "prune") {
        const res = await pruneExpiredAdminAccessRequests(reason, adminToken);
        setFeedback({
          kind: "success",
          text: `Short-retention sweep removed ${res.prunedRequests} expired access request(s) and ${res.prunedTokens} expired token(s).`
        });
        setDialog(null);
        await load();
        return;
      }
      if (!item) return;
      if (mode === "approve") {
        const res = await approveAdminAccessRequest(
          item.id,
          { reason },
          `approve-ar-${item.id}`,
          adminToken
        );
        setFeedback({
          kind: "success",
          text: `Approved & provisioned tenant ${res.tenantId}. First EMPLOYER_ADMIN invitation issued to ${res.bootstrapInvite?.maskedEmail || item.maskedEmail}.`
        });
        if (res.bootstrapInvite?.inviteToken) {
          setIssuedInviteToken({
            tenantId: res.tenantId,
            maskedEmail: res.bootstrapInvite.maskedEmail,
            token: res.bootstrapInvite.inviteToken
          });
        }
        await onTenantProvisioned?.();
      } else if (mode === "reject") {
        await rejectAdminAccessRequest(item.id, reason, adminToken);
        setFeedback({ kind: "success", text: `Access request for ${item.organisationName} marked REJECTED.` });
      } else {
        await requestInfoAdminAccessRequest(item.id, reason, adminToken);
        setFeedback({ kind: "success", text: `Requested additional information for ${item.organisationName}.` });
      }
      setDialog(null);
      await load();
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 401 && onRequireStepUp) {
        setDialog(null);
        onRequireStepUp();
        return;
      }
      setFeedback({
        kind: "error",
        text: err instanceof ApiError ? `${err.message} (Request ID: ${err.requestId})` : "Action failed."
      });
      setDialog(null);
    }
  };

  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      <div className="ds-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem", marginBottom: "0.75rem" }}>
          <div>
            <h2 style={{ margin: 0, color: "var(--ds-ink-900, #0F172A)" }}>Pilot Access Request Queue</h2>
            <p style={{ margin: "0.25rem 0 0", fontSize: "0.875rem", color: "#475569" }}>
              Approval-based intake. Approving a verified request atomically provisions the tenant, root org, onboarding checklist, and first EMPLOYER_ADMIN invite without adding any platform admin as a tenant member.
            </p>
          </div>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <label htmlFor="ar-status-filter" className="context-label">Status:</label>
            <select
              id="ar-status-filter"
              className="select-control"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="VERIFIED">VERIFIED</option>
              <option value="PENDING_VERIFICATION">PENDING_VERIFICATION</option>
              <option value="INFO_REQUESTED">INFO_REQUESTED</option>
              <option value="PROVISIONED">PROVISIONED</option>
              <option value="REJECTED">REJECTED</option>
            </select>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load(true)}>
              Refresh
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog({ mode: "prune", item: null })}>
              Prune Expired
            </button>
          </div>
        </div>

        {feedback && (
          <div className={feedback.kind === "success" ? "success-banner" : "error-banner"} role={feedback.kind === "error" ? "alert" : "status"} style={{ marginBottom: "0.75rem" }}>
            {feedback.text}
          </div>
        )}

        {issuedInviteToken && (
          <div className="success-banner" role="status" style={{ marginBottom: "0.75rem", display: "grid", gap: "0.35rem" }}>
            <strong>First Tenant Admin Single-Use Invitation Issued ({issuedInviteToken.maskedEmail})</strong>
            <div style={{ fontSize: "0.82rem" }}>Tenant ID: <code>{issuedInviteToken.tenantId}</code></div>
            <div style={{ fontSize: "0.82rem", wordBreak: "break-all" }}>
              Invite Token: <code data-testid="access-request-invite-token">{issuedInviteToken.token}</code>
            </div>
          </div>
        )}

        <StateView state={viewState}>
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Organisation</th>
                  <th>Applicant</th>
                  <th>Sector / Region</th>
                  <th>Status</th>
                  <th>Retain Until</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.organisationName}</strong>
                      <div style={{ fontSize: "0.78rem", color: "#475569" }}>{item.sizeBand} • {item.country}</div>
                    </td>
                    <td>
                      <div>{item.fullName} ({item.jobTitle})</div>
                      <div className="monospace" style={{ fontSize: "0.78rem", color: "#475569" }}>{item.maskedEmail}</div>
                    </td>
                    <td>
                      <div>{item.sectorInterest}</div>
                      <div style={{ fontSize: "0.78rem", color: "#475569" }}>{item.regionInterest}</div>
                    </td>
                    <td>
                      <span className="badge badge-aubergine">{item.status}</span>
                    </td>
                    <td style={{ fontSize: "0.78rem" }}>{item.retainUntil.slice(0, 10)}</td>
                    <td>
                      <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelected(item)}>
                          Detail
                        </button>
                        {(item.status === "VERIFIED" || item.status === "INFO_REQUESTED") && (
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => setDialog({ mode: "approve", item })}>
                            Approve &amp; Provision
                          </button>
                        )}
                        {item.status !== "PROVISIONED" && item.status !== "REJECTED" && (
                          <>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog({ mode: "request-info", item })}>
                              Request Info
                            </button>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog({ mode: "reject", item })}>
                              Reject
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
      </div>

      {selected && (
        <div className="ds-card" role="region" aria-label="Selected Access Request Detail">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h3 style={{ margin: 0, color: "var(--ds-ink-900, #0F172A)" }}>Access Request Detail — {selected.organisationName}</h3>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelected(null)}>Close</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem 1rem", marginTop: "0.75rem", fontSize: "0.875rem" }}>
            <div><strong>Applicant:</strong> {selected.fullName} ({selected.jobTitle})</div>
            <div><strong>Masked Email:</strong> <code className="monospace">{selected.maskedEmail}</code></div>
            <div><strong>Country:</strong> {selected.country}</div>
            <div><strong>Preferred Region:</strong> {selected.regionInterest}</div>
            <div><strong>Sector Interest:</strong> {selected.sectorInterest}</div>
            <div><strong>Size Band:</strong> {selected.sizeBand}</div>
            <div><strong>Email Verified At:</strong> {selected.emailVerifiedAt || "Not verified"}</div>
            <div><strong>Provisioned Tenant:</strong> {selected.provisionedTenantId || "Not provisioned"}</div>
            {selected.message && <div style={{ gridColumn: "1 / -1" }}><strong>Scope Notes:</strong> {selected.message}</div>}
            {selected.reviewReason && <div style={{ gridColumn: "1 / -1" }}><strong>Last Review Reason:</strong> {selected.reviewReason}</div>}
          </div>
        </div>
      )}

      <div className="ds-card" role="region" aria-labelledby="public-inquiries-heading">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem", marginBottom: "0.85rem" }}>
          <div>
            <h3 id="public-inquiries-heading" style={{ margin: 0, color: "var(--ds-ink-900, #0F172A)" }}>
              Public Governance, Security &amp; Consultation Inquiries
            </h3>
            <p style={{ margin: "0.2rem 0 0", fontSize: "0.84rem", color: "#475569" }}>
              Intake submissions from public contact, data-rights, security-review, support, and cohort consultation forms (emails masked; zero workforce data).
            </p>
          </div>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
            <label htmlFor="inquiry-status-filter" className="context-label">Status</label>
            <select
              id="inquiry-status-filter"
              className="select-control"
              value={inquiryFilter}
              onChange={(e) => setInquiryFilter(e.target.value)}
            >
              <option value="">All</option>
              <option value="RECEIVED">RECEIVED</option>
              <option value="REVIEWED">REVIEWED</option>
              <option value="CLOSED">CLOSED</option>
            </select>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadInquiries()}>
              Refresh Inquiries
            </button>
          </div>
        </div>

        {inquiries.length === 0 ? (
          <StateView state={{ kind: "empty", reason: "No public inquiries match this filter." }} />
        ) : (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Category &amp; Source</th>
                  <th>Organisation &amp; Contact</th>
                  <th>Status</th>
                  <th>Retain Until</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {inquiries.map((inq) => (
                  <tr key={inq.id}>
                    <td>
                      <strong>{inq.category}</strong>
                      <div className="monospace" style={{ fontSize: "0.78rem", color: "#475569" }}>{inq.sourcePath}</div>
                    </td>
                    <td>
                      <div>{inq.organizationName || "Anonymous / Consultation"}</div>
                      <div className="monospace" style={{ fontSize: "0.78rem", color: "#475569" }}>
                        {inq.maskedEmail || "No email provided"}
                      </div>
                    </td>
                    <td>
                      <span className="badge badge-aubergine">{inq.status}</span>
                    </td>
                    <td style={{ fontSize: "0.78rem" }}>{inq.retainUntil.slice(0, 10)}</td>
                    <td>
                      <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                        {inq.status === "RECEIVED" && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => setInquiryDialog({ item: inq, targetStatus: "REVIEWED" })}
                          >
                            Mark Reviewed
                          </button>
                        )}
                        {inq.status !== "CLOSED" && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setInquiryDialog({ item: inq, targetStatus: "CLOSED" })}
                          >
                            Close
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {inquiryDialog && (
        <ConfirmWithReasonDialog
          open={true}
          title={`Update Public Inquiry (${inquiryDialog.item.category}) to ${inquiryDialog.targetStatus}`}
          impactText="Updates the public inquiry workflow status and records the operator ID and rationale in the append-only platform audit trail."
          confirmLabel={inquiryDialog.targetStatus === "CLOSED" ? "Close Inquiry" : "Mark Reviewed"}
          destructive={false}
          onConfirm={handleConfirmInquiryStatus}
          onCancel={() => setInquiryDialog(null)}
        />
      )}

      {dialog && (
        <ConfirmWithReasonDialog
          open={true}
          title={
            dialog.mode === "prune"
              ? "Prune Expired Unapproved Access Requests"
              : dialog.mode === "approve"
                ? `Approve & Provision ${dialog.item?.organisationName || ""}`
                : dialog.mode === "reject"
                  ? `Reject Access Request (${dialog.item?.organisationName || ""})`
                  : `Request Additional Info (${dialog.item?.organisationName || ""})`
          }
          impactText={
            dialog.mode === "prune"
              ? "Deletes unapproved/rejected access requests past retain_until and expired email verification tokens while preserving PROVISIONED records. Logged to platform audit."
              : dialog.mode === "approve"
                ? "Atomically creates the tenant, root organization, launched/baseline sector pack setting, IN_PROGRESS onboarding record, and single-use first EMPLOYER_ADMIN invitation."
                : dialog.mode === "reject"
                  ? "Marks this pilot access request REJECTED and logs the operator ID and reason to the append-only platform audit trail."
                  : "Marks this pilot access request INFO_REQUESTED so follow-up scoping questions can be tracked."
          }
          confirmLabel={
            dialog.mode === "prune"
              ? "Run Short-Retention Prune"
              : dialog.mode === "approve"
                ? "Approve & Provision Tenant"
                : dialog.mode === "reject"
                  ? "Reject Request"
                  : "Mark Info Requested"
          }
          destructive={dialog.mode === "reject" || dialog.mode === "prune"}
          onConfirm={handleConfirm}
          onCancel={() => setDialog(null)}
        />
      )}
    </div>
  );
}
