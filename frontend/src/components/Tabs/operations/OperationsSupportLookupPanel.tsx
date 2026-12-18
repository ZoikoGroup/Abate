// frontend/src/components/Tabs/operations/OperationsSupportLookupPanel.tsx
// Stage 10, Screen 56 — Support Console: Request Lookup, Safe Error Fingerprints & Receipt Signature Verification.
import type { OpsRequestRecord, SafeErrorLogEntry } from "../../../api/client";

export interface OperationsSupportLookupPanelProps {
  errors: SafeErrorLogEntry[];
  requestId: string;
  onChangeRequestId: (v: string) => void;
  requestRecord: OpsRequestRecord | null;
  receiptText: string;
  onChangeReceiptText: (v: string) => void;
  busy: boolean;
  formatDate: (iso: string | null) => string;
  onLookup: () => void | Promise<void>;
  onVerify: () => void | Promise<void>;
}

export function OperationsSupportLookupPanel({
  errors,
  requestId,
  onChangeRequestId,
  requestRecord,
  receiptText,
  onChangeReceiptText,
  busy,
  formatDate,
  onLookup,
  onVerify
}: OperationsSupportLookupPanelProps) {
  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h3>Support Console: Requests, Safe Error Log &amp; Receipt Verification</h3>
          <p className="card-desc">
            Every error response carries a <code>requestId</code>. Looking it up shows the route template, status and timing. Internal errors are logged as a fingerprint only, never their message or stack.
          </p>
        </div>
        <span className="badge badge-dark">{errors.length} INTERNAL ERRORS</span>
      </div>

      <div className="form-grid">
        <div className="form-group">
          <label className="form-label" htmlFor="ops-request-id">Request ID reported by a tenant</label>
          <input
            id="ops-request-id"
            className="text-control monospace"
            value={requestId}
            onChange={(e) => onChangeRequestId(e.target.value)}
            placeholder="e.g. from an error message"
          />
        </div>
      </div>
      <button type="button" className="btn btn-secondary" disabled={busy || !requestId.trim()} onClick={() => void onLookup()}>
        Look up request
      </button>
      {requestRecord && <pre className="code-block">{JSON.stringify(requestRecord, null, 2)}</pre>}

      {errors.length > 0 && (
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">At</th>
                <th scope="col">Request</th>
                <th scope="col">Error class</th>
                <th scope="col">Fingerprint</th>
              </tr>
            </thead>
            <tbody>
              {errors.map((e) => (
                <tr key={e.requestId}>
                  <td>{formatDate(e.at)}</td>
                  <td className="monospace text-sm">{e.requestId}</td>
                  <td>{e.errorName}</td>
                  <td className="monospace">{e.fingerprint}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="form-group">
        <label className="form-label" htmlFor="ops-receipt">Diagnostic receipt received from a tenant (JSON)</label>
        <textarea
          id="ops-receipt"
          className="text-control monospace"
          rows={8}
          value={receiptText}
          onChange={(e) => onChangeReceiptText(e.target.value)}
        />
      </div>
      <button type="button" className="btn btn-primary" disabled={busy || !receiptText.trim()} onClick={() => void onVerify()}>
        Verify signature
      </button>
    </div>
  );
}
