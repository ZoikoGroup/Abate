// frontend/src/components/Tabs/RetentionTab.tsx
import { useState, useEffect, useCallback } from "react";
import {
  ApiError,
  PRESET_TENANTS,
  fetchRetentionState,
  fetchPackVersions,
  fetchConnections,
  previewRetention,
  setRetentionClass,
  runRetention,
  placeLegalHold,
  releaseLegalHold,
  submitZoikoBatch,
  fetchEntitlements,
  fetchPolicyResolution,
  fetchTenantSectorProfile,
  submitRightsRequest,
  fetchLifecycleRightsRequests,
  fetchCorrections,
  acknowledgeCorrectionApi,
  type RetentionState,
  type RetentionPreview,
  type JurisdictionPack,
  type Connection,
  type RetentionRunStatus,
  type TenantEntitlementsView,
  type PolicyResolutionResult,
  type TenantSectorProfile,
  type RightsRequestReceipt,
  type LateCorrectionRecord
} from "../../api/client";
import { StateView } from "../StateView";
import { CorrectionBanner } from "../CorrectionBanner";
import { TenantExportsPanel } from "./TenantExportsPanel";
import { Badge, Card, DataTable, PageHeader, type DataTableColumn } from "../ui";

function formatRetentionError(err: unknown): string {
  if (err instanceof ApiError) {
    return `${err.message} (Request ID: ${err.requestId})`;
  }
  return err instanceof Error ? err.message : "Operation failed.";
}

interface RetentionTabProps {
  currentTenant: typeof PRESET_TENANTS[0];
  token: string | null;
  tenantName?: string | null;
}

type Feedback = { kind: "success" | "error"; title: string; message: string } | null;

const fmt = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "—");
const newKey = () => `idem-${crypto.randomUUID()}`;
const DAY_MS = 24 * 3600 * 1000;

const STATUS_BADGE: Record<RetentionRunStatus, string> = {
  COMPLETED: "badge badge-success",
  NO_POLICY: "badge badge-dark",
  BLOCKED: "badge badge-warning"
};

