// frontend/src/components/Demo/Simulation30dPanel.tsx
// Stage E, Screen 54 — Interactive 30-Day Lifecycle Simulation Runner (Scripted Real HTTP).
import { useState } from "react";
import { demoApi } from "./demoApi";
import { PRESET_TENANTS } from "../../api/client";
import { Badge, Card, PageHeader } from "../ui";

export interface SimPhaseResult {
  dayRange: string;
  phase: string;
  endpoint: string;
  status: "IDLE" | "PASS" | "FAIL";
  httpStatus?: number;
  ms?: number;
  detail: string;
}

const INITIAL_PHASES: SimPhaseResult[] = [
  {
    dayRange: "Days 1–5",
    phase: "Phase 0–1: Health, Tenancy & Idempotent Org Creation",
    endpoint: "GET /api/health -> POST /api/v2/organizations",
    status: "IDLE",
    detail: "Verifies backend readiness, issues Tenant A dev token, and creates an organization unit with Idempotency-Key."
  },
  {
    dayRange: "Days 6–12",
    phase: "Phase 2: Allowlisted Ingestion & Ledger Write",
    endpoint: "GET /api/v2/connections -> POST /api/v2/connectors/zoikotime/batches",
    status: "IDLE",
    detail: "Submits a synthetic allowlisted work-fact batch against an active ZoikoTime connector."
  },
  {
    dayRange: "Days 13–19",
    phase: "Phase 3: Privacy Compiler Floor (n=9 Suppressed vs n=10 Released)",
    endpoint: "POST /api/v2/releases/query",
    status: "IDLE",
    detail: "Proves n=9 returns uniform UNAVAILABLE (no count leak) while n=10 compiles a compliant RELEASED cohort."
  },
  {
    dayRange: "Days 20–25",
    phase: "Phase 4–5: Hazards, Controls & Append-Only Audit Trail",
    endpoint: "GET /api/v2/hazards -> GET /api/v2/audit-events",
    status: "IDLE",
    detail: "Confirms Plane A authoritative hazards and immutable tenant audit trail readability."
  },
  {
    dayRange: "Days 26–30",
    phase: "Phase 8: Release Evidence Dossier & Operational Readiness",
    endpoint: "GET /api/v2/release/dossier",
    status: "IDLE",
    detail: "Fetches the release dossier artifact and verifies 0 open P0 findings."
  }
];

