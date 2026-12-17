// frontend/src/components/Tabs/workspace/WorkLedgerPanel.tsx
// Stage 4, Screen 14 — Work Ledger (minimized, pseudonymized work-fact revisions, provenance, and correction history).
// Never exposes raw prohibited data, individual performance scores, or worker rankings.
import { useMemo, useState } from "react";
import type { Connection, LateCorrectionRecord, WorkFact } from "../../../api/client";
import { Badge, Card, DataTable, SearchInput, StateView, type DataTableColumn } from "../../ui";
import { formatTenantDateTime } from "../../../utils/datetime";

export interface WorkLedgerPanelProps {
  workFacts: WorkFact[];
  corrections: LateCorrectionRecord[];
  connections: Connection[];
  loading: boolean;
  displayTimezone?: string | null;
}

export function WorkLedgerPanel({
  workFacts,
  corrections,
  connections,
  loading,
  displayTimezone = null
}: WorkLedgerPanelProps) {
  const [kindFilter, setKindFilter] = useState("");
  const [connFilter, setConnFilter] = useState("");
  const [search, setSearch] = useState("");

  const connById = useMemo(() => new Map(connections.map((c) => [c.id, c])), [connections]);
  const staleRecordIds = useMemo(
    () => new Set(corrections.filter((c) => c.status === "STALE_MARKED").map((c) => c.sourceRecordId)),
    [corrections]
  );
  const kinds = useMemo(() => Array.from(new Set(workFacts.map((f) => f.kind))).sort(), [workFacts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workFacts.filter((f) => {
      if (kindFilter && f.kind !== kindFilter) return false;
      if (connFilter && f.connection_id !== connFilter) return false;
      if (q && !`${f.source_record_id} ${f.receipt_id} ${f.subject_pseudonym} ${f.kind}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [workFacts, kindFilter, connFilter, search]);

  return (
    <div className="ds-stack">
      <div className="ds-auth-callout" role="note">
        <strong>Append-Only &amp; Pseudonymized Ledger:</strong> All subjects are represented strictly by tenant-scoped HMAC pseudonyms.
        Revisions never overwrite prior records. Zero raw prohibited content, individual performance scores, or worker rankings are stored or shown.
      </div>

      <Card
        title="Work-Fact Revisions & Provenance"
        subtitle="Each row links to its originating source, ingestion receipt, revision number, effective interval, and recorded timestamp."
        actions={<Badge tone="neutral">{filtered.length} / {workFacts.length} Revisions</Badge>}
      >
        <DataTable
          caption="Append-only work-fact revisions ledger"
          rows={filtered}
          getRowKey={(f) => f.id}
          defaultSortKey="recorded_at"
          defaultSortDir="desc"
          state={
            loading && workFacts.length === 0
              ? { kind: "loading", message: "Loading work-fact ledger..." }
              : workFacts.length === 0
                ? { kind: "empty", reason: "No work-fact revisions ingested yet for this tenant." }
                : filtered.length === 0
                  ? { kind: "empty", reason: "No work-fact revisions match the active filters." }
                  : { kind: "ok" }
          }
          toolbar={
            <div className="ds-toolbar-row">
              <SearchInput value={search} onChange={setSearch} placeholder="Search record, receipt, pseudonym..." ariaLabel="Search work ledger" />
              <select
                className="form-input"
                aria-label="Filter ledger by kind"
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value)}
              >
                <option value="">All kinds</option>
                {kinds.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
              <select
                className="form-input"
                aria-label="Filter ledger by connection"
                value={connFilter}
                onChange={(e) => setConnFilter(e.target.value)}
              >
                <option value="">All sources</option>
                {connections.map((c) => <option key={c.id} value={c.id}>{c.source} ({c.id.slice(0, 8)}…)</option>)}
              </select>
            </div>
          }
          columns={[
            {
              key: "source_record_id",
              header: "Source Record",
              className: "monospace text-sm",
              sortValue: (f) => f.source_record_id,
              render: (f) => (
                <>
                  <strong>{f.source_record_id}</strong>
                  <div style={{ fontSize: "0.75rem", color: "var(--ds-ink-600)" }}>
                    {connById.get(f.connection_id)?.source || f.connection_id.slice(0, 8)}
                  </div>
                </>
              )
            },
            {
              key: "revision",
              header: "Rev",
              className: "monospace text-sm",
              sortValue: (f) => f.revision,
              render: (f) => (
                <div className="ds-toolbar-row">
                  <Badge tone={f.revision > 1 ? "info" : "neutral"}>r{f.revision}</Badge>
                  {staleRecordIds.has(f.source_record_id) && <Badge tone="coral">STALE DOWNSTREAM</Badge>}
                </div>
              )
            },
            {
              key: "kind",
              header: "Kind",
              render: (f) => <Badge tone="aubergine">{f.kind}</Badge>
            },
            {
              key: "subject_pseudonym",
              header: "Pseudonym",
              className: "monospace text-sm",
              render: (f) => <>{f.subject_pseudonym.slice(0, 12)}…</>
            },
            {
              key: "effective",
              header: "Effective Interval",
              className: "monospace text-sm",
              render: (f) => (
                <span>
                  {formatTenantDateTime(f.start_at, displayTimezone)} → {formatTenantDateTime(f.end_at, displayTimezone)}
                  <div style={{ fontSize: "0.72rem", color: "var(--ds-ink-600)" }}>{f.work_tz}</div>
                </span>
              )
            },
            {
              key: "receipt_id",
              header: "Receipt",
              className: "monospace text-sm",
              render: (f) => <>{f.receipt_id.slice(0, 10)}…</>
            },
            {
              key: "recorded_at",
              header: "Recorded",
              className: "monospace text-sm",
              sortValue: (f) => Date.parse(f.recorded_at) || 0,
              render: (f) => <>{formatTenantDateTime(f.recorded_at, displayTimezone)}</>
            }
          ] as DataTableColumn<WorkFact>[]}
        />
      </Card>

      <Card
        title="Append-Only Correction History"
        subtitle="Late source corrections never overwrite historical rows; overlapping released artifacts are marked STALE immediately."
        actions={<Badge tone={corrections.some((c) => c.status === "STALE_MARKED") ? "coral" : "neutral"}>{corrections.length} Corrections</Badge>}
      >
        {corrections.length === 0 ? (
          <StateView state={{ kind: "empty", reason: "No late source corrections recorded for this tenant." }} />
        ) : (
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Recorded</th>
                  <th scope="col">Source Record</th>
                  <th scope="col">Rev</th>
                  <th scope="col">Affected Window</th>
                  <th scope="col">Impacted Releases</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {corrections.map((c) => (
                  <tr key={c.id}>
                    <td className="monospace text-sm">{formatTenantDateTime(c.recordedAt, displayTimezone)}</td>
                    <td className="monospace text-sm"><strong>{c.sourceRecordId}</strong></td>
                    <td className="monospace text-sm">r{c.revision}</td>
                    <td className="monospace text-sm">
                      {c.affectedStart.slice(0, 10)} → {c.affectedEnd.slice(0, 10)}
                    </td>
                    <td className="monospace text-sm">{c.impactedReleases.length} release(s), {c.impactedPackages.length} pkg(s)</td>
                    <td>
                      <Badge tone={c.status === "STALE_MARKED" ? "coral" : "success"}>{c.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