export function RetentionTab({ currentTenant, token, tenantName }: RetentionTabProps) {
  const [state, setState] = useState<RetentionState | null>(null);
  const [versions, setVersions] = useState<JurisdictionPack[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [preview, setPreview] = useState<RetentionPreview | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [busy, setBusy] = useState(false);

  const [retentionDays, setRetentionDays] = useState("365");
  const [basis, setBasis] = useState("");
  const [caseRef, setCaseRef] = useState("");
  const [holdReason, setHoldReason] = useState("");
  const [holdAuthority, setHoldAuthority] = useState("General Counsel / Governance Lead");
  const [holdReviewDate, setHoldReviewDate] = useState("2027-06-30");
  const [holdScope, setHoldScope] = useState("");
  const [releaseReasons, setReleaseReasons] = useState<Record<string, string>>({});

  // Section 7.2: Policy/Sector Packs + Dual-Gate Entitlements + GDPR Art 17 Rights Request state
  const [entitlements, setEntitlements] = useState<TenantEntitlementsView | null>(null);
  const [sectorProfile, setSectorProfile] = useState<TenantSectorProfile | null>(null);
  const [policyFeature, setPolicyFeature] = useState("INTERVENTION_APPROVAL");
  const [policyResolution, setPolicyResolution] = useState<PolicyResolutionResult | null>(null);
  const [rightsPseudonym, setRightsPseudonym] = useState("");
  const [lastRightsReceipt, setLastRightsReceipt] = useState<RightsRequestReceipt | null>(null);
  const [rightsHistory, setRightsHistory] = useState<Array<{ id: string; status: string; deletedCount: number; heldExceptions: number; requestedAt: string; completedAt: string | null }>>([]);
  const [corrections, setCorrections] = useState<LateCorrectionRecord[]>([]);
  const [ackNotes, setAckNotes] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [s, v, c, ent, sec, pol, corrs, rights] = await Promise.all([
        fetchRetentionState(token),
        fetchPackVersions(token),
        fetchConnections(token),
        fetchEntitlements(token).catch(() => null),
        fetchTenantSectorProfile(token).catch(() => null),
        fetchPolicyResolution(policyFeature, token).catch(() => null),
        fetchCorrections(token).catch(() => ({ items: [] })),
        fetchLifecycleRightsRequests(token).catch(() => [])
      ]);
      setState(s);
      setVersions(v.versions);
      setConnections(c);
      setEntitlements(ent);
      setSectorProfile(sec);
      setPolicyResolution(pol);
      setCorrections(corrs.items);
      setRightsHistory(Array.isArray(rights) ? rights : []);
    } catch (err: unknown) {
      setFeedback({ kind: "error", title: "Could not load retention state", message: formatRetentionError(err) });
    }
  }, [token, policyFeature]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void Promise.all([
      fetchRetentionState(token),
      fetchPackVersions(token),
      fetchConnections(token),
      fetchEntitlements(token).catch(() => null),
      fetchTenantSectorProfile(token).catch(() => null),
      fetchPolicyResolution(policyFeature, token).catch(() => null),
      fetchCorrections(token).catch(() => ({ items: [] }))
    ])
      .then(([s, v, c, ent, sec, pol, corrs]) => {
        if (cancelled) return;
        setPreview(null);
        setFeedback(null);
        setState(s);
        setVersions(v.versions);
        setConnections(c);
        setEntitlements(ent);
        setSectorProfile(sec);
        setPolicyResolution(pol);
        setCorrections(corrs.items);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setFeedback({ kind: "error", title: "Could not load retention state", message: formatRetentionError(err) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, currentTenant.id, policyFeature]);

  // Every action follows the same shape: run, report, reload
  const act = async (title: string, fn: () => Promise<string>) => {
    if (!token) return;
    setBusy(true);
    try {
      const message = await fn();
      setFeedback({ kind: "success", title, message });
      await load();
    } catch (err: unknown) {
      const code = err instanceof ApiError ? err.code : "ERROR";
      setFeedback({ kind: "error", title: `Refused [${code}]`, message: formatRetentionError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleSetClass = () => act("Retention class saved", async () => {
    const res = await setRetentionClass({ dataCategory: "WORK_FACT", retentionDays: Number(retentionDays), basis }, newKey(), token!);
    setBasis("");
    return `WORK_FACT now retained ${res.retentionDays} days (class v${res.version}, validated against ${res.packId} v${res.packVersion}).`;
  });

  const handlePlaceHold = () => act("Legal hold placed", async () => {
    await placeLegalHold({
      dataCategory: "WORK_FACT",
      caseRef,
      reason: holdReason,
      ...(holdAuthority.trim() ? { authority: holdAuthority.trim() } : {}),
      ...(holdReviewDate ? { reviewDate: holdReviewDate } : {}),
      ...(holdScope ? { scopeConnectionId: holdScope } : {})
    }, newKey(), token!);
    setCaseRef("");
    setHoldReason("");
    return `Hold ${caseRef}: ${holdScope ? "facts from one connection" : "all work facts"} are now exempt from purge (authority: ${holdAuthority || "recorded"}, review date: ${holdReviewDate || "scheduled"}).`;
  });

  const handleReleaseHold = (holdId: string) => act("Legal hold released", async () => {
    await releaseLegalHold(holdId, releaseReasons[holdId] ?? "", newKey(), token!);
    return "Held facts become eligible on the next retention run.";
  });

  const handlePreview = () => act("Preview computed", async () => {
    const p = await previewRetention(token!);
    setPreview(p);
    return p.status === "COMPLETED"
      ? `${p.purgeable} fact(s) would be purged, ${p.held} retained under legal hold.`
      : p.blockedReason ?? "No retention class configured: nothing would be deleted.";
  });

  const handleRun = () => act("Retention run recorded", async () => {
    const r = await runRetention(newKey(), token!);
    setPreview(null);
    if (r.status !== "COMPLETED") return `Status ${r.status}: ${r.blockedReason ?? "no retention class configured"}. Nothing was deleted.`;
    return `Eligible ${r.eligible} = purged ${r.purged} + held ${r.held}. Verified tombstones: ${r.verified}.`;
  });

  const handleSubmitRightsRequest = async () => {
    if (!token) return;
    const subjectRef = rightsPseudonym.trim();
    setBusy(true);
    try {
      const receipt = await submitRightsRequest(subjectRef, newKey(), token);
      setLastRightsReceipt(receipt);
      setRightsPseudonym("");
      if (receipt.matched === 0) {
        // Never report an erasure as done when nothing was found: a mistyped ID would leave the person's data in place
        setFeedback({
          kind: "error",
          title: "No work data found for this ID",
          message: `Nothing is held under "${subjectRef}", so nothing was deleted. Check the employee ID used by the source system (request ${receipt.requestId.slice(0, 8)}... is recorded).`
        });
      } else {
        setFeedback({
          kind: "success",
          title: "GDPR Art 17 rights request completed",
          message: `Request ${receipt.requestId.slice(0, 8)}...: deleted ${receipt.deleted}, verified ${receipt.verified}, held exceptions ${receipt.heldExceptions}.`
        });
      }
      await load();
    } catch (err: unknown) {
      const code = err instanceof ApiError ? err.code : "ERROR";
      setFeedback({ kind: "error", title: `Refused [${code}]`, message: formatRetentionError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleSeedExpired = () => act("Sample facts ingested", async () => {
    const list = connections.length > 0 ? connections : await fetchConnections(token!);
    const isIngestable = (state: string) => state === "ACTIVE" || state === "RESUMED";
    const conn =
      list.find(c => isIngestable(c.state) && c.source === "ZoikoTime") ||
      list.find(c => isIngestable(c.state));
    if (!conn) {
      throw new Error("No ACTIVE or RESUMED source connection available. Resume or register an ACTIVE connection in Ingestion & Work Ledger first.");
    }
    const at = (daysAgo: number, hour: number) => {
      const d = new Date(Date.now() - daysAgo * DAY_MS);
      d.setUTCHours(hour, 0, 0, 0);
      return d.toISOString();
    };
    const suffix = crypto.randomUUID().slice(0, 8);
    const items = [200, 150, 5].map((age, i) => ({
      recordId: `ret-sample-${suffix}-${i}`,
      revision: 1,
      subjectRef: `emp-ret-${i}`,
      startUtc: at(age, 9),
      endUtc: at(age, 17),
      workTz: "Europe/London",
      kind: "WORK" as const
    }));
    const receipt = await submitZoikoBatch({ connectionId: conn.id, batchId: `batch-ret-sample-${suffix}`, items }, token!);
    return `Accepted ${receipt.accepted} facts ending 200, 150 and 5 days ago via ${conn.source}.`;
  });

  if (!token) {
    return <div className="tab-pane"><div className="ds-card"><p className="empty-text">Authenticating…</p></div></div>;
  }

  const coverage = state?.coverage;
  const activeClass = state?.classes.find(c => c.status === "ACTIVE") ?? null;
  const bounds = coverage?.status === "COVERED" ? coverage.pack.retention?.WORK_FACT : undefined;
  const isSynthetic = coverage?.status === "COVERED" && JSON.stringify(coverage.pack.retention ?? {}).includes("SYNTHETIC");
  const activeHolds = state?.holds.filter(h => !h.released_at) ?? [];
  const staleCorrections = corrections.filter(c => c.status === "STALE_MARKED").length;
  const displayTenantName = tenantName || currentTenant.name;
  const scrollToSection = (id: string) => {
    if (typeof document !== "undefined") {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div className="tab-pane ds-stack">
      <Card>
        <PageHeader
          headingLevel="h2"
          title="Governance, Retention & Data Lifecycle"
          description={`Effective-dated jurisdiction packs, tenant retention bounds, legal holds, subject rights requests, and verified erasure tombstones for ${displayTenantName}.`}
          badge={
            <div className="ds-toolbar-row">
              <Badge tone="aubergine">DOMAIN S10–S12</Badge>
              {coverage && (
                <Badge tone={coverage.status === "COVERED" ? "success" : "coral"}>{coverage.status}</Badge>
              )}
              {isSynthetic && <Badge tone="warning">Placeholder Durations</Badge>}
            </div>
          }
        />
        <div className="ds-kpi-grid" style={{ marginTop: "0.85rem" }}>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Active Retention</span>
            <span className="ds-kpi-value">{activeClass ? `${activeClass.retention_days}d` : "Unconfigured"}</span>
            <span className="ds-kpi-meta">WORK_FACT category</span>
          </div>
          <div className={`ds-kpi-card${activeHolds.length > 0 ? " ds-kpi-card--warn" : ""}`}>
            <span className="ds-kpi-label">Active Legal Holds</span>
            <span className="ds-kpi-value">{activeHolds.length}</span>
            <span className="ds-kpi-meta">Blocks purge while active</span>
          </div>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Verified Tombstones</span>
            <span className="ds-kpi-value">{state ? `${state.tombstones.verified} / ${state.tombstones.total}` : "0 / 0"}</span>
            <span className="ds-kpi-meta">Prevents restore resurrection</span>
          </div>
          <div className={`ds-kpi-card${staleCorrections > 0 ? " ds-kpi-card--coral" : ""}`}>
            <span className="ds-kpi-label">Pending Corrections</span>
            <span className="ds-kpi-value">{staleCorrections}</span>
            <span className="ds-kpi-meta">STALE_MARKED downstream</span>
          </div>
        </div>
      </Card>

      <nav className="ds-subtabs" aria-label="Governance sections">
        <button type="button" className="ds-subtab-btn" onClick={() => scrollToSection("ret-jurisdiction")}>Jurisdiction Pack</button>
        <button type="button" className="ds-subtab-btn" onClick={() => scrollToSection("ret-schedule")}>Retention Schedule</button>
        <button type="button" className="ds-subtab-btn" onClick={() => scrollToSection("ret-holds")}>
          Legal Holds <Badge tone="neutral">{activeHolds.length}</Badge>
        </button>
        <button type="button" className="ds-subtab-btn" onClick={() => scrollToSection("ret-runs")}>Runs &amp; Tombstones</button>
        <button type="button" className="ds-subtab-btn" onClick={() => scrollToSection("ret-rights")}>Rights Requests</button>
        <button type="button" className="ds-subtab-btn" onClick={() => scrollToSection("ret-corrections")}>
          Late Corrections <Badge tone={staleCorrections > 0 ? "coral" : "neutral"}>{staleCorrections}</Badge>
        </button>
      </nav>
      {feedback && (
        <div
          className={`feedback-alert ${feedback.kind === "success" ? "alert-success" : "alert-error"}`}
          role={feedback.kind === "error" ? "alert" : "status"}
        >
          <div className="feedback-title">{feedback.title}</div>
          <p>{feedback.message}</p>
        </div>
      )}

      {!state && !feedback && <StateView state={{ kind: "loading" }} />}

      <div className="ds-card">
        <div className="card-header">
          <div>
            <h3 id="ret-jurisdiction">Jurisdiction Pack in Effect</h3>
            <p className="card-desc">
              The tenant&apos;s pack is resolved by date over <code>[effective_from, effective_to)</code>. Packs are authored by the Legal &amp; Policy Lead and are read-only here. Without a pack in effect, retention cannot be configured and purges are blocked.
            </p>
          </div>
          {coverage && (
            <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
              {isSynthetic && <span className="badge badge-warning">Placeholder duration (pending Data Owner approval)</span>}
              <span className={coverage.status === "COVERED" ? "badge badge-success" : "badge badge-coral"}>{coverage.status}</span>
            </div>
          )}
        </div>

        {coverage?.status === "NOT_COVERED" && (
          <div className="feedback-alert alert-error" role="alert">
            <div className="feedback-title">Fails closed</div>
            <p>{coverage.reason} Bound packs: <code>{coverage.boundPackKeys.join(", ") || "none"}</code>. Retention configuration is refused and no data will be purged.</p>
          </div>
        )}

        {coverage?.status === "COVERED" && (
          <>
            {isSynthetic && (
              <div className="callout-info">This is a synthetic test pack. Its durations and citations are fixtures, not legal content.</div>
            )}
            <div className="grid-2col">
              <div className="info-block">
                <div className="data-row"><span className="data-label">Pack</span><span className="data-value monospace">{coverage.pack.packKey} v{coverage.pack.version}</span></div>
                <div className="data-row"><span className="data-label">Title</span><span className="data-value">{coverage.pack.title}</span></div>
                <div className="data-row"><span className="data-label">Kind / reviewer</span><span className="data-value">{coverage.pack.kind} / {coverage.pack.accountableReviewer}</span></div>
                <div className="data-row"><span className="data-label">Effective</span><span className="data-value">{fmt(coverage.pack.effectiveFrom)} → {coverage.pack.effectiveTo ? fmt(coverage.pack.effectiveTo) : "open"}</span></div>
              </div>
              <div className="info-block">
                <div className="data-row"><span className="data-label">WORK_FACT floor</span><span className="data-value">{!bounds ? "not addressed by this pack (cannot configure)" : bounds.floor ? `${bounds.floor.days} days (${bounds.floor.citation})` : "not constrained"}</span></div>
                <div className="data-row"><span className="data-label">WORK_FACT ceiling</span><span className="data-value">{!bounds ? "not addressed by this pack (cannot configure)" : bounds.ceiling ? `${bounds.ceiling.days} days (${bounds.ceiling.citation})` : "not constrained"}</span></div>
                <div className="data-row"><span className="data-label">Content hash</span><span className="data-value monospace text-sm">{coverage.pack.contentHash.slice(0, 24)}…</span></div>
              </div>
            </div>
          </>
        )}

        {versions.length > 0 && (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead><tr><th>Pack</th><th>Status</th><th>Effective from</th><th>Effective to</th><th>Reviewer</th></tr></thead>
              <tbody>
                {versions.map(v => (
                  <tr key={`${v.packKey}:${v.version}`}>
                    <td className="monospace">{v.packKey} v{v.version}</td>
                    <td>{v.status}</td>
                    <td>{fmt(v.effectiveFrom)}</td>
                    <td>{v.effectiveTo ? fmt(v.effectiveTo) : "open"}</td>
                    <td>{v.accountableReviewer}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="ds-card">
        <div className="card-header">
          <div>
            <h3 id="ret-schedule">Retention Schedule (Tenant-Configured)</h3>
            <p className="card-desc">
              There is no built-in default duration. Until a class is set, retention runs delete nothing. A new class supersedes the old one, and the old one is kept.
            </p>
          </div>
          <span className={activeClass ? "badge badge-aubergine" : "badge badge-dark"}>
            {activeClass ? `${activeClass.retention_days} DAYS · v${activeClass.version}` : "NOT CONFIGURED"}
          </span>
        </div>

        <div className="form-grid">
          <div className="form-group">
            <label className="form-label" htmlFor="ret-days">Retention for WORK_FACT (days)</label>
            <input id="ret-days" className="text-control" type="number" min={1} value={retentionDays} onChange={e => setRetentionDays(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="ret-basis">Basis / citation</label>
            <input id="ret-basis" className="text-control" value={basis} onChange={e => setBasis(e.target.value)} placeholder="e.g. Records policy RP-7 §3" />
          </div>
        </div>
        <button type="button" className="btn btn-primary" disabled={busy || !basis.trim()} onClick={handleSetClass}>Save retention class</button>

        {state && state.classes.length > 0 && (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead><tr><th>Version</th><th>Days</th><th>Status</th><th>Validated against</th><th>Basis</th><th>Set</th></tr></thead>
              <tbody>
                {state.classes.map(c => (
                  <tr key={c.id}>
                    <td className="monospace">v{c.version}</td>
                    <td>{c.retention_days}</td>
                    <td>{c.status}</td>
                    <td className="monospace">{c.pack_id} v{c.pack_version}</td>
                    <td>{c.basis}</td>
                    <td>{fmt(c.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="ds-card">
        <div className="card-header">
          <div>
            <h3 id="ret-holds">Legal Holds</h3>
            <p className="card-desc">
              An active hold overrides retention. Held facts are never purged, and the database refuses the delete even if application code tries it.
            </p>
          </div>
          <span className={activeHolds.length ? "badge badge-coral" : "badge badge-dark"}>{activeHolds.length} ACTIVE</span>
        </div>

        <div className="form-grid">
          <div className="form-group">
            <label className="form-label" htmlFor="hold-case-ref">Work item / Hold reference</label>
            <input id="hold-case-ref" className="text-control" value={caseRef} onChange={e => setCaseRef(e.target.value)} placeholder="HOLD-2026-014" />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="hold-scope">Scope</label>
            <select id="hold-scope" className="select-control" value={holdScope} onChange={e => setHoldScope(e.target.value)}>
              <option value="">All work facts</option>
              {connections.map(c => <option key={c.id} value={c.id}>{c.source} · {c.id.slice(-12)}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="hold-reason">Reason</label>
            <input id="hold-reason" className="text-control" value={holdReason} onChange={e => setHoldReason(e.target.value)} placeholder="Preservation notice received" />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="hold-authority">Authorizing Authority</label>
            <input id="hold-authority" className="text-control" value={holdAuthority} onChange={e => setHoldAuthority(e.target.value)} placeholder="Governance Officer / External Counsel" />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="hold-review-date">Mandatory Review Date</label>
            <input id="hold-review-date" type="date" className="text-control monospace" value={holdReviewDate} onChange={e => setHoldReviewDate(e.target.value)} />
          </div>
        </div>
        <button type="button" className="btn btn-warning" disabled={busy || !caseRef.trim() || holdReason.trim().length < 5} onClick={handlePlaceHold}>Place legal hold</button>

        {state && state.holds.length > 0 && (
          <DataTable
            caption="Scoped Legal Holds"
            rows={state.holds}
            getRowKey={(h) => h.id}
            state={{ kind: "ok" }}
            defaultSortKey="placed_at"
            defaultSortDir="desc"
            columns={[
              {
                key: "ref",
                header: "Reference",
                className: "monospace",
                sortValue: (h) => h.case_ref ?? h.matter_ref ?? "",
                render: (h) => <>{h.case_ref ?? h.matter_ref}</>
              },
              {
                key: "scope",
                header: "Scope",
                render: (h) => <>{h.scope_connection_id ? `connection …${h.scope_connection_id.slice(-12)}` : "all work facts"}</>
              },
              {
                key: "reason",
                header: "Reason",
                render: (h) => <>{h.reason}</>
              },
              {
                key: "placed_at",
                header: "Placed",
                sortValue: (h) => Date.parse(h.placed_at) || 0,
                render: (h) => <>{fmt(h.placed_at)}</>
              },
              {
                key: "status",
                header: "Status",
                sortValue: (h) => (h.released_at ? "RELEASED" : "ACTIVE"),
                render: (h) => <>{h.released_at ? `Released ${fmt(h.released_at)}` : "ACTIVE"}</>
              },
              {
                key: "actions",
                header: "Release",
                render: (h) =>
                  !h.released_at ? (
                    <div className="button-group">
                      <input
                        className="text-control"
                        aria-label={`Release reason for ${h.case_ref ?? h.matter_ref}`}
                        placeholder="Release reason"
                        value={releaseReasons[h.id] ?? ""}
                        onChange={(e) => setReleaseReasons((r) => ({ ...r, [h.id]: e.target.value }))}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busy || (releaseReasons[h.id] ?? "").trim().length < 5}
                        onClick={() => handleReleaseHold(h.id)}
                      >
                        Release
                      </button>
                    </div>
                  ) : (
                    <span className="text-muted text-sm">—</span>
                  )
              }
            ] as DataTableColumn<RetentionState["holds"][number]>[]}
          />
        )}
      </div>

      <div className="ds-card">
        <div className="card-header">
          <div>
            <h3 id="ret-runs">Retention Run &amp; Verified Tombstones</h3>
            <p className="card-desc">
              Each purged fact gets a tombstone first, then the row is deleted and re-read to confirm it&apos;s gone. Tombstones keep only digests, never a pseudonym or source record ID. If the source re-sends a purged record, it is counted as a duplicate and not stored again.
            </p>
          </div>
          {state && <span className="badge badge-aubergine">{state.tombstones.verified}/{state.tombstones.total} VERIFIED</span>}
        </div>

        <div className="button-group">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={handleSeedExpired}>
            {busy ? "Processing..." : "Ingest sample expired facts"}
          </button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={handlePreview}>
            {busy ? "Computing..." : "Preview (dry run)"}
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={handleRun}>
            {busy ? "Running..." : "Run retention now"}
          </button>
        </div>

        {preview && (
          <div className="callout-info">
            Preview: <strong>{preview.status === "COMPLETED" ? "ready" : preview.status}</strong>
            {preview.cutoff && <> · cutoff {fmt(preview.cutoff)}</>} · eligible {preview.eligible} · would purge {preview.purgeable} · held {preview.held}
            {preview.blockedReason && <> · {preview.blockedReason}</>}
          </div>
        )}

        {state && state.runs.length > 0 ? (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead><tr><th>Completed</th><th>Status</th><th>Class</th><th>Cutoff</th><th>Eligible</th><th>Purged</th><th>Held</th><th>Verified</th></tr></thead>
              <tbody>
                {state.runs.map(r => (
                  <tr key={r.id}>
                    <td>{fmt(r.completed_at)}</td>
                    <td><span className={STATUS_BADGE[r.status]} title={r.blocked_reason ?? undefined}>{r.status}</span></td>
                    <td>{r.retention_class_version ? `v${r.retention_class_version}` : "—"}</td>
                    <td>{fmt(r.cutoff)}</td>
                    <td>{r.eligible}</td>
                    <td>{r.purged}</td>
                    <td>{r.held}</td>
                    <td>{r.verified}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty-text">No retention runs recorded for {currentTenant.name}.</p>
        )}

        {state && state.tombstones.recent.length > 0 && (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead><tr><th>Record digest (SHA-256)</th><th>Deleted</th><th>Verified</th></tr></thead>
              <tbody>
                {state.tombstones.recent.map(t => (
                  <tr key={t.id}>
                    <td className="monospace text-sm">{t.recordDigest.slice(0, 32)}…</td>
                    <td>{fmt(t.deletedAt)}</td>
                    <td>{t.verifiedAt ? fmt(t.verifiedAt) : "PENDING"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Section 7.2 Screen #10: Policy, Sector Packs & Dual-Gate Entitlements */}
      <div className="ds-card" data-testid="policy-sector-entitlements-card">
        <div className="card-header">
          <div>
            <h3>Policy, Sector Packs &amp; Dual-Gate Entitlements</h3>
            <p className="card-desc">
              Every capability requires BOTH commercial entitlement AND active jurisdiction/sector policy permission. Commercial upgrades never lower privacy thresholds, and not-entitled vs. policy-restricted refusals are shown separately.
            </p>
          </div>
          {sectorProfile && (
            <span className="badge badge-aubergine">
              SECTOR: {sectorProfile.sectorKey}
            </span>
          )}
        </div>

        <div className="grid-2col">
          <div className="info-block">
            <div className="data-row">
              <span className="data-label">Active Sector Pack</span>
              <span className="data-value monospace">{sectorProfile?.activePacks.join(", ") || "generic-work-design"}</span>
            </div>
            <div className="data-row">
              <span className="data-label">Claim Scope</span>
              <span className="data-value">{sectorProfile?.claimScope || "Neutral work-design core active."}</span>
            </div>
            <div className="data-row">
              <span className="data-label">Commercial Plan</span>
              <span className="data-value monospace">{entitlements?.entitlements?.tier || entitlements?.entitlements?.plan || "ENTERPRISE"}</span>
            </div>
          </div>

          <div className="info-block">
            <div className="form-group" style={{ marginBottom: "0.75rem" }}>
              <label className="form-label" htmlFor="policy-feature-select">Evaluate Dual-Gate Feature</label>
              <select
                id="policy-feature-select"
                className="select-control"
                value={policyFeature}
                onChange={e => setPolicyFeature(e.target.value)}
              >
                <option value="INTERVENTION_APPROVAL">INTERVENTION_APPROVAL</option>
                <option value="AI_EXPLANATION">AI_EXPLANATION</option>
                <option value="EVIDENCE_EXPORT">EVIDENCE_EXPORT</option>
                <option value="EXTERNAL_ACTION">EXTERNAL_ACTION</option>
              </select>
            </div>
            {policyResolution && (() => {
              const notEntitled =
                policyResolution.entitled === false ||
                policyResolution.reason === "NOT_ENTITLED" ||
                policyResolution.commercial?.reason === "NOT_ENTITLED";
              const policyRestricted =
                policyResolution.policyAllowed === false ||
                policyResolution.reason === "POLICY_RESTRICTED" ||
                policyResolution.commercial?.reason === "POLICY_RESTRICTED" ||
                Boolean(policyResolution.policy?.ambiguous) ||
                ((policyResolution.policy?.restricted?.length ?? 0) > 0 && !policyResolution.allowed);
              return (
                <>
                  <div className="data-row">
                    <span className="data-label">Commercial Entitlement Gate</span>
                    <span className="data-value" style={{ color: notEntitled ? "#991B1B" : "#166534", fontWeight: 600 }}>
                      {notEntitled ? "NOT ENTITLED (commercial plan)" : "ENTITLED"}
                    </span>
                  </div>
                  <div className="data-row">
                    <span className="data-label">Jurisdiction / Policy Gate</span>
                    <span className="data-value" style={{ color: policyRestricted ? "#92400E" : "#166534", fontWeight: 600 }}>
                      {policyRestricted ? "POLICY RESTRICTED (fail-closed)" : "PERMITTED BY POLICY"}
                    </span>
                  </div>
                  <div className="data-row">
                    <span className="data-label">Effective Decision</span>
                    <span className="data-value">
                      <strong>{policyResolution.allowed ? "ALLOWED" : "DENIED"}</strong>
                      {policyResolution.reason ? ` — ${policyResolution.reason}` : ""}
                    </span>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      </div>

      {/* Section 7.2 Screen #9: Subject Rights Request (GDPR Art 17 Erasure) */}
      <div className="ds-card" data-testid="rights-request-card">
        <div className="card-header">
          <div>
            <h3 id="ret-rights">Subject Rights Request (GDPR Art 17 Erasure)</h3>
            <p className="card-desc">
              Hard-deletes unheld facts for one person via tombstone verification. Enter the ID the source system uses for them (for example their employee ID); the server derives the pseudonym. Facts under an active legal hold are retained and reported explicitly as held exceptions.
            </p>
          </div>
          <span className="badge badge-dark">GDPR ART 17</span>
        </div>

        <div className="form-grid">
          <div className="form-group">
            <label className="form-label" htmlFor="rights-pseudonym">Employee ID (as used by the source system)</label>
            <input
              id="rights-pseudonym"
              className="text-control"
              value={rightsPseudonym}
              onChange={e => setRightsPseudonym(e.target.value)}
              placeholder="e.g. emp-senior-analyst-049"
            />
          </div>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy || rightsPseudonym.trim().length < 3}
          onClick={handleSubmitRightsRequest}
        >
          {busy ? "Processing..." : "Open rights erasure request"}
        </button>

        {lastRightsReceipt && (
          <div className="callout-info" style={{ marginTop: "0.75rem" }} data-testid="rights-receipt-banner">
            <strong>Rights Request {lastRightsReceipt.status}</strong> ({lastRightsReceipt.requestId.slice(0, 8)}…) ·
            Deleted: <strong>{lastRightsReceipt.deleted}</strong> ·
            Verified tombstones: <strong>{lastRightsReceipt.verified}</strong> ·
            Legal-hold exceptions retained: <strong>{lastRightsReceipt.heldExceptions}</strong>
            {lastRightsReceipt.matched === 0 && (
              <div style={{ marginTop: "0.35rem" }}>
                <strong>No data was found for this ID, so nothing was deleted.</strong> Check the ID before telling the person their data is erased.
              </div>
            )}
          </div>
        )}

        <div style={{ marginTop: "1rem" }} data-testid="rights-history-section">
          <h4 style={{ margin: "0 0 0.5rem 0", fontSize: "0.9rem" }}>Rights Request History ({rightsHistory.length})</h4>
          {rightsHistory.length === 0 ? (
            <p className="card-desc">No completed GDPR Art 17 erasure requests recorded yet for this tenant.</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>Request ID</th>
                    <th>Status</th>
                    <th>Deleted</th>
                    <th>Held Exceptions</th>
                    <th>Requested</th>
                    <th>Completed</th>
                  </tr>
                </thead>
                <tbody>
                  {rightsHistory.map((rr) => (
                    <tr key={rr.id}>
                      <td><code>{rr.id.slice(0, 8)}</code></td>
                      <td><Badge tone="success">{rr.status}</Badge></td>
                      <td>{rr.deletedCount}</td>
                      <td>{rr.heldExceptions}</td>
                      <td>{fmt(rr.requestedAt)}</td>
                      <td>{fmt(rr.completedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Phase 5 Late Corrections & Supersession Ledger */}
      <div className="ds-card" data-testid="late-corrections-card">
        <div className="card-header">
          <div>
            <h3 id="ret-corrections">Late Corrections &amp; Evidence Supersession</h3>
            <p className="card-desc">
              Post-closure source revisions mark overlapping releases STALE and supersede affected evidence packages without rewriting original cutoffs or history.
            </p>
          </div>
          <span className="badge badge-aubergine">APPEND-ONLY LEDGER</span>
        </div>

        {corrections.length === 0 ? (
          <StateView state={{ kind: "empty", reason: "No late source corrections recorded for this tenant." }} />
        ) : (
          <div style={{ display: "grid", gap: "0.75rem" }}>
            {corrections.map((c) => (
              <div key={c.id}>
                <CorrectionBanner
                  revisionNumber={c.revision}
                  supersededAt={c.recordedAt}
                  reason={`Source record ${c.sourceRecordId} affected ${c.impactedReleases.length} release(s) and superseded ${c.impactedPackages.length} evidence package(s). Status: ${c.status}${c.reviewerNotes ? ` — ${c.reviewerNotes}` : ""}`}
                  auditRef={`correction/${c.id}`}
                />
                {c.status === "STALE_MARKED" && (
                  <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", marginTop: "0.35rem", flexWrap: "wrap" }}>
                    <label htmlFor={`ack-note-${c.id}`} className="context-label">Reviewer Note</label>
                    <input
                      id={`ack-note-${c.id}`}
                      className="text-control"
                      style={{ flex: 1, minWidth: 220 }}
                      value={ackNotes[c.id] || ""}
                      onChange={(e) => setAckNotes((prev) => ({ ...prev, [c.id]: e.target.value }))}
                      placeholder="Document follow-up review or superseding release reference"
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy || !token || (ackNotes[c.id] || "").trim().length < 3}
                      onClick={() => {
                        if (!token) return;
                        setBusy(true);
                        void acknowledgeCorrectionApi(c.id, (ackNotes[c.id] || "").trim(), newKey(), token)
                          .then(async () => {
                            setFeedback({ kind: "success", title: "Correction acknowledged", message: `Recorded reviewer follow-up for correction ${c.id.slice(0, 8)}...` });
                            await load();
                          })
                          .catch((err) => {
                            setFeedback({ kind: "error", title: "Acknowledgement refused", message: formatRetentionError(err) });
                          })
                          .finally(() => setBusy(false));
                      }}
                    >
                      Acknowledge Correction
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <TenantExportsPanel token={token} tenantKey={currentTenant.id} />
    </div>
  );
}
