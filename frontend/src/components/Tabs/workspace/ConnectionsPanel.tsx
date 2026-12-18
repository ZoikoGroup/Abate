// frontend/src/components/Tabs/workspace/ConnectionsPanel.tsx
// Stage 4, Screen 11 — Connections (connector list, health/freshness, register form, zero secret exposure).
import {
  formatConnectionStateLabel,
  type Connection,
  type SourceContract
} from "../../../api/client";
import { Badge, Card, StateView, type ViewState } from "../../ui";
import { formatTenantDateTime } from "../../../utils/datetime";
import { healthTone, stateTone } from "./workspaceHelpers";

export interface ConnectionsPanelProps {
  connections: Connection[];
  contracts: SourceContract[];
  selectedContractId: string;
  onChangeContractId: (id: string) => void;
  newCadenceSeconds: string;
  onChangeCadenceSeconds: (val: string) => void;
  onRegisterConnection: () => void | Promise<void>;
  onToggleState: (conn: Connection, action: "pause" | "suspend" | "resume" | "disconnect") => void | Promise<void>;
  onInspectDetails: (conn: Connection) => void;
  actionLoading: string | null;
  loading: boolean;
  displayTimezone?: string | null;
}

export function ConnectionsPanel({
  connections,
  contracts,
  selectedContractId,
  onChangeContractId,
  newCadenceSeconds,
  onChangeCadenceSeconds,
  onRegisterConnection,
  onToggleState,
  onInspectDetails,
  actionLoading,
  loading,
  displayTimezone = null
}: ConnectionsPanelProps) {
  const staleOrDelayed = connections.filter((c) => c.health === "STALE" || c.health === "DELAYED").length;
  const viewState: ViewState = loading && connections.length === 0
    ? { kind: "loading", message: "Loading configured connectors..." }
    : connections.length === 0
      ? { kind: "empty", reason: "No source connections registered yet. Register one below against an approved source contract." }
      : { kind: "ok" };

  return (
    <div className="ds-stack">
      {staleOrDelayed > 0 && (
        <div className="ds-auth-callout ds-auth-callout--warning" role="status">
          <strong>Freshness Warning:</strong> {staleOrDelayed} connection(s) are <strong>STALE</strong> or <strong>DELAYED</strong>.
          A source outage or overdue sync is never treated as zero work activity.
        </div>
      )}

      <Card
        title="Register New Source Connection"
        subtitle="Bind a connector to an approved source contract. Credentials, tokens, and secrets are never displayed or returned by the API."
        actions={<Badge tone="aubergine">{contracts.length} Contracts</Badge>}
      >
        <form
          className="form-grid"
          onSubmit={(e) => {
            e.preventDefault();
            void onRegisterConnection();
          }}
        >
          <div className="form-group">
            <label htmlFor="approved-source-contract" className="form-label">Approved Source Contract</label>
            <select
              id="approved-source-contract"
              className="form-input"
              value={selectedContractId}
              onChange={(e) => onChangeContractId(e.target.value)}
              disabled={contracts.length === 0}
            >
              {contracts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.source} v{c.version} ({c.status}) — {c.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label htmlFor="expected-cadence-seconds" className="form-label">Expected Cadence (seconds)</label>
            <input
              id="expected-cadence-seconds"
              type="number"
              min={60}
              max={604800}
              className="form-input"
              value={newCadenceSeconds}
              onChange={(e) => onChangeCadenceSeconds(e.target.value)}
              required
            />
          </div>
          <div className="button-group" style={{ gridColumn: "1 / -1" }}>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={actionLoading === "register" || !selectedContractId}
            >
              {actionLoading === "register" ? "Registering..." : "Register Connection"}
            </button>
          </div>
        </form>
      </Card>

      <Card
        title="Configured Connections"
        subtitle="Lifecycle transitions enforce server-side authorization, Idempotency-Key, and optimistic concurrency (ETag / If-Match)."
        actions={<Badge tone="neutral">{connections.length} Connections</Badge>}
      >
        <StateView state={viewState}>
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col">State</th>
                  <th scope="col">Freshness</th>
                  <th scope="col">Cadence</th>
                  <th scope="col">Last Successful Sync</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {connections.map((conn) => {
                  const isActive = conn.state === "ACTIVE" || conn.state === "RESUMED";
                  const isPausedOrSuspended = conn.state === "PAUSED" || conn.state === "SUSPENDED";
                  const isTerminal = conn.state === "DISCONNECTED" || conn.state === "REVOKED";
                  const busy = actionLoading === conn.id;
                  return (
                    <tr key={conn.id}>
                      <td>
                        <strong>{conn.source}</strong>
                        <div className="monospace text-sm" style={{ color: "var(--ds-ink-600)" }}>
                          {conn.id.slice(0, 8)}…
                        </div>
                      </td>
                      <td>
                        <Badge tone={stateTone(conn.state)}>{formatConnectionStateLabel(conn.state)}</Badge>
                      </td>
                      <td>
                        <Badge tone={healthTone(conn.health)}>{conn.health}</Badge>
                      </td>
                      <td className="monospace text-sm">{conn.expected_cadence_seconds}s</td>
                      <td className="monospace text-sm">
                        {conn.last_success_at ? formatTenantDateTime(conn.last_success_at, displayTimezone) : "Never synced"}
                      </td>
                      <td>
                        <div className="ds-toolbar-row">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => onInspectDetails(conn)}
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={!isActive || busy}
                            onClick={() => void onToggleState(conn, "pause")}
                          >
                            Pause
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={!isPausedOrSuspended || busy}
                            onClick={() => void onToggleState(conn, "resume")}
                          >
                            Resume
                          </button>
                          <button
                            type="button"
                            className="btn btn-warning btn-sm"
                            disabled={!isActive || busy}
                            onClick={() => void onToggleState(conn, "suspend")}
                          >
                            Suspend
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            disabled={isTerminal || busy}
                            onClick={() => void onToggleState(conn, "disconnect")}
                          >
                            Disconnect
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </StateView>
      </Card>
    </div>
  );
}
