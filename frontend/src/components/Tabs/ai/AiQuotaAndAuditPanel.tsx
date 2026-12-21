// frontend/src/components/Tabs/ai/AiQuotaAndAuditPanel.tsx
// Stage 8, Screen 25 — Per-tenant AI quota visibility, AI proposal audit log, and external action reconciliation.
import { useMemo, useState } from "react";
import type { ActionAttemptView, AiQuotaStatus, AiRunView } from "../../../api/client";
import { formatTenantDateTime } from "../../../utils/datetime";
import { Badge, Card, DataTable, type DataTableColumn } from "../../ui";

export interface AiQuotaAndAuditPanelProps {
  quota: AiQuotaStatus | null;
  runs: AiRunView[];
  actionHistory: ActionAttemptView[];
  loading: boolean;
  displayTimezone?: string | null;
  onAcceptProposal: (runId: string) => void | Promise<void>;
  onDiscardProposal: (runId: string) => void | Promise<void>;
  onReconcileAction: (attemptId: string) => void | Promise<void>;
}

export function AiQuotaAndAuditPanel({
  quota,
  runs,
  actionHistory,
  loading,
  displayTimezone = null,
  onAcceptProposal,
  onDiscardProposal,
  onReconcileAction
}: AiQuotaAndAuditPanelProps) {
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const filteredRuns = useMemo(
    () => (statusFilter === "ALL" ? runs : runs.filter((r) => r.status === statusFilter)),
    [runs, statusFilter]
  );
  return (
    <div className="ds-stack">
      {quota && (
        <Card
          title={`Tenant Monthly AI Quota (${quota.window})`}
          subtitle="Atomic per-tenant monthly budget tracking (UTC). Returns HTTP 429 with Retry-After when exhausted; kill switches always override quota immediately."
          actions={
            <Badge tone={quota.allAiDisabled ? "coral" : "aubergine"}>
              {quota.allAiDisabled
                ? "ALL AI DISABLED BY KILL SWITCH"
                : `RESET ${new Date(quota.resetAt).toISOString().slice(0, 10)}`}
            </Badge>
          }
        >
          <div id="ai-quota" className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Use Case</th>
                  <th scope="col">Model</th>
                  <th scope="col">Spent / Cap (minor)</th>
                  <th scope="col">Remaining Slots (Est.)</th>
                  <th scope="col">Override Status</th>
                </tr>
              </thead>
              <tbody>
                {quota.useCases.map((uc) => {
                  const exhausted = uc.remainingMinor !== null && uc.remainingMinor < uc.estimatedRunCostMinor;
                  return (
                    <tr key={uc.useCaseKey}>
                      <td className="monospace text-sm">{uc.useCaseKey} (v{uc.version})</td>
                      <td className="monospace text-sm">{uc.modelRef}</td>
                      <td>{uc.spentMinor} / {uc.monthlyBudgetMinor}</td>
                      <td>
                        <strong>{uc.remainingRunsEst}</strong> ({uc.remainingMinor} remaining)
                      </td>
                      <td>
                        <Badge tone={uc.killSwitchActive ? "coral" : exhausted ? "warning" : "success"}>
                          {uc.killSwitchActive
                            ? "KILL-SWITCH DISABLED"
                            : exhausted
                              ? "QUOTA EXHAUSTED (429)"
                              : "OPERATIONAL"}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card
        title="Audit Log: AI Runs & Proposals"
        subtitle="Immutable audit record of all model requests, validator outcomes, token costs, and human review decisions."
        actions={<Badge tone="neutral">{runs.length} Runs Recorded</Badge>}
      >
        <div id="ai-proposals">
          <DataTable
            caption="AI Runs and Proposals"
            rows={filteredRuns}
            getRowKey={(r) => r.id}
            state={
              loading && runs.length === 0
                ? { kind: "loading" }
                : filteredRuns.length === 0
                  ? { kind: "empty", reason: "No AI runs match the selected filter. Generate an explanation above to record a bounded proposal." }
                  : { kind: "ok" }
            }
            defaultSortKey="createdAt"
            defaultSortDir="desc"
            toolbar={
              <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                <label className="text-sm" htmlFor="ai-runs-status-filter">
                  Status
                </label>
                <select
                  id="ai-runs-status-filter"
                  className="form-input"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="ALL">All ({runs.length})</option>
                  <option value="PROPOSED">PROPOSED</option>
                  <option value="ACCEPTED">ACCEPTED</option>
                  <option value="DISCARDED">DISCARDED</option>
                  <option value="REJECTED">REJECTED</option>
                </select>
              </div>
            }
            columns={[
              {
                key: "id",
                header: "Run ID",
                className: "monospace text-sm",
                render: (r) => <code className="monospace text-sm">{r.id.slice(0, 8)}...</code>
              },
              {
                key: "useCaseKey",
                header: "Use Case",
                sortValue: (r) => r.useCaseKey,
                render: (r) => <>{r.useCaseKey} (v{r.useCaseVersion})</>
              },
              {
                key: "status",
                header: "Status",
                sortValue: (r) => r.status,
                render: (r) => (
                  <Badge tone={r.status === "PROPOSED" ? "warning" : r.status === "ACCEPTED" ? "success" : "danger"}>
                    {r.status}
                  </Badge>
                )
              },
              {
                key: "tokens",
                header: "Tokens In / Out",
                className: "monospace text-sm",
                sortValue: (r) => (r.tokensIn || 0) + (r.tokensOut || 0),
                render: (r) => <>{r.tokensIn || 0} / {r.tokensOut || 0}</>
              },
              {
                key: "createdAt",
                header: "Created At",
                className: "monospace text-sm",
                sortValue: (r) => Date.parse(r.createdAt) || 0,
                render: (r) => <>{formatTenantDateTime(r.createdAt, displayTimezone)}</>
              },
              {
                key: "actions",
                header: "Review Actions",
                render: (r) =>
                  r.status === "PROPOSED" ? (
                    <div className="ds-toolbar-row">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={loading}
                        onClick={() => void onAcceptProposal(r.id)}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={loading}
                        onClick={() => void onDiscardProposal(r.id)}
                      >
                        Discard
                      </button>
                    </div>
                  ) : (
                    <span className="text-muted text-sm">—</span>
                  )
              }
            ] as DataTableColumn<AiRunView>[]}
          />
        </div>
      </Card>

      <Card
        title="External Action Attempts & Outcome Reconciliation"
        subtitle="Lists every fencing-token-protected action attempt. Any attempt in UNKNOWN_OUTCOME must be reconciled against provider receipts before retry."
        actions={<Badge tone="neutral">{actionHistory.length} Attempts</Badge>}
      >
        <div id="ai-action-attempts">
          <DataTable
            caption="External Action Attempts and Outcome Reconciliation"
            rows={actionHistory}
            getRowKey={(att) => String(att.id)}
            state={
              loading && actionHistory.length === 0
                ? { kind: "loading" }
                : actionHistory.length === 0
                  ? { kind: "empty", reason: "No external action attempts recorded for this tenant yet." }
                  : { kind: "ok" }
            }
            defaultSortKey="fencingToken"
            defaultSortDir="desc"
            columns={[
              {
                key: "id",
                header: "Attempt ID",
                className: "monospace text-sm",
                render: (att) => <code className="monospace text-sm">{String(att.id).slice(0, 8)}...</code>
              },
              {
                key: "tool",
                header: "Tool",
                className: "monospace text-sm",
                sortValue: (att) => att.tool,
                render: (att) => <>{att.tool}</>
              },
              {
                key: "target",
                header: "Target",
                className: "monospace text-sm",
                sortValue: (att) => att.target,
                render: (att) => <>{att.target}</>
              },
              {
                key: "state",
                header: "State",
                sortValue: (att) => att.state,
                render: (att) => (
                  <Badge tone={att.state === "SUCCEEDED" ? "success" : att.state === "UNKNOWN_OUTCOME" ? "warning" : "neutral"}>
                    {att.state}
                  </Badge>
                )
              },
              {
                key: "fencingToken",
                header: "Fencing Token",
                className: "monospace text-sm",
                sortValue: (att) => (att as ActionAttemptView & { fencing_token?: number }).fencing_token ?? att.fencingToken ?? 0,
                render: (att) => <>#{(att as ActionAttemptView & { fencing_token?: number }).fencing_token ?? att.fencingToken ?? 0}</>
              },
              {
                key: "reconcile",
                header: "Reconcile",
                render: (att) =>
                  att.state === "UNKNOWN_OUTCOME" ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={loading}
                      onClick={() => void onReconcileAction(att.id)}
                    >
                      Reconcile Provider Receipt
                    </button>
                  ) : (
                    <span className="text-muted text-sm">Settled</span>
                  )
              }
            ] as DataTableColumn<ActionAttemptView>[]}
          />
        </div>
      </Card>
    </div>
  );
}
