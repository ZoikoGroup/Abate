// frontend/src/components/Tabs/workspace/IngestionHistoryPanel.tsx
// Stage 4, Screen 13 — Ingestion History (receipts, outcomes, retries/duplicates, outage vs no-new-data distinction).
import { useMemo, useState } from "react";
import type { Connection, IngestReceipt } from "../../../api/client";
import { Badge, Card, DataTable, SearchInput, type DataTableColumn } from "../../ui";
import { formatTenantDateTime } from "../../../utils/datetime";
import { classifyReceiptOutcome, type ReceiptOutcome } from "./workspaceHelpers";

function outcomeBadge(outcome: ReceiptOutcome) {
  switch (outcome) {
    case "ACCEPTED":
      return <Badge tone="success">ACCEPTED</Badge>;
    case "DUPLICATE_REPLAY":
      return <Badge tone="info">IDEMPOTENT REPLAY</Badge>;
    case "PARTIAL_REJECTED":
      return <Badge tone="warning">PARTIAL / REJECTED</Badge>;
    case "CONFLICTED":
      return <Badge tone="danger">CONFLICTED</Badge>;
    case "NO_NEW_DATA":
      return <Badge tone="neutral">NO NEW DATA</Badge>;
  }
}

export interface IngestionHistoryPanelProps {
  receipts: IngestReceipt[];
  connections: Connection[];
  loading: boolean;
  displayTimezone?: string | null;
}

export function IngestionHistoryPanel({
  receipts,
  connections,
  loading,
  displayTimezone = null
}: IngestionHistoryPanelProps) {
  const [connFilter, setConnFilter] = useState("");
  const [outcomeFilter, setOutcomeFilter] = useState("");
  const [search, setSearch] = useState("");

  const connById = useMemo(() => new Map(connections.map((c) => [c.id, c])), [connections]);
  const staleConnections = connections.filter((c) => c.health === "STALE" || c.health === "DELAYED");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return receipts.filter((r) => {
      if (connFilter && r.connection_id !== connFilter) return false;
      if (outcomeFilter && classifyReceiptOutcome(r) !== outcomeFilter) return false;
      if (q && !`${r.id} ${r.batch_id} ${r.connection_id}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [receipts, connFilter, outcomeFilter, search]);

  return (
    <div className="ds-stack">
      <div className="ds-auth-callout" role="note">
        <strong>Outage vs. No New Data:</strong> A receipt marked <Badge tone="neutral">NO NEW DATA</Badge> means a source responded cleanly with zero new records.
        A <strong>STALE</strong> or <strong>DELAYED</strong> connection means an expected sync did not arrive — never interpret missing receipts as reduced workload.
      </div>

      {staleConnections.length > 0 && (
        <div className="ds-auth-callout ds-auth-callout--warning" role="status">
          <strong>Source Outage / Delay Active:</strong>{" "}
          {staleConnections.map((c) => `${c.source} (${c.health})`).join(", ")}.
        </div>
      )}

      <Card
        title="Ingestion Receipts & History"
        subtitle="Counts only — rejected payloads are never persisted or echoed."
        actions={<Badge tone="neutral">{filtered.length} / {receipts.length} Receipts</Badge>}
      >
        <DataTable
          caption="Ingestion receipts history"
          rows={filtered}
          getRowKey={(r) => r.id}
          defaultSortKey="received_at"
          defaultSortDir="desc"
          state={
            loading && receipts.length === 0
              ? { kind: "loading", message: "Loading ingestion receipts..." }
              : receipts.length === 0
                ? { kind: "empty", reason: "No ingestion receipts recorded yet." }
                : filtered.length === 0
                  ? { kind: "empty", reason: "No receipts match the active filters." }
                  : { kind: "ok" }
          }
          toolbar={
            <div className="ds-toolbar-row">
              <SearchInput value={search} onChange={setSearch} placeholder="Search batch or receipt ID..." ariaLabel="Search receipts" />
              <select
                className="form-input"
                aria-label="Filter receipts by connection"
                value={connFilter}
                onChange={(e) => setConnFilter(e.target.value)}
              >
                <option value="">All connections</option>
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>{c.source} ({c.id.slice(0, 8)}…)</option>
                ))}
              </select>
              <select
                className="form-input"
                aria-label="Filter receipts by outcome"
                value={outcomeFilter}
                onChange={(e) => setOutcomeFilter(e.target.value)}
              >
                <option value="">All outcomes</option>
                <option value="ACCEPTED">Accepted</option>
                <option value="DUPLICATE_REPLAY">Idempotent Replay</option>
                <option value="PARTIAL_REJECTED">Partial / Rejected</option>
                <option value="CONFLICTED">Conflicted</option>
                <option value="NO_NEW_DATA">No New Data</option>
              </select>
            </div>
          }
          columns={[
            {
              key: "received_at",
              header: "Received",
              className: "monospace text-sm",
              sortValue: (r) => Date.parse(r.received_at) || 0,
              render: (r) => <>{formatTenantDateTime(r.received_at, displayTimezone)}</>
            },
            {
              key: "source",
              header: "Source",
              render: (r) => <strong>{connById.get(r.connection_id)?.source || r.connection_id.slice(0, 8)}</strong>
            },
            {
              key: "batch_id",
              header: "Batch ID",
              className: "monospace text-sm",
              sortValue: (r) => r.batch_id,
              render: (r) => <>{r.batch_id}</>
            },
            {
              key: "outcome",
              header: "Outcome",
              render: (r) => outcomeBadge(classifyReceiptOutcome(r))
            },
            {
              key: "accepted",
              header: "Accepted",
              className: "monospace text-sm",
              sortValue: (r) => r.accepted,
              render: (r) => <>{r.accepted}</>
            },
            {
              key: "duplicate",
              header: "Duplicate",
              className: "monospace text-sm",
              sortValue: (r) => r.duplicate,
              render: (r) => <>{r.duplicate}</>
            },
            {
              key: "rejected",
              header: "Rejected",
              className: "monospace text-sm",
              sortValue: (r) => r.rejected,
              render: (r) => <>{r.rejected}</>
            },
            {
              key: "conflicted",
              header: "Conflicted",
              className: "monospace text-sm",
              sortValue: (r) => r.conflicted,
              render: (r) => <>{r.conflicted}</>
            }
          ] as DataTableColumn<IngestReceipt>[]}
        />
      </Card>
    </div>
  );
}
