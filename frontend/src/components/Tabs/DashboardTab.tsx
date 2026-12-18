// frontend/src/components/Tabs/DashboardTab.tsx
// Stage 4, Screen 9 — Overview (mapped to /api/v2/me allowedNav "DASHBOARD").
// Loads tenant-scoped summary data strictly from authorized APIs:
// - Never queries protected measurement tables or bypasses the Privacy Release path.
// - Never presents missing, delayed, or stale sources as zero activity or improvement.
// - Never displays hardcoded KPI values or fabricated activity.

import { useEffect, useState } from "react";
import {
  fetchConnections,
  fetchCorrections,
  type AuditEvent,
  type Connection,
  type LateCorrectionRecord,
  type SystemHealth,
  type SystemInfo,
  type TenantInfo,
  type TenantSectorProfile
} from "../../api/client";
import { Badge, Card, PageHeader, StateView, type ViewState } from "../ui";
import { getSectorUi, isSectorPackActive } from "../../utils/vocabulary";
import { formatTenantDateTime } from "../../utils/datetime";
import { deriveFreshnessQuality, type OverallQualityState } from "./workspace/workspaceHelpers";

export interface DashboardTabProps {
  health: SystemHealth | null;
  info: SystemInfo | null;
  tenantInfo: TenantInfo | null;
  sectorProfile: TenantSectorProfile | null;
  allowedNav: string[] | null;
  organizationCount: number;
  auditCount: number;
  loading: boolean;
  errorMsg: string | null;
  devTokenEnabled: boolean;
  onNavigate: (tab: string) => void;
  token?: string | null;
  auditEvents?: AuditEvent[];
  displayTimezone?: string | null;
}

interface TileConfig {
  navKey: string;
  tab: string;
  title: string;
  description: string;
  badge: string;
  devOnly?: boolean;
}

const WORKSPACE_TILES: TileConfig[] = [
  {
    navKey: "ORGANIZATIONS",
    tab: "organizations",
    title: "Organizations & Sector Settings",
    description: "Manage tenant units, idempotent commands, and active sector pack selection.",
    badge: "S01 Tenancy"
  },
  {
    navKey: "INGESTION",
    tab: "ingestion",
    title: "Connections & Work-State Ledger",
    description: "Manage allowlisted connectors, Suspend/Resume/Disconnect lifecycle, and minimization receipts.",
    badge: "S02 / S03"
  },
  {
    navKey: "COHORT_ANALYTICS",
    tab: "analytics",
    title: "Cohort Analytics & Privacy Release",
    description: "Compile k>=10 privacy-gated cohort releases and export CSVs through the single read path.",
    badge: "S04 / S06"
  },
  {
    navKey: "HAZARD_CONTROL",
    tab: "hazards",
    title: "Hazards & Control Verification",
    description: "Track hazards, reviewed causes, version-bound approvals, implementation evidence, and closure.",
    badge: "Plane A · S05/S07"
  },
  {
    navKey: "RETENTION",
    tab: "retention",
    title: "Retention, Holds & Rights",
    description: "Inspect jurisdiction packs, configure retention classes, legal holds, and subject erasure.",
    badge: "S10–S12"
  },
  {
    navKey: "BOUNDED_AI",
    tab: "ai",
    title: "Bounded AI & Action Proposals",
    description: "Generate citation-verified drafts with per-tenant quota guards; manual cycle always works offline.",
    badge: "S08 / S09"
  },
  {
    navKey: "OUTCOMES",
    tab: "outcomes",
    title: "Work-Design Outcomes & AI Change",
    description: "Evaluate Plane B work-design outcomes and 8-stage AI change assessments without touching Plane A.",
    badge: "Plane B"
  },
  {
    navKey: "OPS",
    tab: "operations",
    title: "Operations & Support Console",
    description: "Content-free diagnostic receipts, SLO telemetry, worker queue lag, and five independent kill switches.",
    badge: "B8 Ops"
  },
  {
    navKey: "VERIFIER",
    tab: "verifier",
    title: "Evidence & Merkle Verifier",
    description: "Issue and independently verify SHA-256 manifests and Merkle proofs in the browser.",
    badge: "Evidence"
  }
];

