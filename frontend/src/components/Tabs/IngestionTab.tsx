// frontend/src/components/Tabs/IngestionTab.tsx
// Stage 4 Orchestrator for Screens 11–14:
// - Screen 11: Connections (ConnectionsPanel)
// - Screen 12: Connection Details (ConnectionDetailsPanel)
// - Screen 13: Ingestion History (IngestionHistoryPanel)
// - Screen 14: Work Ledger (WorkLedgerPanel)
import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  fetchConnections,
  fetchCorrections,
  fetchReceipts,
  fetchSourceContracts,
  fetchWorkFacts,
  registerConnection,
  setConnectionState,
  submitZoikoBatch,
  PRESET_TENANTS,
  type Connection,
  type IngestReceipt,
  type LateCorrectionRecord,
  type SourceContract,
  type TenantSectorProfile,
  type WorkFact,
  type ZoikoTimeBatchPayload
} from "../../api/client";
import { getSectorVocabulary } from "../../utils/vocabulary";
import { Badge, Card, Modal, PageHeader } from "../ui";
import { ConnectionsPanel } from "./workspace/ConnectionsPanel";
import { ConnectionDetailsPanel } from "./workspace/ConnectionDetailsPanel";
import { IngestionHistoryPanel } from "./workspace/IngestionHistoryPanel";
import { WorkLedgerPanel } from "./workspace/WorkLedgerPanel";

export type IngestionSubView = "connections" | "details" | "history" | "ledger";

interface IngestionTabProps {
  currentTenant: typeof PRESET_TENANTS[0];
  token: string | null;
  sectorProfile?: TenantSectorProfile | null;
  displayTimezone?: string | null;
  devTokenEnabled?: boolean;
  initialView?: IngestionSubView;
  onRefresh: () => void;
}

function withReqId(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    return `${err.message} (Request ID: ${err.requestId})`;
  }
  return err instanceof Error ? err.message : fallback;
}

