// frontend/src/components/Tabs/workspace/ConnectionDetailsPanel.tsx
// Stage 4, Screen 12 — Connection Details (contract allowlist, status, last sync, receipt refs, lifecycle actions).
import {
  formatConnectionStateLabel,
  type Connection,
  type IngestReceipt,
  type SourceContract
} from "../../../api/client";
import { Badge, Card, StateView } from "../../ui";
import { formatTenantDateTime } from "../../../utils/datetime";
import { healthTone, stateTone } from "./workspaceHelpers";

// Exact contract-backed allowlisted fields from backend/src/contracts/sources/*.v1.ts (.strict()).
const CONTRACT_ALLOWED_FIELDS: Record<string, { allowed: string[]; prohibited: string[] }> = {
  ZoikoTime: {
    allowed: ["recordId", "revision", "subjectRef (pseudonymized)", "startUtc", "endUtc", "workTz (IANA)", "kind (WORK | BREAK_UNPAID)"],
    prohibited: ["employee names/emails", "keystrokes", "screenshots", "document content", "URLs", "billing notes"]
  },
  CalendarCadence: {
    allowed: ["recordId", "revision", "subjectRef (pseudonymized)", "startUtc", "endUtc", "workTz (IANA)", "kind (MEETING_BLOCK | FOCUS_BLOCK | AFTER_HOURS_CALL)"],
    prohibited: ["meeting subjects/titles", "attendee emails", "descriptions", "locations", "recordings"]
  }
};

export interface ConnectionDetailsPanelProps {
  connections: Connection[];
  selectedConnectionId: string | null;
  onSelectConnectionId: (id: string) => void;
  contracts: SourceContract[];
  receipts: IngestReceipt[];
  onToggleState: (conn: Connection, action: "pause" | "suspend" | "resume" | "disconnect") => void | Promise<void>;
  actionLoading: string | null;
  displayTimezone?: string | null;
}

export function ConnectionDetailsPanel({
  connections,
  selectedConnectionId,
  onSelectConnectionId,
  contracts,
  receipts,
  onToggleState,
  actionLoading,
  displayTimezone = null
}: ConnectionDetailsPanelProps) {
  const conn = connections.find((c) => c.id === selectedConnectionId) || connections[0] || null;

  if (!conn) {
    return (
      <Card title="Connection Details">
        <StateView state={{ kind: "empty", reason: "No connection selected. Register a connection on the Connections tab first." }} />
      </Card>
    );
  }

  const contract = contracts.find((c) => c.id === conn.contract_id) || null;
  const fieldSpec = CONTRACT_ALLOWED_FIELDS[conn.source] || {
    allowed: ["Declared by active source contract (.strict() Zod validation)"],
    prohibited: ["All undeclared or surveillance fields are rejected before persistence"]
  };
  const connReceipts = receipts
    .filter((r) => r.connection_id === conn.id)
    .sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at));
  const lastReceipt = connReceipts[0] || null;

  const isActive = conn.state === "ACTIVE" || conn.state === "RESUMED";
  const isPausedOrSuspended = conn.state === "PAUSED" || conn.state === "SUSPENDED";
  const isTerminal = conn.state === "DISCONNECTED" || conn.state === "REVOKED";
  const busy = actionLoading === conn.id;

  return (
    <div className="ds-stack">
      <Card
        title={`${conn.source} — Connection Details`}
        subtitle="Strict schema minimization is enforced before persistence. Credentials and webhook secrets are never returned to the browser."
        actions={
          <div className="ds-toolbar-row">
            <label htmlFor="detail-conn-select" className="sr-only">Select connection</label>
            <select
              id="detail-conn-select"
              className="form-input"
              value={conn.id}
              onChange={(e) => onSelectConnectionId(e.target.value)}
            >
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.source} ({c.id.slice(0, 8)}…) — {formatConnectionStateLabel(c.state)}
                </option>
              ))}
            </select>
            <Badge tone={stateTone(conn.state)}>{formatConnectionStateLabel(conn.state)}</Badge>
            <Badge tone={healthTone(conn.health)}>{conn.health}</Badge>
          </div>
        }
      >
        <dl className="ds-detail-dl">
          <div>
            <dt className="ds-detail-dt">Connection ID</dt>
            <dd className="ds-detail-dd monospace text-sm">{conn.id}</dd>
          </div>
          <div>
            <dt className="ds-detail-dt">Source Adapter</dt>
            <dd className="ds-detail-dd"><strong>{conn.source}</strong></dd>
          </div>
          <div>
            <dt className="ds-detail-dt">Contract Version</dt>
            <dd className="ds-detail-dd monospace text-sm">
              {contract ? `v${contract.version} (${contract.status})` : conn.contract_id}
            </dd>
          </div>
          <div>
            <dt className="ds-detail-dt">Contract SHA-256</dt>
            <dd className="ds-detail-dd monospace text-sm">
              {contract?.contract_hash ? `${contract.contract_hash.slice(0, 16)}…` : "—"}
            </dd>
          </div>
          <div>
            <dt className="ds-detail-dt">Expected Cadence</dt>
            <dd className="ds-detail-dd monospace text-sm">{conn.expected_cadence_seconds} seconds</dd>
          </div>
          <div>
            <dt className="ds-detail-dt">Last Successful Sync</dt>
            <dd className="ds-detail-dd monospace text-sm">
              {conn.last_success_at ? formatTenantDateTime(conn.last_success_at, displayTimezone) : "Never synced"}
            </dd>
          </div>
          <div>
            <dt className="ds-detail-dt">Last Receipt Reference</dt>
            <dd className="ds-detail-dd monospace text-sm">
              {lastReceipt ? `${lastReceipt.id.slice(0, 12)}… (batch ${lastReceipt.batch_id})` : "No receipts yet"}
            </dd>
          </div>
          <div>
            <dt className="ds-detail-dt">Stored Credentials</dt>
            <dd className="ds-detail-dd text-sm" style={{ color: "var(--ds-ink-600)" }}>
              Managed server-side only (zero browser access)
            </dd>
          </div>
        </dl>

        <div className="ds-toolbar-row" style={{ marginTop: "1rem", paddingTop: "0.75rem", borderTop: "1px solid var(--ds-ivory-200)" }}>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!isActive || busy} onClick={() => void onToggleState(conn, "pause")}>
            Pause
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!isPausedOrSuspended || busy} onClick={() => void onToggleState(conn, "resume")}>
            Resume
          </button>
          <button type="button" className="btn btn-warning btn-sm" disabled={!isActive || busy} onClick={() => void onToggleState(conn, "suspend")}>
            Suspend
          </button>
          <button type="button" className="btn btn-danger btn-sm" disabled={isTerminal || busy} onClick={() => void onToggleState(conn, "disconnect")}>
            Disconnect Permanently
          </button>
        </div>
      </Card>

      <div className="ds-split-two">
        <Card title="Allowed Source Fields (Schema Contract v1)" subtitle="Only these fields are accepted by the .strict() ingestion contract.">
          <ul className="ds-chip-list">
            {fieldSpec.allowed.map((f) => (
              <li key={f}><Badge tone="success">{f}</Badge></li>
            ))}
          </ul>
        </Card>
        <Card title="Prohibited / Rejected Fields" subtitle="Any unknown or prohibited field causes HTTP 400 VALIDATION without echoing submitted values.">
          <ul className="ds-chip-list">
            {fieldSpec.prohibited.map((f) => (
              <li key={f}><Badge tone="danger">{f}</Badge></li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