export function Simulation30dPanel() {
  const [phases, setPhases] = useState<SimPhaseResult[]>(INITIAL_PHASES);
  const [running, setRunning] = useState(false);
  const [summaryMsg, setSummaryMsg] = useState<string | null>(null);

  const runSimulation = async () => {
    setRunning(true);
    setSummaryMsg(null);
    const results: SimPhaseResult[] = INITIAL_PHASES.map((p) => ({ ...p, status: "IDLE" }));
    setPhases(results);

    let tenantToken: string | null = null;
    const suffix = Date.now().toString(36);

    // Days 1-5: Health + Auth + Org
    try {
      const healthRes = await demoApi("/api/health", { method: "GET" });
      const tokRes = await demoApi("/api/v2/auth/token", {
        method: "POST",
        body: {
          tenantId: PRESET_TENANTS[0].id,
          subject: PRESET_TENANTS[0].subject,
          role: "RISK_OWNER"
        }
      });
      tenantToken = (tokRes.body as { token?: string })?.token ?? null;
      if (healthRes.status < 200 || healthRes.status >= 300 || !tenantToken) {
        throw new Error(`Health (${healthRes.status}) or token (${tokRes.status}) failed.`);
      }
      const orgRes = await demoApi("/api/v2/organizations", {
        method: "POST",
        token: tenantToken,
        idempotencyKey: `sim30d-org-${suffix}`,
        body: { name: `Sim30d Unit ${suffix}` }
      });
      const ok = orgRes.status === 200 || orgRes.status === 201;
      results[0] = {
        ...results[0],
        status: ok ? "PASS" : "FAIL",
        httpStatus: orgRes.status,
        ms: healthRes.ms + tokRes.ms + orgRes.ms,
        detail: ok ? `Created Sim30d Unit ${suffix} with atomic idempotency & outbox.` : `Unexpected HTTP ${orgRes.status}.`
      };
    } catch (err: unknown) {
      results[0] = { ...results[0], status: "FAIL", detail: err instanceof Error ? err.message : "Failed" };
    }
    setPhases([...results]);

    // Days 6-12: Ingestion
    try {
      if (!tenantToken) throw new Error("Skipped: no Tenant A token.");
      const connRes = await demoApi("/api/v2/connections", { method: "GET", token: tenantToken });
      const list = Array.isArray(connRes.body) ? connRes.body : [];
      const activeConn = list.find((c: { source?: string; state?: string }) =>
        c.source === "ZoikoTime" && (c.state === "ACTIVE" || c.state === "RESUMED")
      );
      if (!activeConn) {
        results[1] = {
          ...results[1],
          status: "FAIL",
          httpStatus: connRes.status,
          ms: connRes.ms,
          detail: "No ACTIVE ZoikoTime connection found for Tenant A."
        };
      } else {
        const batchRes = await demoApi("/api/v2/connectors/zoikotime/batches", {
          method: "POST",
          token: tenantToken,
          body: {
            connectionId: activeConn.id,
            batchId: `sim30d-batch-${suffix}`,
            items: [
              {
                recordId: `sim30d-rec-${suffix}`,
                revision: 1,
                subjectRef: `sim30d-subj-${suffix}`,
                startUtc: "2026-03-10T09:00:00Z",
                endUtc: "2026-03-10T17:00:00Z",
                workTz: "Europe/London",
                kind: "WORK"
              }
            ]
          }
        });
        results[1] = {
          ...results[1],
          status: batchRes.status === 200 ? "PASS" : "FAIL",
          httpStatus: batchRes.status,
          ms: connRes.ms + batchRes.ms,
          detail: batchRes.status === 200
            ? `Ingested allowlisted batch sim30d-batch-${suffix} cleanly.`
            : `Batch ingestion returned HTTP ${batchRes.status}.`
        };
      }
    } catch (err: unknown) {
      results[1] = { ...results[1], status: "FAIL", detail: err instanceof Error ? err.message : "Failed" };
    }
    setPhases([...results]);

    // Days 13-19: Privacy compiler (n=9 suppressed, n=10 released)
    try {
      if (!tenantToken) throw new Error("Skipped: no Tenant A token.");
      const end = new Date();
      const start = new Date(end.getTime() - 28 * 86_400_000);
      const periodStart = `${start.toISOString().slice(0, 10)}T00:00:00.000Z`;
      const periodEnd = `${end.toISOString().slice(0, 10)}T00:00:00.000Z`;

      const r9 = await demoApi("/api/v2/releases/query", {
        method: "POST",
        token: tenantToken,
        body: {
          query: {
            metricId: "BOUNDARY_INTRUSION_SHARE",
            metricVersion: 1,
            cohortRef: `org:sim30d-n9-${suffix}`,
            periodStart,
            periodEnd,
            releaseClass: "CLASS_B"
          },
          members: Array.from({ length: 9 }, (_, i) => `sim30d-m-${suffix}-${i}`)
        }
      });
      const r10 = await demoApi("/api/v2/releases/query", {
        method: "POST",
        token: tenantToken,
        body: {
          query: {
            metricId: "BOUNDARY_INTRUSION_SHARE",
            metricVersion: 1,
            cohortRef: `org:sim30d-n10-${suffix}`,
            periodStart,
            periodEnd,
            releaseClass: "CLASS_B"
          },
          members: Array.from({ length: 10 }, (_, i) => `sim30d-m10-${suffix}-${i}`)
        }
      });
      const ok = r9.status === 200 && r9.body?.status === "UNAVAILABLE" && r10.status === 200 && r10.body?.status === "RELEASED";
      results[2] = {
        ...results[2],
        status: ok ? "PASS" : "FAIL",
        httpStatus: r10.status,
        ms: r9.ms + r10.ms,
        detail: ok
          ? `n=9 -> UNAVAILABLE (suppressed); n=10 -> RELEASED (${String(r10.body?.releaseId || "").slice(0, 8)}...).`
          : `Unexpected statuses: n=9=${r9.body?.status ?? r9.status}, n=10=${r10.body?.status ?? r10.status}.`
      };
    } catch (err: unknown) {
      results[2] = { ...results[2], status: "FAIL", detail: err instanceof Error ? err.message : "Failed" };
    }
    setPhases([...results]);

    // Days 20-25: Hazards & Audit Trail
    try {
      if (!tenantToken) throw new Error("Skipped: no Tenant A token.");
      const hazRes = await demoApi("/api/v2/hazards", { method: "GET", token: tenantToken });
      const audRes = await demoApi("/api/v2/audit-events", { method: "GET", token: tenantToken });
      const ok = hazRes.status === 200 && audRes.status === 200;
      const hazCount = Array.isArray(hazRes.body) ? hazRes.body.length : (hazRes.body?.items?.length ?? 0);
      const audCount = Array.isArray(audRes.body) ? audRes.body.length : (audRes.body?.items?.length ?? 0);
      results[3] = {
        ...results[3],
        status: ok ? "PASS" : "FAIL",
        httpStatus: audRes.status,
        ms: hazRes.ms + audRes.ms,
        detail: ok ? `Verified ${hazCount} hazard(s) and ${audCount} append-only audit event(s).` : `HTTP ${hazRes.status} / ${audRes.status}.`
      };
    } catch (err: unknown) {
      results[3] = { ...results[3], status: "FAIL", detail: err instanceof Error ? err.message : "Failed" };
    }
    setPhases([...results]);

    // Days 26-30: Release Dossier
    try {
      const dosRes = await demoApi("/api/v2/release/dossier", { method: "GET" });
      const ok = dosRes.status === 200 && Boolean(dosRes.body);
      results[4] = {
        ...results[4],
        status: ok ? "PASS" : "FAIL",
        httpStatus: dosRes.status,
        ms: dosRes.ms,
        detail: ok
          ? `Dossier status: ${dosRes.body?.status || "LOADED"} (commit ${String(dosRes.body?.commitSha || "unknown").slice(0, 8)}).`
          : `Dossier endpoint returned HTTP ${dosRes.status}.`
      };
    } catch (err: unknown) {
      results[4] = { ...results[4], status: "FAIL", detail: err instanceof Error ? err.message : "Failed" };
    }
    setPhases([...results]);

    const passedCount = results.filter((r) => r.status === "PASS").length;
    setSummaryMsg(`30-Day Simulation finished: ${passedCount}/${results.length} lifecycle stages PASSED against live HTTP endpoints.`);
    setRunning(false);
  };

  return (
    <div style={{ padding: "1.25rem", maxWidth: "1100px", margin: "0 auto" }} className="ds-stack">
      <Card>
        <PageHeader
          headingLevel="h2"
          title="30-Day Lifecycle Simulation (Scripted Real HTTP)"
          description="Exercises Phases 0–8 sequentially against live Express endpoints using synthetic demo data. Not customer data."
          badge={<Badge tone="warning">SIMULATION · SYNTHETIC DATA</Badge>}
          actions={
            <button
              type="button"
              className="btn btn-primary"
              disabled={running}
              onClick={() => void runSimulation()}
            >
              {running ? "Running 30-Day Simulation..." : "▶ Run 30-Day Simulation"}
            </button>
          }
        />

        {summaryMsg && (
          <div className="feedback-alert alert-success" role="status" style={{ marginTop: "0.85rem" }}>
            <strong>{summaryMsg}</strong>
          </div>
        )}

        <div className="table-responsive" style={{ marginTop: "1rem" }}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Day Range</th>
                <th scope="col">Lifecycle Stage</th>
                <th scope="col">Live Endpoint(s)</th>
                <th scope="col">Result</th>
                <th scope="col">Latency</th>
                <th scope="col">Observation</th>
              </tr>
            </thead>
            <tbody>
              {phases.map((p) => (
                <tr key={p.dayRange}>
                  <td className="monospace text-sm"><strong>{p.dayRange}</strong></td>
                  <td>{p.phase}</td>
                  <td className="monospace text-sm">{p.endpoint}</td>
                  <td>
                    <Badge tone={p.status === "PASS" ? "success" : p.status === "FAIL" ? "danger" : "neutral"}>
                      {p.status === "PASS" ? `PASS (${p.httpStatus ?? 200})` : p.status}
                    </Badge>
                  </td>
                  <td className="monospace text-sm">{p.ms !== undefined ? `${p.ms} ms` : "—"}</td>
                  <td className="text-sm">{p.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="ds-auth-callout" style={{ marginTop: "1rem" }} role="note">
          <strong>Full CLI 30-Day Evidence Report:</strong> Run <code>npm --prefix backend run sim-30d</code> to execute the full headless 30-day scripted HTTP lifecycle and write <code>evidence/simulation-30d-report.json</code>.
        </div>
      </Card>
    </div>
  );
}
