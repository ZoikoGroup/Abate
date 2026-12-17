// frontend/src/components/Tabs/analytics/MetricDetailsPanel.tsx
// Stage 5, Screen 16 — Metric Details (definitions, versions, formulas, floors, lineage, recalculation).
import type { MetricDefinition } from "../../../api/client";
import { Badge, Card, DataTable, type DataTableColumn } from "../../ui";

export interface MetricDetailsPanelProps {
  metricDefs: MetricDefinition[];
  selectedMetricId: string;
  onSelectMetricId: (id: string) => void;
  onRecalculate: () => void | Promise<void>;
  loading: boolean;
}

export function MetricDetailsPanel({
  metricDefs,
  selectedMetricId,
  onSelectMetricId,
  onRecalculate,
  loading
}: MetricDetailsPanelProps) {
  const active = metricDefs.find((d) => d.id === selectedMetricId) || metricDefs[0] || null;

  return (
    <div className="ds-stack">
      <Card
        title="Published Metric Definitions & Versions"
        subtitle="Approved metric definitions are immutable in PostgreSQL (metric_definition_immutable_guard). Changes publish a new version."
        actions={<Badge tone="neutral">{metricDefs.length} Definitions</Badge>}
      >
        <DataTable
          caption="Approved metric definitions catalog"
          rows={metricDefs}
          getRowKey={(d) => `${d.id}-v${d.version}`}
          defaultSortKey="name"
          defaultSortDir="asc"
          onRowActivate={(d) => onSelectMetricId(d.id)}
          state={
            loading && metricDefs.length === 0
              ? { kind: "loading", message: "Loading metric definitions..." }
              : metricDefs.length === 0
                ? { kind: "empty", reason: "No metric definitions published." }
                : { kind: "ok" }
          }
          columns={[
            { key: "name", header: "Metric", sortValue: (d) => d.name, render: (d) => <strong>{d.name}</strong> },
            { key: "id", header: "Metric ID", className: "monospace text-sm", render: (d) => <>{d.id}</> },
            { key: "version", header: "Version", className: "monospace text-sm", sortValue: (d) => d.version, render: (d) => <Badge tone="aubergine">v{d.version}</Badge> },
            { key: "hazard_domain", header: "Domain", render: (d) => <>{d.hazard_domain}</> },
            { key: "contributor_floor", header: "Floor", className: "monospace text-sm", render: (d) => <>n ≥ {d.contributor_floor}</> },
            { key: "min_window_days", header: "Min Window", className: "monospace text-sm", render: (d) => <>{d.min_window_days}d</> }
          ] as DataTableColumn<MetricDefinition>[]}
        />
      </Card>

      {active && (
        <Card
          title={`${active.name} (v${active.version}) — Lineage & Maintenance`}
          subtitle="Formula, privacy floor, and explicit stale-release invalidation."
          actions={
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading}
              onClick={() => void onRecalculate()}
            >
              {loading ? "Processing..." : "Trigger Recalculate (Idempotent)"}
            </button>
          }
        >
          <dl className="ds-detail-dl">
            <div>
              <dt className="ds-detail-dt">Formula Identifier</dt>
              <dd className="ds-detail-dd monospace text-sm">{active.formula_id}</dd>
            </div>
            <div>
              <dt className="ds-detail-dt">Hazard Domain</dt>
              <dd className="ds-detail-dd">{active.hazard_domain}</dd>
            </div>
            <div>
              <dt className="ds-detail-dt">Contributor Floor</dt>
              <dd className="ds-detail-dd">Minimum {active.contributor_floor} distinct eligible contributors</dd>
            </div>
            <div>
              <dt className="ds-detail-dt">Minimum Window (CLASS_B)</dt>
              <dd className="ds-detail-dd">{active.min_window_days} days</dd>
            </div>
          </dl>
          <div className="ds-auth-callout" style={{ marginTop: "1rem" }} role="note">
            <strong>Recalculation Contract:</strong> Running <code>POST /api/v2/metrics/{active.id}/recalculate</code> (with mandatory <code>Idempotency-Key</code>) transitions already-<strong>STALE</strong> releases to <strong>SUPERSEDED</strong> while leaving <strong>RELEASED</strong> artifacts intact until a source correction is recorded.
          </div>
        </Card>
      )}
    </div>
  );
}
