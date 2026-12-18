// frontend/src/components/Tabs/ai/AiQuotaAndAuditPanel.tsx
// Stage 8, Screen 25 — Per-tenant AI quota visibility, AI proposal audit log, and external action reconciliation.
import type { ActionAttemptView, AiQuotaStatus, AiRunView } from "../../../api/client";
import { formatTenantDateTime } from "../../../utils/datetime";
import { Badge, Card, StateView } from "../../ui";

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
          <StateView
            state={
              loading && runs.length === 0
                ? { kind: "loading" }
                : runs.length === 0
                  ? { kind: "empty", reason: "No AI runs recorded yet. Generate an explanation above to record a bounded proposal." }
                  : { kind: "ok" }
            }
          >
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Run ID</th>
                    <th scope="col">Use Case</th>
                    <th scope="col">Status</th>
                    <th scope="col">Tokens In / Out</th>
                    <th scope="col">Created At</th>
                    <th scope="col">Review Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.slice(0, 8).map((r) => (
                    <tr key={r.id}>
                      <td><code className="monospace text-sm">{r.id.slice(0, 8)}...</code></td>
                      <td>{r.useCaseKey} (v{r.useCaseVersion})</td>
                      <td>
                        <Badge tone={r.status === "PROPOSED" ? "warning" : r.status === "ACCEPTED" ? "success" : "danger"}>
                          {r.status}
                        </Badge>
                      </td>
                      <td className="monospace text-sm">{r.tokensIn || 0} / {r.tokensOut || 0}</td>
                      <td className="monospace text-sm">{formatTenantDateTime(r.createdAt, displayTimezone)}</td>
                      <td>
                        {r.status === "PROPOSED" ? (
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
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </StateView>
        </div>
      </Card>

      <Card
        title="External Action Attempts & Outcome Reconciliation"
        subtitle="Lists every fencing-token-protected action attempt. Any attempt in UNKNOWN_OUTCOME must be reconciled against provider receipts before retry."
        actions={<Badge tone="neutral">{actionHistory.length} Attempts</Badge>}
      >
        <div id="ai-action-attempts">
          <StateView
            state={
              loading && actionHistory.length === 0
                ? { kind: "loading" }
                : actionHistory.length === 0
                  ? { kind: "empty", reason: "No external action attempts recorded for this tenant yet." }
                  : { kind: "ok" }
            }
          >
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Attempt ID</th>
                    <th scope="col">Tool</th>
                    <th scope="col">Target</th>
                    <th scope="col">State</th>
                    <th scope="col">Fencing Token</th>
                    <th scope="col">Reconcile</th>
                  </tr>
                </thead>
                <tbody>
                  {actionHistory.slice(0, 10).map((att) => {
                    const fencing = (att as ActionAttemptView & { fencing_token?: number }).fencing_token ?? att.fencingToken ?? 0;
                    return (
                      <tr key={att.id}>
                        <td><code className="monospace text-sm">{String(att.id).slice(0, 8)}...</code></td>
                        <td className="monospace text-sm">{att.tool}</td>
                        <td className="monospace text-sm">{att.target}</td>
                        <td>
                          <Badge tone={att.state === "SUCCEEDED" ? "success" : att.state === "UNKNOWN_OUTCOME" ? "warning" : "neutral"}>
                            {att.state}
                          </Badge>
                        </td>
                        <td className="monospace text-sm">#{fencing}</td>
                        <td>
                          {att.state === "UNKNOWN_OUTCOME" ? (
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
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </StateView>
        </div>
      </Card>
    </div>
  );
}