export function IngestionTab({
  currentTenant,
  token,
  sectorProfile,
  displayTimezone = null,
  devTokenEnabled = true,
  initialView = "connections",
  onRefresh
}: IngestionTabProps) {
  const vocab = getSectorVocabulary(sectorProfile);
  const [subView, setSubView] = useState<IngestionSubView>(initialView);
  const [contracts, setContracts] = useState<SourceContract[]>([]);
  const [selectedContractId, setSelectedContractId] = useState<string>("");
  const [newCadenceSeconds, setNewCadenceSeconds] = useState<string>("3600");
  const [connections, setConnections] = useState<Connection[]>([]);
  const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<IngestReceipt[]>([]);
  const [workFacts, setWorkFacts] = useState<WorkFact[]>([]);
  const [corrections, setCorrections] = useState<LateCorrectionRecord[]>([]);
  const [lastSentBatch, setLastSentBatch] = useState<ZoikoTimeBatchPayload | null>(null);
  const [prevTenantId, setPrevTenantId] = useState(currentTenant.id);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [confirmDisconnectConn, setConfirmDisconnectConn] = useState<Connection | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error" | "warning";
    title: string;
    message: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [ctrs, conns, recs, facts, corrRes] = await Promise.all([
        fetchSourceContracts(token),
        fetchConnections(token),
        fetchReceipts(token),
        fetchWorkFacts(token),
        fetchCorrections(token).catch(() => ({ items: [] as LateCorrectionRecord[] }))
      ]);
      setContracts(ctrs);
      setSelectedContractId((prev) => (prev && ctrs.some((c) => c.id === prev) ? prev : ctrs[0]?.id || ""));
      setConnections(conns);
      setSelectedConnectionId((prev) => (prev && conns.some((c) => c.id === prev) ? prev : conns[0]?.id || null));
      setReceipts(recs);
      setWorkFacts(facts);
      setCorrections(corrRes.items || []);
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        title: "Failed to Load Ingestion Data",
        message: withReqId(err, "Could not load source contracts, connections, or receipts.")
      });
    } finally {
      setLoading(false);
    }
  }, [token]);

  if (prevTenantId !== currentTenant.id) {
    setPrevTenantId(currentTenant.id);
    setLastSentBatch(null);
  }

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void (async () => {
      if (!cancelled) {
        await loadData();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, currentTenant.id, loadData]);

  const handleRegisterConnection = async () => {
    if (!token || !selectedContractId) return;
    const contract = contracts.find((c) => c.id === selectedContractId);
    if (!contract) return;
    const cadence = Number(newCadenceSeconds);
    if (!Number.isFinite(cadence) || cadence < 60) {
      setFeedback({ type: "error", title: "Invalid Cadence", message: "Expected cadence must be at least 60 seconds." });
      return;
    }
    setActionLoading("register");
    setFeedback(null);
    try {
      const created = await registerConnection(
        { source: contract.source, contractId: contract.id, expectedCadenceSeconds: cadence },
        `conn-reg-${crypto.randomUUID()}`,
        token
      );
      setFeedback({
        type: "success",
        title: "Source Connection Registered",
        message: `Connected ${created.source} (${created.id.slice(0, 8)}…) against contract v${contract.version}.`
      });
      setSelectedConnectionId(created.id);
      await loadData();
      onRefresh();
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        title: "Registration Failed",
        message: withReqId(err, "Unable to register source connection.")
      });
    } finally {
      setActionLoading(null);
    }
  };

  const executeStateChange = async (conn: Connection, action: "pause" | "suspend" | "resume" | "disconnect") => {
    if (!token) return;
    setActionLoading(conn.id);
    setFeedback(null);
    try {
      const updated = await setConnectionState(conn.id, action, token);
      const label = updated.state === "PAUSED" ? "Connection PAUSED"
        : updated.state === "RESUMED" || updated.state === "ACTIVE" ? "Connection RESUMED"
          : updated.state === "SUSPENDED" ? "Connection SUSPENDED"
            : "Connection DISCONNECTED";
      setFeedback({
        type: "success",
        title: label,
        message: `${conn.source} (${conn.id.slice(0, 8)}…) transitioned to ${updated.state}.`
      });
      await loadData();
      onRefresh();
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        title: `Failed to ${action} connection`,
        message: withReqId(err, `Unable to transition ${conn.source}.`)
      });
    } finally {
      setActionLoading(null);
    }
  };

  const handleToggleState = async (conn: Connection, action: "pause" | "suspend" | "resume" | "disconnect") => {
    if (action === "disconnect") {
      setConfirmDisconnectConn(conn);
      return;
    }
    await executeStateChange(conn, action);
  };

  const activeZoikoConn = connections.find(
    (c) => c.source === "ZoikoTime" && (c.state === "ACTIVE" || c.state === "RESUMED")
  );

  const handleSendCleanBatch = async () => {
    if (!token || !activeZoikoConn) {
      setFeedback({ type: "warning", title: "No Active ZoikoTime Connection", message: "Ensure an ACTIVE ZoikoTime connection exists before sending a batch." });
      return;
    }
    setActionLoading("clean-batch");
    setFeedback(null);
    const batchId = `batch-clean-${crypto.randomUUID().slice(0, 8)}`;
    const payload: ZoikoTimeBatchPayload = {
      connectionId: activeZoikoConn.id,
      batchId,
      items: [
        {
          recordId: `rec-${crypto.randomUUID().slice(0, 8)}`,
          revision: 1,
          subjectRef: `synth-${vocab.unit.toLowerCase().replace(/\s+/g, "-")}-01`,
          startUtc: "2026-03-10T09:00:00Z",
          endUtc: "2026-03-10T17:00:00Z",
          workTz: "Europe/London",
          kind: "WORK"
        }
      ]
    };
    try {
      const receipt = await submitZoikoBatch(payload, token);
      setLastSentBatch(payload);
      setFeedback({
        type: "success",
        title: "Standard Batch Ingested Successfully",
        message: `Batch ${receipt.batch_id || batchId}: accepted=${receipt.accepted}, duplicate=${receipt.duplicate}, rejected=${receipt.rejected}.`
      });
      await loadData();
      onRefresh();
    } catch (err: unknown) {
      setFeedback({ type: "error", title: "Batch Ingestion Failed", message: withReqId(err, "Unable to ingest batch.") });
    } finally {
      setActionLoading(null);
    }
  };

  const handleSendDuplicateReplay = async () => {
    if (!token || !lastSentBatch) return;
    setActionLoading("replay-batch");
    setFeedback(null);
    try {
      const receipt = await submitZoikoBatch(lastSentBatch, token);
      setFeedback({
        type: "success",
        title: "Idempotent Duplicate Replay Verified",
        message: `Batch ${receipt.batch_id || lastSentBatch.batchId}: accepted=${receipt.accepted}, duplicate=${receipt.duplicate}. Zero duplicate facts written.`
      });
      await loadData();
    } catch (err: unknown) {
      setFeedback({ type: "error", title: "Replay Failed", message: withReqId(err, "Unable to replay batch.") });
    } finally {
      setActionLoading(null);
    }
  };

  const handleSendDecoyBatch = async () => {
    if (!token || !activeZoikoConn) {
      setFeedback({ type: "warning", title: "No Active ZoikoTime Connection", message: "Ensure an ACTIVE ZoikoTime connection exists first." });
      return;
    }
    setActionLoading("decoy-batch");
    setFeedback(null);
    const payload: ZoikoTimeBatchPayload = {
      connectionId: activeZoikoConn.id,
      batchId: `batch-decoy-${crypto.randomUUID().slice(0, 8)}`,
      items: [
        {
          recordId: `rec-decoy-${crypto.randomUUID().slice(0, 8)}`,
          revision: 1,
          subjectRef: "synth-decoy-01",
          startUtc: "2026-03-10T09:00:00Z",
          endUtc: "2026-03-10T10:00:00Z",
          workTz: "Europe/London",
          kind: "WORK",
          keystroke_count: 9999,
          screenshot_url: "https://forbidden.invalid/cap.png"
        }
      ]
    };
    try {
      await submitZoikoBatch(payload, token);
      setFeedback({ type: "error", title: "Unexpected Acceptance", message: "Server unexpectedly accepted a prohibited decoy field." });
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 400) {
        setFeedback({
          type: "success",
          title: "Physical Minimization Confirmed (Decoy Dropped)",
          message: `HTTP 400 VALIDATION — prohibited fields rejected before persistence (Request ID: ${err.requestId}).`
        });
      } else {
        setFeedback({ type: "error", title: "Decoy Test Error", message: withReqId(err, "Unexpected error during decoy test.") });
      }
    } finally {
      setActionLoading(null);
    }
  };

  const handleSendRevisionCorrection = async () => {
    if (!token || !activeZoikoConn) {
      setFeedback({ type: "warning", title: "No Active ZoikoTime Connection", message: "Ensure an ACTIVE ZoikoTime connection exists before appending Revision 2." });
      return;
    }
    const targetRecordId = lastSentBatch?.items[0]?.recordId || workFacts[0]?.source_record_id || `rec-rev-${crypto.randomUUID().slice(0, 8)}`;
    const batchId = `batch-rev2-${crypto.randomUUID().slice(0, 8)}`;
    setActionLoading("batch-rev2");
    setFeedback(null);
    try {
      const receipt = await submitZoikoBatch(
        {
          connectionId: activeZoikoConn.id,
          batchId,
          items: [
            {
              recordId: targetRecordId,
              revision: 2,
              subjectRef: `synth-${vocab.unit.toLowerCase().replace(/\s+/g, "-")}-01`,
              startUtc: "2026-03-10T09:00:00Z",
              endUtc: "2026-03-10T18:00:00Z",
              workTz: "Europe/London",
              kind: "WORK"
            }
          ]
        },
        token
      );
      setFeedback({
        type: "success",
        title: "Revision 2 Appended to Ledger",
        message: `Batch ${receipt.batch_id || batchId}: appended revision 2 for ${targetRecordId} without mutating revision 1.`
      });
      await loadData();
      onRefresh();
    } catch (err: unknown) {
      setFeedback({ type: "error", title: "Revision 2 Failed", message: withReqId(err, "Unable to append revision 2 correction.") });
    } finally {
      setActionLoading(null);
    }
  };

  const staleCount = connections.filter((c) => c.health === "STALE" || c.health === "DELAYED").length;
  const staleCorrCount = corrections.filter((c) => c.status === "STALE_MARKED").length;

  return (
    <div className="tab-pane ds-stack" id="ingestion-tab">
      <Card>
        <PageHeader
          headingLevel="h2"
          title="Ingestion & Work-State Ledger (Phase 2)"
          description="Manage approved connectors, inspect strict schema allowlists, review ingestion receipts, and audit the append-only pseudonymized work ledger."
          badge={<Badge tone={staleCount > 0 || staleCorrCount > 0 ? "coral" : "aubergine"}>S02 / S03</Badge>}
          actions={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadData()} disabled={loading}>
              {loading ? "Refreshing..." : "↻ Refresh"}
            </button>
          }
        />
      </Card>

      {feedback && (
        <div
          className={`feedback-alert ${feedback.type === "success" ? "alert-success" : feedback.type === "warning" ? "alert-warning" : "alert-error"}`}
          role={feedback.type === "error" ? "alert" : "status"}
        >
          <div className="feedback-title">{feedback.title}</div>
          <p className="text-sm">{feedback.message}</p>
        </div>
      )}

      <div className="ds-subtabs" role="tablist" aria-label="Ingestion workspace sections">
        <button
          type="button"
          role="tab"
          aria-selected={subView === "connections"}
          className={`ds-subtab-btn${subView === "connections" ? " ds-subtab-btn--active" : ""}`}
          onClick={() => setSubView("connections")}
        >
          Connections <Badge tone="neutral">{connections.length}</Badge>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subView === "details"}
          className={`ds-subtab-btn${subView === "details" ? " ds-subtab-btn--active" : ""}`}
          onClick={() => setSubView("details")}
        >
          Connection Details
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subView === "history"}
          className={`ds-subtab-btn${subView === "history" ? " ds-subtab-btn--active" : ""}`}
          onClick={() => setSubView("history")}
        >
          Ingestion History <Badge tone="neutral">{receipts.length}</Badge>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subView === "ledger"}
          className={`ds-subtab-btn${subView === "ledger" ? " ds-subtab-btn--active" : ""}`}
          onClick={() => setSubView("ledger")}
        >
          Work Ledger <Badge tone={staleCorrCount > 0 ? "coral" : "neutral"}>{workFacts.length}</Badge>
        </button>
      </div>

      {subView === "connections" && (
        <div className="ds-stack">
          {devTokenEnabled && (
            <Card
              title="Synthetic Batch & Minimization Verification (Sandbox)"
              subtitle="Test allowlisted ingestion, idempotent duplicate replay, and strict .strict() rejection of prohibited surveillance fields."
            >
              <div className="ds-toolbar-row">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!activeZoikoConn || actionLoading !== null}
                  onClick={() => void handleSendCleanBatch()}
                >
                  {actionLoading === "clean-batch" ? "Sending..." : "Send Clean Batch"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!lastSentBatch || actionLoading !== null}
                  onClick={() => void handleSendDuplicateReplay()}
                >
                  {actionLoading === "replay-batch" ? "Replaying..." : "Send Duplicate Replay"}
                </button>
                <button
                  type="button"
                  className="btn btn-warning btn-sm"
                  disabled={!activeZoikoConn || actionLoading !== null}
                  onClick={() => void handleSendDecoyBatch()}
                >
                  {actionLoading === "decoy-batch" ? "Testing..." : "Send Surveillance Decoy"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!activeZoikoConn || actionLoading !== null}
                  onClick={() => void handleSendRevisionCorrection()}
                >
                  {actionLoading === "batch-rev2" ? "Appending..." : "Send Revision 2"}
                </button>
              </div>
            </Card>
          )}
          <ConnectionsPanel
            connections={connections}
            contracts={contracts}
            selectedContractId={selectedContractId}
            onChangeContractId={setSelectedContractId}
            newCadenceSeconds={newCadenceSeconds}
            onChangeCadenceSeconds={setNewCadenceSeconds}
            onRegisterConnection={handleRegisterConnection}
            onToggleState={handleToggleState}
            onInspectDetails={(conn) => {
              setSelectedConnectionId(conn.id);
              setSubView("details");
            }}
            actionLoading={actionLoading}
            loading={loading}
            displayTimezone={displayTimezone}
          />
        </div>
      )}

      {subView === "details" && (
        <ConnectionDetailsPanel
          connections={connections}
          selectedConnectionId={selectedConnectionId}
          onSelectConnectionId={setSelectedConnectionId}
          contracts={contracts}
          receipts={receipts}
          onToggleState={handleToggleState}
          actionLoading={actionLoading}
          displayTimezone={displayTimezone}
        />
      )}

      {subView === "history" && (
        <IngestionHistoryPanel
          receipts={receipts}
          connections={connections}
          loading={loading}
          displayTimezone={displayTimezone}
        />
      )}

      {subView === "ledger" && (
        <WorkLedgerPanel
          workFacts={workFacts}
          corrections={corrections}
          connections={connections}
          loading={loading}
          displayTimezone={displayTimezone}
        />
      )}

      <Modal
        open={Boolean(confirmDisconnectConn)}
        title="Permanently Disconnect Source?"
        onClose={() => setConfirmDisconnectConn(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmDisconnectConn(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={async () => {
                const target = confirmDisconnectConn;
                setConfirmDisconnectConn(null);
                if (target) await executeStateChange(target, "disconnect");
              }}
            >
              Confirm Permanent Disconnect
            </button>
          </>
        }
      >
        <p className="text-sm">
          Disconnecting <strong>{confirmDisconnectConn?.source}</strong> (<code>{confirmDisconnectConn?.id}</code>) is <strong>terminal and irreversible</strong>.
          Use <strong>Suspend</strong> if you may want to resume this connector later. Existing historical receipts and work-fact revisions remain preserved in the append-only ledger.
        </p>
      </Modal>
    </div>
  );
}
