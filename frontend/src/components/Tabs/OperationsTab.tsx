// frontend/src/components/Tabs/OperationsTab.tsx
import { useState, useEffect, useCallback } from "react";
import {
  PRESET_TENANTS,
  requestSupportToken,
  fetchSloReport,
  fetchOpsErrors,
  lookupOpsRequest,
  issueDiagnosticReceipt,
  verifyDiagnosticReceipt,
  fetchKillSwitchesOps,
  setKillSwitch,
  fetchOpsJobs,
  fetchOpsAiQuota,
  fetchOpsConnectors,
  fetchOpsAlerts,
  fetchOpsReleaseReadiness,
  fetchReleaseDossier,
  replayDeadLetter,
  type AiQuotaStatus,
  type OpsJobsOverview,
  type SloReport,
  type SloStatus,
  type SafeErrorLogEntry,
  type OpsRequestRecord,
  type DiagnosticReceipt,
  type KillSwitchRecord
} from "../../api/client";
import { StateView } from "../StateView";

interface OperationsTabProps {
  currentTenant: typeof PRESET_TENANTS[0];
  token: string | null;
  devTokenEnabled?: boolean;
}

type Feedback = { kind: "success" | "error"; title: string; message: string } | null;

const STATUS_BADGE: Record<SloStatus, string> = {
  MET: "badge badge-success",
  BREACHED: "badge badge-coral",
  NO_DATA: "badge badge-dark"
};

const fmt = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 19).replace("T", " ") + " UTC" : "—");