function qualityTone(state: OverallQualityState): "success" | "warning" | "coral" | "neutral" {
  switch (state) {
    case "VALID":
      return "success";
    case "PARTIAL":
      return "warning";
    case "STALE":
      return "coral";
    default:
      return "neutral";
  }
}

export function DashboardTab({
  health,
  info,
  tenantInfo,
  sectorProfile,
  allowedNav,
  organizationCount,
  auditCount,
  loading,
  errorMsg,
  devTokenEnabled,
  onNavigate,
  token = null,
  auditEvents = [],
  displayTimezone = null
}: DashboardTabProps) {
  const isAllowed = (key: string) => Boolean(allowedNav && allowedNav.includes(key));
  const canInspectIngestion = isAllowed("INGESTION");

  const [connections, setConnections] = useState<Connection[]>([]);
  const [corrections, setCorrections] = useState<LateCorrectionRecord[]>([]);
  const [freshnessLoading, setFreshnessLoading] = useState(false);
  const [freshnessError, setFreshnessError] = useState<string | null>(null);

  useEffect(() => {
    if (!token || !canInspectIngestion) return;
    let cancelled = false;
    void (async () => {
      setFreshnessLoading(true);
      setFreshnessError(null);
      try {
        const [conns, corrRes] = await Promise.all([
          fetchConnections(token),
          fetchCorrections(token).catch(() => ({ items: [] as LateCorrectionRecord[] }))
        ]);
        if (cancelled) return;
        setConnections(conns);
        setCorrections(corrRes.items || []);
      } catch (err: unknown) {
        if (cancelled) return;
        setFreshnessError(err instanceof Error ? err.message : "Unable to load source freshness.");
      } finally {
        if (!cancelled) setFreshnessLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, tenantInfo?.id, canInspectIngestion]);

  const viewState: ViewState = loading && !health
    ? { kind: "loading" }
    : errorMsg && !health
      ? { kind: "failed", requestId: "health-check", message: errorMsg }
      : { kind: "ok" };

  const visibleTiles = WORKSPACE_TILES.filter(
    (t) => isAllowed(t.navKey) && (!t.devOnly || devTokenEnabled)
  );
  const sectorUi = getSectorUi(sectorProfile);
  const staleCorrections = corrections.filter((c) => c.status === "STALE_MARKED").length;
  const quality = deriveFreshnessQuality(connections, staleCorrections, canInspectIngestion && Boolean(token));
  const recentAudit = auditEvents.slice(0, 5);

  return (
    <div className="tab-pane ds-stack" id="dashboard-tab">
      <StateView state={viewState}>
        <Card>
          <PageHeader
            headingLevel="h2"
            title="Platform Dashboard"
            description={info?.description || "Organizational work-design and psychosocial-risk infrastructure."}
            badge={
              <Badge tone={health?.status === "ok" ? "success" : "coral"}>
                {health?.status === "ok" ? `SYSTEM HEALTHY · v${health.version}` : "SYSTEM DEGRADED"}
              </Badge>
            }
          />

          <div className="ds-kpi-grid" style={{ marginTop: "1rem" }}>
            <div className="ds-kpi-card">
              <span className="ds-kpi-label">Active Tenant</span>
              <span className="ds-kpi-value">{tenantInfo?.name || "Loading..."}</span>
              <span className="ds-kpi-meta monospace">{tenantInfo?.region || "—"}</span>
            </div>
            <div className="ds-kpi-card">
              <span className="ds-kpi-label">Database &amp; Object Store</span>
              <span className="ds-kpi-value">
                {health?.database?.mode === "postgres" ? "PostgreSQL (Forced RLS)" : "Sandbox Parity Store"}
              </span>
              <span className="ds-kpi-meta monospace">
                Object store: {health?.objectStore?.mode?.toUpperCase() || "—"}
              </span>
            </div>
            <div className="ds-kpi-card">
              <span className="ds-kpi-label">Active Sector Pack</span>
              <span className="ds-kpi-value">
                {isSectorPackActive(sectorProfile) ? sectorUi.navLabel : "Sector-Neutral Core (Generic)"}
              </span>
              <span className="ds-kpi-meta monospace">{sectorProfile?.packKey || "generic-core"}</span>
            </div>
            <div className={`ds-kpi-card${quality.state === "STALE" ? " ds-kpi-card--coral" : quality.state === "PARTIAL" ? " ds-kpi-card--warn" : ""}`}>
              <span className="ds-kpi-label">Source Quality &amp; Freshness</span>
              <div style={{ marginTop: "0.15rem" }}>
                <Badge tone={qualityTone(quality.state)}>{quality.state}</Badge>
              </div>
              <span className="ds-kpi-meta">
                {freshnessLoading ? "Checking connectors..." : freshnessError ? freshnessError : quality.summary}
              </span>
            </div>
          </div>

          <div className="ds-kpi-grid" style={{ marginTop: "0.85rem" }}>
            <div className="ds-kpi-card">
              <span className="ds-kpi-label">Organizations</span>
              <span className="ds-kpi-value">{organizationCount}</span>
              <span className="ds-kpi-meta">Tenant-scoped units</span>
            </div>
            <div className="ds-kpi-card">
              <span className="ds-kpi-label">Audit Events</span>
              <span className="ds-kpi-value">{auditCount}</span>
              <span className="ds-kpi-meta">Append-only ledger entries</span>
            </div>
            <div className="ds-kpi-card">
              <span className="ds-kpi-label">Released Cohort Metrics</span>
              <span className="ds-kpi-meta" style={{ marginTop: "0.2rem" }}>
                Metrics are compiled exclusively through the privacy-gated release path (<code>POST /api/v2/releases/query</code>) and never read from protected tables on this overview.
              </span>
              {isAllowed("COHORT_ANALYTICS") && (
                <div style={{ marginTop: "0.45rem" }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate("analytics")}>
                    Open Cohort Analytics
                  </button>
                </div>
              )}
            </div>
          </div>
        </Card>

        {quality.state === "STALE" && (
          <div className="ds-auth-callout ds-auth-callout--warning" role="status">
            <strong>STALE DATA NOTICE:</strong> {quality.summary} Missing or delayed feeds are never treated as zero activity or improvement.
          </div>
        )}

        <Card
          title="Authorized Workspaces"
          subtitle="Navigation tiles are derived strictly from the server-computed principal profile (GET /api/v2/me)."
          actions={<Badge tone="aubergine">{visibleTiles.length} WORKSPACES</Badge>}
        >
          {visibleTiles.length === 0 ? (
            <StateView
              state={{
                kind: allowedNav === null ? "loading" : "empty",
                reason: "No workspace modules are enabled for your current role."
              } as ViewState}
            />
          ) : (
            <div className="ds-tile-grid">
              {visibleTiles.map((tile) => (
                <button
                  key={tile.tab}
                  type="button"
                  className="ds-tile-btn"
                  onClick={() => onNavigate(tile.tab)}
                >
                  <div className="ds-tile-header">
                    <span className="ds-tile-title">{tile.title}</span>
                    <Badge tone="neutral">{tile.badge}</Badge>
                  </div>
                  <span className="ds-tile-desc">{tile.description}</span>
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card
          title="Recent Tenant Activity"
          subtitle="Latest append-only audit events for the active tenant."
          actions={
            isAllowed("AUDIT") ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate("audit")}>
                View Full Audit Log
              </button>
            ) : undefined
          }
        >
          {recentAudit.length === 0 ? (
            <StateView state={{ kind: "empty", reason: "No recent audit events recorded for this tenant yet." }} />
          ) : (
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Timestamp</th>
                    <th scope="col">Action</th>
                    <th scope="col">Actor</th>
                    <th scope="col">Entity</th>
                  </tr>
                </thead>
                <tbody>
                  {recentAudit.map((ev) => (
                    <tr key={ev.id}>
                      <td className="monospace text-sm">{formatTenantDateTime(ev.occurred_at, displayTimezone)}</td>
                      <td><strong>{ev.command}</strong></td>
                      <td className="monospace text-sm">{ev.actor_id || "system"}</td>
                      <td className="monospace text-sm">{ev.resource_type}{ev.resource_id ? `:${String(ev.resource_id).slice(0, 8)}` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </StateView>
    </div>
  );
}
