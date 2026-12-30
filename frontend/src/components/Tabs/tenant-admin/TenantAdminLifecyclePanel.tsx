// frontend/src/components/Tabs/tenant-admin/TenantAdminLifecyclePanel.tsx
// Stage 10, Screens 34–35 — Tenant Data Lifecycle: Placeholder Retention Notice, Legal Holds & Rights Requests.
import type { FormEvent } from "react";
import type { RetentionState } from "../../../api/client";
import { StateView } from "../../StateView";

export interface TenantAdminLifecyclePanelProps {
  retention: RetentionState | null;
  rightsHistory: Array<Record<string, unknown>>;
  holdRef: string;
  onChangeHoldRef: (v: string) => void;
  holdReason: string;
  onChangeHoldReason: (v: string) => void;
  rightsSubjectRef: string;
  onChangeRightsSubjectRef: (v: string) => void;
  busy: boolean;
  formatDate: (iso?: string | null) => string;
  onPlaceHold: (e: FormEvent) => void;
  onSubmitRights: (e: FormEvent) => void;
  onRequestReleaseHold: (hold: RetentionState["holds"][number]) => void;
}

export function TenantAdminLifecyclePanel({
  retention,
  rightsHistory,
  holdRef,
  onChangeHoldRef,
  holdReason,
  onChangeHoldReason,
  rightsSubjectRef,
  onChangeRightsSubjectRef,
  busy,
  formatDate,
  onPlaceHold,
  onSubmitRights,
  onRequestReleaseHold
}: TenantAdminLifecyclePanelProps) {
  return (
    <section>
      <h3>Data Lifecycle: Retention, Legal Holds &amp; Rights Requests</h3>
      <div className="callout-info" style={{ marginBottom: "1rem" }}>
        <strong>Placeholder Retention Notice:</strong> Default retention bounds (90–730 days) remain labelled as synthetic placeholders until formal legal &amp; DPO sign-off.
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem", marginBottom: "1rem" }}>
        <form className="ds-card" onSubmit={onPlaceHold}>
          <h4>Place Legal Hold</h4>
          <label htmlFor="ta-hold-ref" className="context-label">Case / Reference ID</label>
          <input
            id="ta-hold-ref"
            className="select-control"
            style={{ width: "100%", marginBottom: "0.5rem" }}
            value={holdRef}
            onChange={(e) => onChangeHoldRef(e.target.value)}
            required
          />
          <label htmlFor="ta-hold-reason" className="context-label">Reason (min 5)</label>
          <input
            id="ta-hold-reason"
            className="select-control"
            style={{ width: "100%", marginBottom: "0.5rem" }}
            value={holdReason}
            onChange={(e) => onChangeHoldReason(e.target.value)}
            minLength={5}
            required
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Place Hold</button>
        </form>

        <form className="ds-card" onSubmit={onSubmitRights}>
          <h4>Submit Data Subject Rights Request</h4>
          <label htmlFor="ta-rr-psn" className="context-label">Subject Pseudonym Reference</label>
          <input
            id="ta-rr-psn"
            className="select-control"
            style={{ width: "100%", marginBottom: "0.5rem" }}
            value={rightsSubjectRef}
            onChange={(e) => onChangeRightsSubjectRef(e.target.value)}
            placeholder="psn-..."
            required
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Submit Erasure Request</button>
        </form>
      </div>

      <h4>Active Legal Holds ({retention?.holds?.length ?? 0})</h4>
      <div className="ds-table-wrap" style={{ marginBottom: "1rem" }}>
        <table className="ds-table">
          <thead>
            <tr>
              <th scope="col">Reference</th>
              <th scope="col">Category</th>
              <th scope="col">Placed At</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {(retention?.holds ?? []).map((h) => (
              <tr key={h.id}>
                <td><code>{h.case_ref || h.id.slice(0, 8)}</code></td>
                <td>{h.data_category}</td>
                <td>{formatDate(h.placed_at)}</td>
                <td>
                  {!h.released_at && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onRequestReleaseHold(h)}
                    >
                      Release Hold
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h4>Rights Requests History ({rightsHistory.length})</h4>
      <StateView state={rightsHistory.length === 0 ? { kind: "empty", reason: "No rights requests recorded for this tenant." } : { kind: "ok" }}>
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">Type</th>
                <th scope="col">Status</th>
                <th scope="col">Created</th>
              </tr>
            </thead>
            <tbody>
              {rightsHistory.map((rr) => (
                <tr key={String(rr.id)}>
                  <td className="monospace-badge">{String(rr.id).slice(0, 12)}...</td>
                  <td>{String(rr.request_type || "ERASURE")}</td>
                  <td>{String(rr.status || "COMPLETED")}</td>
                  <td>{formatDate(String(rr.created_at || rr.requested_at || ""))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </StateView>
    </section>
  );
}