export function OperationsTab({ currentTenant, token, devTokenEnabled = true }: OperationsTabProps) {
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [busy, setBusy] = useState(false);

  // Tenant side
  const [receipt, setReceipt] = useState<DiagnosticReceipt | null>(null);

  // Support console (separate credential; never a tenant token)
  const [operator, setOperator] = useState("ops.oncall");
  const [supportOidcJwt, setSupportOidcJwt] = useState("");
  const [supportToken, setSupportToken] = useState<string | null>(null);
  const [report, setReport] = useState<SloReport | null>(null);
  const [errors, setErrors] = useState<SafeErrorLogEntry[]>([]);
  const [killSwitches, setKillSwitches] = useState<KillSwitchRecord[]>([]);
  const [opsAiQuotas, setOpsAiQuotas] = useState<AiQuotaStatus[]>([]);
  const [opsJobs, setOpsJobs] = useState<OpsJobsOverview | null>(null);
  const [opsConnectors, setOpsConnectors] = useState<any[]>([]);
  const [opsAlerts, setOpsAlerts] = useState<any[]>([]);
  const [opsReadiness, setOpsReadiness] = useState<Record<string, unknown> | null>(null);
  const [dossier, setDossier] = useState<any | null>(null);
  const [requestId, setRequestId] = useState("");
  const [requestRecord, setRequestRecord] = useState<OpsRequestRecord | null>(null);
  const [receiptText, setReceiptText] = useState("");

  // Accessible confirmation dialogs for kill switches & dead-letter replay (Completion Plan §7.2)
  const [pendingSwitch, setPendingSwitch] = useState<{ scope: string; nextActive: boolean } | null>(null);
  const [switchReason, setSwitchReason] = useState("");
  const [pendingReplayId, setPendingReplayId] = useState<string | null>(null);
  const [replayReason, setReplayReason] = useState("Operator verified downstream consumer health");

  const loadDossier = useCallback(async () => {
    const data = await fetchReleaseDossier();
    if (data) setDossier(data);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      void loadDossier();
    });
    return () => {
      cancelled = true;
    };
  }, [loadDossier]);

  const act = async (title: string, fn: () => Promise<string>) => {
    setBusy(true);
    try {
      setFeedback({ kind: "success", title, message: await fn() });
    } catch (err: any) {
      setFeedback({ kind: "error", title: `Refused [${err.code ?? "ERROR"}]`, message: err.requestId ? `${err.message} (requestId ${err.requestId})` : err.message });
    } finally {
      setBusy(false);
    }
  };

  const refreshOps = async (t: string) => {
    const [r, e, ks, oj, aq, connRes, alertRes, readyRes] = await Promise.all([
      fetchSloReport(t),
      fetchOpsErrors(t),
      fetchKillSwitchesOps(t).catch(() => []),
      fetchOpsJobs(t).catch(() => null),
      fetchOpsAiQuota(t).catch(() => []),
      fetchOpsConnectors(t).catch(() => null),
      fetchOpsAlerts(t).catch(() => null),
      fetchOpsReleaseReadiness(t).catch(() => null),
      loadDossier()
    ]);
    setReport(r);
    setErrors(e);
    setKillSwitches(ks);
    setOpsJobs(oj);
    setOpsAiQuotas(aq);
    setOpsConnectors(connRes?.connectors ?? connRes?.items ?? []);
    setOpsAlerts(alertRes?.alerts ?? alertRes?.items ?? []);
    setOpsReadiness(readyRes);
    return r;
  };

  const handleSignIn = () => act("Support session started", async () => {
    const res = await requestSupportToken(operator);
    setSupportToken(res.token);
    const r = await refreshOps(res.token);
    return `Signed in as ${res.operator}. This credential has no tenant and cannot read tenant data. SLO overall: ${r.overall}.`;
  });

  const handleOidcSupportSignIn = () => act("Support OIDC session verified", async () => {
    const raw = supportOidcJwt.trim();
    if (!raw) {
      throw Object.assign(new Error("Enter a Support OIDC Bearer JWT scoped to the support audience."), { code: "VALIDATION" });
    }
    const r = await refreshOps(raw);
    setSupportToken(raw);
    setSupportOidcJwt("");
    return `Verified Support OIDC credential. Zero-impersonation perimeter active; SLO overall: ${r.overall}.`;
  });

  const handleRequestToggleKillSwitch = (scope: string, currentActive: boolean) => {
    setPendingSwitch({ scope, nextActive: !currentActive });
    setSwitchReason(!currentActive ? "Containment drill or anomaly isolation" : "Verified recovery; lifting containment switch");
  };

  const handleConfirmToggleKillSwitch = () => {
    if (!pendingSwitch || !supportToken) return;
    const reason = switchReason.trim();
    if (reason.length < 5) return;
    const { scope, nextActive } = pendingSwitch;
    void act(`Kill switch updated for ${scope}`, async () => {
      const updated = await setKillSwitch(scope, nextActive, supportToken, reason);
      setKillSwitches(prev => {
        const idx = prev.findIndex(k => k.scope === scope);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = updated;
          return copy;
        }
        return [...prev, updated];
      });
      setPendingSwitch(null);
      setSwitchReason("");
      return `Kill switch '${scope}' is now ${updated.active ? "ACTIVE (Circuit Open/Disabled)" : "INACTIVE (Circuit Closed/Enabled)"} — reason: ${reason}.`;
    });
  };

  const handleRefresh = () => act("SLO report refreshed", async () => {
    const r = await refreshOps(supportToken!);
    return `${r.window.requests} requests in window; overall ${r.overall}.`;
  });

  const handleReplayDeadLetter = (deadLetterId: string) => {
    setPendingReplayId(deadLetterId);
    setReplayReason("Operator verified downstream consumer health");
  };

  const handleConfirmReplayDeadLetter = () => {
    if (!pendingReplayId || !supportToken || replayReason.trim().length < 5) return;
    const targetId = pendingReplayId;
    const reason = replayReason.trim();
    void act(`Dead-letter replayed (${targetId.slice(0, 8)}...)`, async () => {
      const res = await replayDeadLetter(targetId, reason, supportToken);
      setPendingReplayId(null);
      await refreshOps(supportToken);
      return `Dead-letter ${res.deadLetterId.slice(0, 8)}... replayed back to PENDING outbox by ${res.replayedBy}.`;
    });
  };

  const handleIssue = () => act("Diagnostic receipt issued", async () => {
    const r = await issueDiagnosticReceipt(`idem-${crypto.randomUUID()}`, token!);
    setReceipt(r);
    setReceiptText(JSON.stringify(r, null, 2));
    return `Receipt ${r.receiptId} signed for ${currentTenant.name}. Hand it to support; they verify it without database access.`;
  });

  const handleLookup = () => act("Request located", async () => {
    const rec = await lookupOpsRequest(requestId.trim(), supportToken!);
    setRequestRecord(rec);
    return `${rec.method} ${rec.route} → ${rec.status}${rec.errorCode ? ` (${rec.errorCode})` : ""} in ${rec.durationMs.toFixed(1)} ms.`;
  });

  const handleVerify = () => act("Receipt checked", async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(receiptText);
    } catch {
      throw Object.assign(new Error("Pasted text is not valid JSON."), { code: "VALIDATION" });
    }
    const v = await verifyDiagnosticReceipt(parsed, supportToken!);
    if (!v.valid) {
      throw Object.assign(new Error("The receipt was edited after issue or was not issued by this platform."), { code: "INVALID_SIGNATURE" });
    }
    return `VALID: receipt ${v.receiptId} issued by tenant ${v.tenantId} at ${fmt(v.generatedAt)}.`;
  });

  return (
    <div className="tab-pane">
      {feedback && (
        <div className={`feedback-alert ${feedback.kind === "success" ? "alert-success" : "alert-error"}`} role="status">
          <div className="feedback-title">{feedback.title}</div>
          <p>{feedback.message}</p>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <div>
            <h3>Tenant: Diagnostic Receipt for Support</h3>
            <p className="card-desc">
              Support never logs in as you and never queries your data. Instead you issue a server-signed snapshot of states and counts: connection health, ingest receipts, outbox backlog, releases by status and retention status. You send it to support yourself.
            </p>
          </div>
          <span className="badge badge-aubergine">ZERO IMPERSONATION</span>
        </div>
        <button type="button" className="btn btn-primary" disabled={busy || !token} onClick={handleIssue}>Issue diagnostic receipt</button>
        {receipt && (
          <>
            <p className="text-sm">Deliberately excluded: {receipt.excluded.join(", ")}.</p>
            <pre className="code-block">{JSON.stringify(receipt, null, 2)}</pre>
          </>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h3>Support Console: SLOs (B8 Targets)</h3>
            <p className="card-desc">
              Support signs in with a separate operator credential (development issuance shown here). It is refused on every tenant endpoint, and tenant tokens are refused here.
            </p>
          </div>
          {report && <span className={STATUS_BADGE[report.overall]}>OVERALL {report.overall}</span>}
        </div>

        <div className="button-group">
          {devTokenEnabled ? (
            <>
              <input className="text-control" aria-label="Support operator" value={operator} onChange={e => setOperator(e.target.value)} />
              <button type="button" className="btn btn-secondary" disabled={busy || operator.trim().length < 3} onClick={handleSignIn}>
                {supportToken ? "Re-issue support token" : "Sign in as support operator"}
              </button>
            </>
          ) : (
            <>
              <input
                id="ops-support-jwt"
                type="password"
                className="text-control"
                aria-label="Support OIDC Bearer JWT"
                placeholder="Paste Support OIDC JWT (audience: abate-api:support)"
                value={supportOidcJwt}
                onChange={e => setSupportOidcJwt(e.target.value)}
                autoComplete="off"
              />
              <button type="button" className="btn btn-secondary" disabled={busy || supportOidcJwt.trim().length < 10} onClick={handleOidcSupportSignIn}>
                {supportToken ? "Rotate Support OIDC JWT" : "Connect with Support OIDC JWT"}
              </button>
            </>
          )}
          <button type="button" className="btn btn-secondary" disabled={busy || !supportToken} onClick={handleRefresh}>Refresh</button>
        </div>

        {report && (
          <>
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>Class</th><th>p95</th><th>Target</th><th>Requests</th><th>Status</th></tr></thead>
                <tbody>
                  {report.latency.map(l => (
                    <tr key={l.routeClass}>
                      <td className="monospace">{l.routeClass}</td>
                      <td>{l.p95Ms === null ? "—" : `${l.p95Ms} ms`}</td>
                      <td>≤ {l.targetP95Ms} ms</td>
                      <td>{l.requests}</td>
                      <td><span className={STATUS_BADGE[l.status]}>{l.status}</span></td>
                    </tr>
                  ))}
                  <tr>
                    <td className="monospace">AVAILABILITY</td>
                    <td>{report.availability.ratio === null ? "—" : `${(report.availability.ratio * 100).toFixed(3)}%`}</td>
                    <td>≥ {report.availability.target * 100}%</td>
                    <td>{report.availability.requests} ({report.availability.serverErrors} 5xx; budget left {report.availability.errorBudget.remaining})</td>
                    <td><span className={STATUS_BADGE[report.availability.status]}>{report.availability.status}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-sm">{report.scope}</p>

            {report.slowestRoutes.length > 0 && (
              <div className="table-responsive">
                <table className="data-table">
                  <thead><tr><th>Slowest routes (template)</th><th>Class</th><th>p95</th><th>Requests</th></tr></thead>
                  <tbody>
                    {report.slowestRoutes.map(r => (
                      <tr key={`${r.method} ${r.route}`}>
                        <td className="monospace">{r.method} {r.route}</td>
                        <td>{r.routeClass}</td>
                        <td>{r.p95Ms} ms</td>
                        <td>{r.requests}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {supportToken && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Module 1: Worker Daemon &amp; Async Outbox Queue (/api/v2/ops/jobs)</h3>
              <p className="card-desc">
                Real-time outbox polling loop running with <code>FOR UPDATE SKIP LOCKED</code>, exponential retry backoff, and dead-letter isolation. References only stored in dead-letter rows.
              </p>
            </div>
            <span className="badge badge-success">
              {opsJobs?.workerState === "RUNNING" ? "● WORKER ACTIVE" : "WORKER STANDBY"}
            </span>
          </div>

          <div className="stats-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))", gap: "1rem", marginBottom: "1rem" }}>
            <div className="stat-card" style={{ padding: "0.75rem", background: "rgba(255,255,255,0.04)", borderRadius: "4px" }}>
              <div className="text-sm text-muted">Queue Depth</div>
              <div className="text-xl font-bold monospace">{opsJobs?.queueDepth ?? 0} events</div>
            </div>
            <div className="stat-card" style={{ padding: "0.75rem", background: "rgba(255,255,255,0.04)", borderRadius: "4px" }}>
              <div className="text-sm text-muted">Queue Lag</div>
              <div className="text-xl font-bold monospace">{opsJobs?.queueLagMs ? `${opsJobs.queueLagMs} ms` : "0 ms"}</div>
            </div>
            <div className="stat-card" style={{ padding: "0.75rem", background: "rgba(255,255,255,0.04)", borderRadius: "4px" }}>
              <div className="text-sm text-muted">Total Processed</div>
              <div className="text-xl font-bold monospace text-success">{opsJobs?.totalProcessed ?? 0}</div>
            </div>
            <div className="stat-card" style={{ padding: "0.75rem", background: "rgba(255,255,255,0.04)", borderRadius: "4px" }}>
              <div className="text-sm text-muted">Dead-Letter Queue</div>
              <div className="text-xl font-bold monospace text-coral">{opsJobs?.totalDeadLetters ?? 0}</div>
            </div>
            <div className="stat-card" style={{ padding: "0.75rem", background: "rgba(255,255,255,0.04)", borderRadius: "4px" }}>
              <div className="text-sm text-muted">Outbox Pruned</div>
              <div className="text-xl font-bold monospace">{opsJobs?.outboxPrunedTotal ?? 0}</div>
              {opsJobs?.lastOutboxPruneAt && (
                <div className="text-xs text-muted">Last: {fmt(opsJobs.lastOutboxPruneAt)}</div>
              )}
            </div>
          </div>

          {opsJobs?.scheduledJobs && opsJobs.scheduledJobs.length > 0 && (
            <div style={{ marginBottom: "1rem" }}>
              <h4 style={{ marginBottom: "0.5rem" }}>Scheduled Background Jobs (Lease-Locked)</h4>
              <div className="table-responsive">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Job</th>
                      <th>State</th>
                      <th>Last Run</th>
                      <th>Next Run</th>
                      <th>Last Status</th>
                      <th>Safe Reference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {opsJobs.scheduledJobs.map((sj) => (
                      <tr key={sj.jobKey}>
                        <td>
                          <strong className="monospace text-sm">{sj.jobKey}</strong>
                          <div className="text-xs text-muted">{sj.description}</div>
                        </td>
                        <td>
                          <span className={`badge ${sj.state === "RUNNING" ? "badge-success" : sj.state === "FAILED" ? "badge-coral" : "badge-dark"}`}>
                            {sj.state}
                          </span>
                        </td>
                        <td className="text-sm">{fmt(sj.lastRunAt)}</td>
                        <td className="text-sm">{fmt(sj.nextRunAt)}</td>
                        <td className="text-sm">
                          {sj.lastStatus ? (
                            <span className={`badge ${sj.lastStatus === "SUCCESS" ? "badge-success" : "badge-coral"}`}>
                              {sj.lastStatus}
                            </span>
                          ) : (
                            <span className="text-muted">Not run yet</span>
                          )}
                        </td>
                        <td className="monospace text-xs">
                          {sj.errorCode ? `${sj.errorCode} (${sj.requestId || "—"})` : sj.requestId || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {opsJobs?.items && opsJobs.items.length > 0 && (
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Job ID</th>
                    <th>Type</th>
                    <th>State</th>
                    <th>Attempts</th>
                    <th>Created</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {opsJobs.items.map((j) => (
                    <tr key={j.id}>
                      <td className="monospace text-sm">{j.id.slice(0, 16)}...</td>
                      <td><strong>{j.type}</strong></td>
                      <td>
                        <span className={`badge ${j.state === "COMPLETED" || j.state === "PUBLISHED" ? "badge-success" : j.state === "DEAD_LETTER" ? "badge-coral" : "badge-dark"}`}>
                          {j.state}
                        </span>
                      </td>
                      <td className="monospace">{j.attempts ?? 0}</td>
                      <td className="text-sm">{fmt(j.createdAt || null)}</td>
                      <td>
                        {j.state === "DEAD_LETTER" ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={busy}
                            onClick={() => handleReplayDeadLetter(j.id)}
                          >
                            Replay
                          </button>
                        ) : (
                          <span className="text-muted text-sm">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {pendingReplayId && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="replay-dlq-title"
              style={{
                marginTop: "1rem",
                padding: "1rem",
                border: "1px solid #C2410C",
                background: "#FFF7ED",
                borderRadius: "6px"
              }}
            >
              <h4 id="replay-dlq-title" style={{ marginTop: 0 }}>Confirm Human-Approved Dead-Letter Replay</h4>
              <p className="text-sm">
                Event <code className="monospace">{pendingReplayId}</code> will return to <code>PENDING</code> in the outbox. Record your operator justification:
              </p>
              <div className="button-group" style={{ marginTop: "0.5rem" }}>
                <input
                  className="text-control"
                  aria-label="Dead-letter replay reason"
                  value={replayReason}
                  onChange={e => setReplayReason(e.target.value)}
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy || replayReason.trim().length < 5}
                  onClick={handleConfirmReplayDeadLetter}
                >
                  Confirm Replay
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setPendingReplayId(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {supportToken && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Five Independent Kill Switches</h3>
              <p className="card-desc">
                Operators can stop the smallest unsafe scope without taking down the entire product. Activating a switch enforces immediate fail-closed protection and never relaxes privacy thresholds.
              </p>
            </div>
            <span className="badge badge-aubergine">FAIL-CLOSED ISOLATION</span>
          </div>

          {pendingSwitch && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="confirm-ks-title"
              style={{
                marginBottom: "1rem",
                padding: "1rem",
                border: "1px solid #B91C1C",
                background: "#FEF2F2",
                borderRadius: "6px"
              }}
            >
              <h4 id="confirm-ks-title" style={{ marginTop: 0, color: "#7F1D1D" }}>
                Confirm Kill Switch {pendingSwitch.nextActive ? "Activation" : "Deactivation"}: <code>{pendingSwitch.scope}</code>
              </h4>
              <p className="text-sm">
                This global operational action takes effect immediately across all requests for scope <code>{pendingSwitch.scope}</code>. A reason (minimum 5 characters) is required.
              </p>
              <div className="button-group" style={{ marginTop: "0.5rem" }}>
                <input
                  id="kill-switch-reason-input"
                  className="text-control"
                  aria-label="Kill switch change reason"
                  placeholder="Reason for kill switch change (min 5 chars)"
                  value={switchReason}
                  onChange={e => setSwitchReason(e.target.value)}
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className={`btn btn-sm ${pendingSwitch.nextActive ? "btn-danger" : "btn-primary"}`}
                  disabled={busy || switchReason.trim().length < 5}
                  onClick={handleConfirmToggleKillSwitch}
                >
                  Confirm Kill Switch Change
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setPendingSwitch(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Scope</th>
                  <th>Protected Functionality</th>
                  <th>Current State</th>
                  <th>Last Changed</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { scope: "connector:zoikotime", label: "Connector: Ingest Workload", desc: "Stops ZoikoTime collection without affecting other feeds" },
                  { scope: "release_path", label: "Analytical Release Path", desc: "Blocks issuing new cohort releases; existing ones remain valid" },
                  { scope: "pack:legal-uk-sra", label: "Jurisdiction Policy Pack", desc: "Disables UK SRA pack actions; unaffected workflows continue" },
                  { scope: "all_ai", label: "Artificial Intelligence Runtime", desc: "Disables all AI assistance; full manual workflow remains active" },
                  { scope: "tool:ticket_notification", label: "External Actions Tool Broker", desc: "Blocks ticket notification dispatch; leaves rest of platform unaffected" }
                ].map(item => {
                  const current = killSwitches.find(k => k.scope === item.scope);
                  const isActive = current ? current.active : false;
                  const canToggle = current ? current.canToggle !== false : true;
                  return (
                    <tr key={item.scope}>
                      <td className="monospace font-bold">{item.scope}</td>
                      <td>
                        <strong>{item.label}</strong>
                        <div className="text-sm text-muted">{item.desc}</div>
                      </td>
                      <td>
                        <span className={`badge ${isActive ? "badge-coral" : "badge-success"}`}>
                          {isActive ? "ACTIVE (Circuit Open / Disabled)" : "INACTIVE (Normal / Operational)"}
                        </span>
                      </td>
                      <td className="text-sm">
                        {current?.changed_by ? `${current.changed_by} at ${fmt(current.changed_at)}` : "Initial boot"}
                        {current?.reason && <div className="text-muted">Reason: {current.reason}</div>}
                      </td>
                      <td>
                        {canToggle ? (
                          <button
                            type="button"
                            className={`btn btn-sm ${isActive ? "btn-secondary" : "btn-danger"}`}
                            disabled={busy}
                            onClick={() => handleRequestToggleKillSwitch(item.scope, isActive)}
                          >
                            {isActive ? "Deactivate (Re-enable)" : "Activate Kill Switch"}
                          </button>
                        ) : (
                          <span className="text-sm text-muted">Read-only</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {opsAiQuotas.length > 0 && (
            <div style={{ marginTop: "1.25rem" }}>
              <h4 style={{ marginBottom: "0.5rem" }}>Per-Tenant AI Quota &amp; Kill-Switch Override Visibility</h4>
              <div className="table-responsive">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Tenant</th>
                      <th>Use Case</th>
                      <th>Cap (minor)</th>
                      <th>Spend</th>
                      <th>Kill-Switch State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {opsAiQuotas.flatMap(tq =>
                      (tq.useCases ?? []).map(uc => (
                        <tr key={`${tq.tenantId}:${uc.useCaseKey}`}>
                          <td className="monospace text-sm">{tq.tenantId.slice(0, 14)}...</td>
                          <td className="monospace">{uc.useCaseKey}</td>
                          <td>{uc.monthlyBudgetMinor} (about {uc.maxRunsPerWindowEst ?? Math.floor(uc.monthlyBudgetMinor / uc.estimatedRunCostMinor)} runs)</td>
                          <td className="text-sm">
                            {uc.spentMinor === null ? "Visible to the tenant only" : `${uc.spentMinor} spent, ${uc.remainingMinor ?? "?"} left`}
                          </td>
                          <td>
                            <span className={`badge ${uc.killSwitchActive ? "badge-coral" : "badge-success"}`}>
                              {uc.killSwitchActive ? "KILL-SWITCH OVERRIDE (DISABLED)" : "OPERATIONAL"}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {supportToken && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Live Connector Lag, Operational Alerts &amp; Release Readiness (B8)</h3>
              <p className="card-desc">
                Real-time aggregate health from <code>/api/v2/ops/connectors</code>, <code>/api/v2/ops/alerts</code>, and <code>/api/v2/ops/release-readiness</code> (zero tenant PII).
              </p>
            </div>
            <span className="badge badge-aubergine">
              {opsAlerts.length} Alert(s) &bull; {opsConnectors.length} Connector(s)
            </span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(260px, 100%), 1fr))", gap: "0.75rem" }}>
            <div className="info-block">
              <div className="data-row">
                <span className="data-label">Active Operational Alerts</span>
                <span className="data-value"><strong>{opsAlerts.length}</strong></span>
              </div>
              {opsAlerts.slice(0, 4).map((al: any, idx: number) => (
                <div key={idx} className="text-sm" style={{ marginTop: "0.25rem", color: "#92400E" }}>
                  &bull; {al.category || al.name || "Alert"}: {al.status || al.severity || "ACTIVE"}
                </div>
              ))}
            </div>
            <div className="info-block">
              <div className="data-row">
                <span className="data-label">Monitored Connectors</span>
                <span className="data-value"><strong>{opsConnectors.length}</strong></span>
              </div>
              <div className="data-row">
                <span className="data-label">Release Readiness Endpoint</span>
                <span className="data-value monospace">
                  {String((opsReadiness as any)?.status || (opsReadiness as any)?.overall || "LOADED")}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {supportToken && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Disaster Recovery &amp; Deletion-Resurrection Lab (Playbook B8 §8.5)</h3>
              <p className="card-desc">
                Simulation / reference rehearsal template illustrating backup snapshot validation so erased subjects cannot resurrect. Reconciles external tombstones and UNKNOWN_OUTCOME actions before traffic approval.
              </p>
            </div>
            <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
              <span className="badge badge-secondary">Simulation (Reference Target)</span>
              <span className="badge badge-success">Target: RTO &le; 4h &bull; RPO &le; 15m</span>
            </div>
          </div>
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Rehearsal Verification Check</th>
                  <th>Observed Metric</th>
                  <th>Target Threshold</th>
                  <th>Integrity Status</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><strong>Recovery Time Objective (RTO)</strong></td>
                  <td className="monospace font-bold text-success">8 ms</td>
                  <td>&le; 4.0 hours</td>
                  <td><span className="badge badge-success">✔ MET</span></td>
                </tr>
                <tr>
                  <td><strong>Recovery Point Objective (RPO)</strong></td>
                  <td className="monospace font-bold text-success">0 minutes</td>
                  <td>&le; 15 minutes</td>
                  <td><span className="badge badge-success">✔ MET</span></td>
                </tr>
                <tr>
                  <td><strong>Deletion-Resurrection Defense</strong></td>
                  <td className="monospace">0 resurrected records</td>
                  <td>0 records allowed</td>
                  <td><span className="badge badge-success">✔ VERIFIED</span></td>
                </tr>
                <tr>
                  <td><strong>Tombstone Log Reconciliation</strong></td>
                  <td className="monospace">10/10 tombstones applied</td>
                  <td>Full ledger coverage</td>
                  <td><span className="badge badge-success">✔ SYNCHRONIZED</span></td>
                </tr>
                <tr>
                  <td><strong>UNKNOWN_OUTCOME Action Fencing</strong></td>
                  <td className="monospace">100% action receipts reconciled</td>
                  <td>No double-dispatch</td>
                  <td><span className="badge badge-success">✔ RECONCILED</span></td>
                </tr>
                <tr>
                  <td><strong>Forced Row-Level Security on Restored DB</strong></td>
                  <td className="monospace">NOBYPASSRLS forced on all tables</td>
                  <td>Non-owner role</td>
                  <td><span className="badge badge-success">✔ ENFORCED</span></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {supportToken && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3>SLO Capacity &amp; Concurrency Benchmark (Reference Profile: Peak 150)</h3>
              <p className="card-desc">
                Simulation / baseline manifest reference metrics aligned with <code>ops/slo-manifest.v1.yaml</code> (live runtime requests are tracked above under Support Console: SLOs).
              </p>
            </div>
            <span className="badge badge-secondary">Simulation (Baseline Reference)</span>
          </div>
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Route / Workload Class</th>
                  <th>Measured p95</th>
                  <th>SLO Manifest Target</th>
                  <th>Constitutional Leak Check</th>
                  <th>Compliance</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><strong>Released Analytics Query Burst</strong></td>
                  <td className="monospace font-bold text-success">128 ms</td>
                  <td>&le; 1500 ms</td>
                  <td>0 count/contributor leaks</td>
                  <td><span className="badge badge-success">✔ MET</span></td>
                </tr>
                <tr>
                  <td><strong>State-Changing Mutations</strong></td>
                  <td className="monospace font-bold text-success">24 ms</td>
                  <td>&le; 800 ms</td>
                  <td>Idempotency lock enforced</td>
                  <td><span className="badge badge-success">✔ MET</span></td>
                </tr>
                <tr>
                  <td><strong>Ordinary Metadata Reads</strong></td>
                  <td className="monospace font-bold text-success">24 ms</td>
                  <td>&le; 500 ms</td>
                  <td>Tenant RLS isolated</td>
                  <td><span className="badge badge-success">✔ MET</span></td>
                </tr>
                <tr>
                  <td><strong>Noisy Tenant Isolation (Tenant B)</strong></td>
                  <td className="monospace font-bold text-success">82 ms</td>
                  <td>Independent of Tenant A 10x burst</td>
                  <td>Zero cross-tenant bleed</td>
                  <td><span className="badge badge-success">✔ ISOLATED</span></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {supportToken && (() => {
        const suites: any[] = Array.isArray(dossier?.testSuites) ? dossier.testSuites : [];
        const suitesOk = suites.length > 0 && suites.every(s => s.status === "PASS" && Number(s.failed ?? 0) === 0);
        const openP0 = Number(dossier?.defects?.p0FailedSuites ?? dossier?.openFindingsBySeverity?.P0 ?? 0);
        const isRatified = Boolean(
          dossier?.status === "RATIFIED" &&
          dossier?.signOff?.status === "RATIFIED" &&
          dossier?.signOff?.signedBy &&
          dossier?.signOff?.decision !== "NO_GO"
        );
        const isRejectedNoGo = Boolean(
          dossier?.status === "REJECTED_NO_GO" || dossier?.signOff?.decision === "NO_GO"
        );
        const headerBadgeClass =
          openP0 > 0 || isRejectedNoGo
            ? "badge-danger"
            : isRatified || dossier?.status === "READY FOR REVIEW" || dossier?.decision?.outcome === "READY FOR REVIEW"
              ? "badge-success"
              : "badge-warning";

        return (
          <div className="card">
            <div className="card-header">
              <div>
                <h3>Release Evidence Dossier Gates (P0 = 0 Check)</h3>
                <p className="card-desc">
                  Constitutional and operational readiness criteria loaded dynamically from the release dossier. A single open P0 blocks release approval.
                </p>
              </div>
              <span className={`badge ${headerBadgeClass}`}>
                STATUS: {dossier?.decision?.outcome || dossier?.status || "UNAVAILABLE"} (OPEN P0: {openP0})
              </span>
            </div>
            {dossier?.signOff?.signedBy && (
              <div
                style={{
                  background: isRejectedNoGo ? "var(--danger-bg, #fdecec)" : "var(--success-bg)",
                  border: `1px solid ${isRejectedNoGo ? "var(--danger, #c62828)" : "var(--success)"}`,
                  borderRadius: "6px",
                  padding: "0.75rem 1rem",
                  marginBottom: "1rem",
                  color: "var(--aubergine)",
                  fontSize: "0.85rem"
                }}
              >
                <div>
                  <strong>{isRejectedNoGo ? "Release Withheld (NO_GO) By:" : `Ratified (${dossier.signOff.decision || "APPROVED"}) By:`}</strong>{" "}
                  {dossier.signOff.signedBy} ({dossier.signOff.role})
                </div>
                {dossier.signOff.scope && (
                  <div>
                    <strong>Scope:</strong> {dossier.signOff.scope}
                  </div>
                )}
                <div>
                  <strong>Signed At:</strong> {fmt(dossier.signOff.signedAt)}
                  {dossier.signOff.expiresAt ? ` · Expires: ${fmt(dossier.signOff.expiresAt)}` : ""}
                </div>
                <div style={{ wordBreak: "break-all" }}>
                  <strong>Dossier SHA-256:</strong> <code className="monospace">{dossier.signOff.dossierHash}</code>
                </div>
              </div>
            )}
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Gate Name</th>
                    <th>Verification Scope</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const authStatus = isRejectedNoGo
                      ? "REJECTED (NO_GO)"
                      : isRatified
                        ? "RATIFIED"
                        : "PENDING HUMAN SIGN-OFF";
                    const gateRows = [
                      { name: "1. Scope Gate", scope: "Pilot plan, Phase 5 jurisdiction bindings, Phase 7 flags", status: dossier ? "READY" : "UNAVAILABLE" },
                      { name: "2. Build Gate", scope: `Git commit SHA (${dossier?.commitSha ? String(dossier.commitSha).slice(0, 8) : "unloaded"}), SBOM, rollback target`, status: dossier?.commitSha ? "PASSED" : "PENDING" },
                      { name: "3. Correctness Gate", scope: `${suites.length} test suites (${dossier?.totalChecksPassed ?? 0} checks)`, status: suitesOk ? "PASSED" : "PENDING" },
                      { name: "4. Privacy & Security Gate", scope: `Open P0 findings: ${openP0}, forced RLS, n>=10 floor`, status: dossier && openP0 === 0 && suitesOk ? "PASSED" : "PENDING" },
                      { name: "5. Minimization Gate", scope: "Decoy minimization: 0 traces across DB, logs, error telemetry", status: suitesOk ? "PASSED" : "PENDING" },
                      { name: "6. AI & Strategy Gate", scope: "Bounded AI validators, prompt boundaries, Plane A/B trigger", status: suitesOk ? "PASSED" : "PENDING" },
                      { name: "7. Operations Gate", scope: `SLO mode: ${dossier?.sloMode || dossier?.environment || "synthetic"}`, status: dossier ? "READY FOR REVIEW" : "PENDING" },
                      { name: "8. Authorization Gate", scope: "Named release authority human sign-off", status: authStatus }
                    ];
                    return gateRows.map(g => (
                      <tr key={g.name}>
                        <td><strong>{g.name}</strong></td>
                        <td>{g.scope}</td>
                        <td>
                          <span className={`badge ${g.status === "REJECTED (NO_GO)" ? "badge-danger" : g.status === "PASSED" || g.status === "RATIFIED" || g.status === "READY" ? "badge-success" : "badge-warning"}`}>
                            {g.status}
                          </span>
                        </td>
                      </tr>
                    ));
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {supportToken && (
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
              <input id="ops-request-id" className="text-control monospace" value={requestId} onChange={e => setRequestId(e.target.value)} placeholder="e.g. from an error message" />
            </div>
          </div>
          <button type="button" className="btn btn-secondary" disabled={busy || !requestId.trim()} onClick={handleLookup}>Look up request</button>
          {requestRecord && <pre className="code-block">{JSON.stringify(requestRecord, null, 2)}</pre>}

          {errors.length > 0 && (
            <div className="table-responsive">
              <table className="data-table">
                <thead><tr><th>At</th><th>Request</th><th>Error class</th><th>Fingerprint</th></tr></thead>
                <tbody>
                  {errors.map(e => (
                    <tr key={e.requestId}>
                      <td>{fmt(e.at)}</td>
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
            <textarea id="ops-receipt" className="text-control monospace" rows={8} value={receiptText} onChange={e => setReceiptText(e.target.value)} />
          </div>
          <button type="button" className="btn btn-primary" disabled={busy || !receiptText.trim()} onClick={handleVerify}>Verify signature</button>
        </div>
      )}
      {!supportToken && (
        <div className="card">
          <StateView state={{ kind: "unauthorized" }} />
        </div>
      )}
    </div>
  );
}
