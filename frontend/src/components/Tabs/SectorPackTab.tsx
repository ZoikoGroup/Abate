// frontend/src/components/Tabs/SectorPackTab.tsx
// Policy & Sector tab: effective-dated policy & entitlement governance, sector pack configuration,
// work items, demand windows, fatigue audit, and constitutional boundary validation.
// All sector-specific wording, units, and decoy fields come strictly from the active pack profile
// so this component remains 100% sector-neutral in source code.

import { useState, useEffect } from "react";
import {
  ApiError,
  fetchSectorWorkItems,
  checkSectorFatigue,
  mapSectorWorkItem,
  fetchSectorConsultations,
  recordSectorConsultation,
  fetchEntitlements,
  fetchPolicyResolution,
  PRESET_TENANTS,
  type SectorWorkItemView,
  type SectorFatigueAssessmentView,
  type SectorConsultationRecord,
  type TenantSectorProfile,
  type TenantEntitlementsView,
  type PolicyResolutionResult
} from "../../api/client";
import {
  CONSULTATION_DISCLAIMER,
  getSectorUi,
  getSectorVocabulary,
  isSectorPackActive,
  labelFor
} from "../../utils/vocabulary";
import { SectorPackSelector } from "../SectorPackSelector";
import { StateView } from "../StateView";
import {
  ActivityIcon,
  AlertTriangleIcon,
  Badge,
  Card,
  CheckCircle2Icon,
  PageHeader,
  RefreshCwIcon,
  ScaleIcon,
  ShieldCheckIcon
} from "../ui";
import {
  SIMULATION_PRESETS,
  CROSS_SECTOR_DECOY_CATALOG,
  type SimulationPreset
} from "../../utils/sector-simulations";

function fmtSectorErr(err: unknown): string {
  if (err instanceof ApiError) {
    return `${err.message} (Request ID: ${err.requestId})`;
  }
  return err instanceof Error ? err.message : "Request failed.";
}

interface SectorPackTabProps {
  currentTenant: typeof PRESET_TENANTS[0];
  token: string | null;
  sectorProfile: TenantSectorProfile | null;
  onSectorProfileChange?: (profile: TenantSectorProfile) => void;
}

export function SectorPackTab({
  currentTenant,
  token,
  sectorProfile,
  onSectorProfileChange
}: SectorPackTabProps) {
  const packActive = isSectorPackActive(sectorProfile);
  const ui = getSectorUi(sectorProfile);
  const vocab = getSectorVocabulary(sectorProfile);
  const workItemsLower = vocab.workItems.toLowerCase();
  const highDemand = sectorProfile?.highDemandWindows ?? [];
  const unitOptions = sectorProfile?.workItemUnits ?? [];

  const [entitlements, setEntitlements] = useState<TenantEntitlementsView | null>(null);
  const [policyRes, setPolicyRes] = useState<PolicyResolutionResult | null>(null);

  const [items, setItems] = useState<SectorWorkItemView[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Selected work item for inspection and fatigue analysis
  const [selected, setSelected] = useState<SectorWorkItemView | null>(null);
  const [fatigueAssessment, setFatigueAssessment] = useState<SectorFatigueAssessmentView | null>(null);
  const [analyzingFatigue, setAnalyzingFatigue] = useState(false);

  // Interactive Multi-Sector Simulation State
  const [simulatedScenario, setSimulatedScenario] = useState<SimulationPreset | null>(null);
  const [showAllPresets, setShowAllPresets] = useState(false);

  // Unit filter
  const [filterUnit, setFilterUnit] = useState<string>("ALL");

  // Accountable reviewer consultation gate (persisted via /api/v2/sector/consultations with Forced RLS & audit)
  const [consultationSigned, setConsultationSigned] = useState<boolean>(false);
  const [consultationSaving, setConsultationSaving] = useState<boolean>(false);
  const [consultations, setConsultations] = useState<SectorConsultationRecord[]>([]);
  const [consultationSigner, setConsultationSigner] = useState<string>(ui.consultationSignerDefault);
  const [mitigationAction, setMitigationAction] = useState<string>(ui.consultationActions[0]?.value ?? "");

  // Neutral work-item mapping lab
  const [mappingResult, setMappingResult] = useState<any | null>(null);
  const [mappingLoading, setMappingLoading] = useState(false);

  // Boundary rejection lab: category filter and which decoy fields to inject
  const [decoyCategory, setDecoyCategory] = useState<string>("ACTIVE_PACK");
  const [injected, setInjected] = useState<Record<string, boolean>>({});
  const [boundaryRejectionResult, setBoundaryRejectionResult] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void Promise.all([
      fetchEntitlements(token).catch(() => null),
      fetchPolicyResolution("INTERVENTION_APPROVAL", token).catch(() => null)
    ]).then(([ent, pol]) => {
      if (cancelled) return;
      setEntitlements(ent);
      setPolicyRes(pol);
    });
    return () => {
      cancelled = true;
    };
  }, [token, sectorProfile?.packKey]);

  const loadItems = async () => {
    if (!token || !packActive) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const loaded = await fetchSectorWorkItems(token);
      setItems(loaded);
      if (loaded.length > 0 && !selected) {
        setSelected(loaded[0]);
      }
    } catch (err: any) {
      setErrorMsg(`Failed to load ${workItemsLower}: ${fmtSectorErr(err)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!token || !packActive) return;
    let cancelled = false;
    void Promise.all([
      fetchSectorWorkItems(token),
      fetchSectorConsultations(token).catch(() => ({ items: [] }))
    ])
      .then(([loaded, consultRes]) => {
        if (cancelled) return;
        setItems(loaded);
        setConsultations(consultRes.items || []);
        if (loaded.length > 0) {
          setSelected((prev) => prev || loaded[0]);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setErrorMsg(`Failed to load ${workItemsLower}: ${fmtSectorErr(err)}`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, packActive, workItemsLower]);

  const handleAnalyzeFatigue = async (item: SectorWorkItemView) => {
    if (!token) return;
    setSelected(item);
    setAnalyzingFatigue(true);
    setErrorMsg(null);
    setFatigueAssessment(null);
    setConsultationSigned(false);

    try {
      const assessment = await checkSectorFatigue(item.externalRef, token);
      setFatigueAssessment(assessment);
    } catch (err: any) {
      setErrorMsg(`Fatigue analysis failed: ${fmtSectorErr(err)}`);
    } finally {
      setAnalyzingFatigue(false);
    }
  };

  const runSimulationPreset = async (presetKey: string) => {
    if (!sectorProfile || !token) return;
    const preset: SimulationPreset = SIMULATION_PRESETS[presetKey] || {
      sectorKey: sectorProfile.sectorKey,
      badge: ui.navLabel,
      title: `${vocab.workItem} Shift Pattern Simulation`,
      description: `Simulate consecutive evening work sessions during ${vocab.demandWindow.toLowerCase()}.`,
      simulatedRef: `SIM-${sectorProfile.sectorKey.slice(0, 4)}-001`,
      unit: sectorProfile.workItemUnits?.[0] || "DEFAULT_UNIT",
      demandWindow: sectorProfile.highDemandWindows?.[0] || sectorProfile.demandWindows?.[0] || "SURGE",
      intervals: [
        { startUtc: "2026-03-01T08:00:00Z", endUtc: "2026-03-01T21:00:00Z" },
        { startUtc: "2026-03-02T08:00:00Z", endUtc: "2026-03-02T21:00:00Z" },
        { startUtc: "2026-03-03T08:00:00Z", endUtc: "2026-03-03T21:00:00Z" }
      ]
    };
    setSimulatedScenario(preset);
    setAnalyzingFatigue(true);
    setErrorMsg(null);
    setFatigueAssessment(null);
    setConsultationSigned(false);

    const virtualItem: SectorWorkItemView = {
      externalRef: preset.simulatedRef,
      title: preset.title,
      unit: preset.unit,
      demandWindow: preset.demandWindow,
      accountableReviewerId: "00000000-0000-4000-a000-000000000001",
      activeWindowStart: preset.intervals[0].startUtc,
      activeWindowEnd: preset.intervals[preset.intervals.length - 1].endUtc
    };
    setSelected(virtualItem);

    try {
      const assessment = await checkSectorFatigue(preset.simulatedRef, token, preset.intervals, {
        simulatedItem: { unit: preset.unit, demandWindow: preset.demandWindow }
      });
      setFatigueAssessment(assessment);
      setSuccessMsg(
        `Simulation '${preset.title}' evaluated: ${assessment.hasFatigueSurge ? "SURGE DETECTED (Gate: " + assessment.applicableGate + ")" : "WITHIN THRESHOLD"}.`
      );
    } catch (err: any) {
      setErrorMsg(`Simulation evaluation failed: ${fmtSectorErr(err)}`);
    } finally {
      setAnalyzingFatigue(false);
    }
  };

  const handleSignConsultation = async () => {
    if (!token || !selected || !fatigueAssessment || !consultationSigner.trim()) return;
    setConsultationSaving(true);
    setErrorMsg(null);
    try {
      const saved = await recordSectorConsultation(
        {
          workItemRef: selected.externalRef,
          applicableGate: fatigueAssessment.applicableGate || "CONSULTATION_GATE",
          signerName: consultationSigner.trim(),
          mitigationAction
        },
        `consult-${selected.externalRef}-${crypto.randomUUID()}`,
        token
      );
      setConsultationSigned(true);
      setConsultations((prev) => [saved, ...prev]);
      setSuccessMsg(
        `${ui.consultationSignerLabel} consultation attestation recorded (${saved.id.slice(0, 8)}...) by ${saved.signerName} for action '${saved.mitigationAction}' and logged to the append-only audit trail.`
      );
    } catch (err: unknown) {
      setErrorMsg(`Failed to persist consultation attestation: ${fmtSectorErr(err)}`);
    } finally {
      setConsultationSaving(false);
    }
  };

  const handleMapItem = async () => {
    if (!selected || !token) return;
    setMappingLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const activePackDecoys = ui.decoyFields.filter((d) => injected[d.field]);
    const crossSectorDecoys = CROSS_SECTOR_DECOY_CATALOG.filter((d) => injected[d.field]);
    const allActiveDecoys = [...activePackDecoys, ...crossSectorDecoys];
    const expectsRefusal = allActiveDecoys.length > 0;
    try {
      const payload: any = { ...selected };
      for (const d of allActiveDecoys) payload[d.field] = d.value;

      const res = await mapSectorWorkItem(payload, token);
      setMappingResult(res);
      setBoundaryRejectionResult(null);
      if (expectsRefusal) {
        setErrorMsg("Constitutional warning: injected decoy fields were not rejected by the boundary validator.");
      } else {
        setSuccessMsg(`${vocab.workItem} successfully validated and mapped to domain-neutral WORK_ITEM representation.`);
      }
    } catch (err: unknown) {
      setMappingResult(null);
      if (expectsRefusal && err instanceof ApiError && (err.status === 400 || err.code === "VALIDATION")) {
        setBoundaryRejectionResult(`Expected HTTP ${err.status} ${err.code}: ${fmtSectorErr(err)}`);
      } else {
        setBoundaryRejectionResult(null);
        setErrorMsg(`Boundary mapping failed: ${fmtSectorErr(err)}`);
      }
    } finally {
      setMappingLoading(false);
    }
  };

  const filteredItems = filterUnit === "ALL" ? items : items.filter((i) => i.unit === filterUnit);

  return (
    <div className="tab-pane active ds-stack" id="sector-pack-tab">
      {sectorProfile?.packPaused && (
        <div className="callout-alert" role="alert">
          <strong>Sector pack paused.</strong> Operations paused the {sectorProfile.packKey} pack with its emergency kill switch.
          Work items, rules and regulatory notices are unavailable until it is restored. Core hazard and control work is unaffected.
        </div>
      )}

      <Card>
        <PageHeader
          headingLevel="h2"
          title={packActive ? ui.heading : "Policy & Sector Governance"}
          description={
            packActive
              ? ui.subtitle
              : "Effective-dated jurisdiction policy resolution, commercial entitlement separation, and sector pack configuration."
          }
          badge={
            <div className="ds-toolbar-row">
              {packActive ? (
                ui.badges.map((b, i) => (
                  <Badge key={b} tone={(["aubergine", "neutral", "success"] as const)[i % 3]}>
                    {b}
                  </Badge>
                ))
              ) : (
                <>
                  <Badge tone="aubergine">SECTOR-NEUTRAL CORE</Badge>
                  <Badge tone="success">DUAL-GATE ENFORCED</Badge>
                </>
              )}
            </div>
          }
        />

        <div className="ds-kpi-grid" style={{ marginTop: "1rem" }}>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Active Pack</span>
            <span className="ds-kpi-value">{sectorProfile?.displayName || "Generic Work-Design Baseline"}</span>
            <span className="ds-kpi-meta monospace">{sectorProfile?.packKey || "generic-work-design"}</span>
          </div>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Commercial Entitlement Gate</span>
            <span className="ds-kpi-value">
              {entitlements?.entitlements?.plan || entitlements?.entitlements?.tier || "STANDARD_PILOT"}
            </span>
            <span className="ds-kpi-meta">
              {entitlements?.entitlements?.features
                ? `${entitlements.entitlements.features.length} enabled features (rights/evidence never suspended)`
                : "Essential lifecycle protected"}
            </span>
          </div>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Jurisdiction / Policy Gate</span>
            <span className="ds-kpi-value">
              {policyRes
                ? policyRes.policy?.ambiguous
                  ? "AMBIGUOUS (FAIL-CLOSED)"
                  : `${(policyRes.policy?.applied ?? policyRes.appliedPacks ?? []).length} Active Pack(s)`
                : "Effective-Dated"}
            </span>
            <span className="ds-kpi-meta">
              {(policyRes?.policy?.applied ?? policyRes?.appliedPacks ?? []).length > 0
                ? (policyRes?.policy?.applied ?? policyRes?.appliedPacks ?? [])
                    .map((p) => `${p.packKey}@v${p.version}`)
                    .join(", ")
                : "Bound per tenant decision envelope"}
            </span>
          </div>
          <div className="ds-kpi-card">
            <span className="ds-kpi-label">Non-Overrideable Floor</span>
            <span className="ds-kpi-value">n &ge; 10 Contributors</span>
            <span className="ds-kpi-meta">No pack can lower privacy or expand AI authority</span>
          </div>
        </div>
      </Card>

      {!token && <StateView state={{ kind: "unauthorized" }} />}

      {onSectorProfileChange && sectorProfile && (
        <SectorPackSelector
          token={token}
          sectorProfile={sectorProfile}
          onChanged={onSectorProfileChange}
        />
      )}

      {!packActive ? (
        <Card
          title="Sector-Neutral Baseline & Non-Overrideable Invariants"
          subtitle="This workspace operates on the neutral core vocabulary without sector-specific overlays."
        >
          <div className="ds-detail-dl">
            <div>
              <dt className="ds-detail-dt">Unit Term</dt>
              <dd className="ds-detail-dd">{vocab.unit}</dd>
            </div>
            <div>
              <dt className="ds-detail-dt">Work-Item Term</dt>
              <dd className="ds-detail-dd">{vocab.workItem}</dd>
            </div>
            <div>
              <dt className="ds-detail-dt">Demand Window Term</dt>
              <dd className="ds-detail-dd">{vocab.demandWindow}</dd>
            </div>
            <div>
              <dt className="ds-detail-dt">Two-Plane Boundary</dt>
              <dd className="ds-detail-dd">Plane B outcomes cannot alter or close Plane A obligations</dd>
            </div>
          </div>
        </Card>
      ) : (
        <>
          {loading && items.length === 0 && <StateView state={{ kind: "loading" }} />}

          {errorMsg && (
            <div className="feedback-alert alert-error" role="alert">
              <div className="feedback-title">Error</div>
              <p>{errorMsg}</p>
            </div>
          )}

          {successMsg && (
            <div className="feedback-alert alert-success" role="status">
              <div className="feedback-title">Success</div>
              <p>{successMsg}</p>
            </div>
          )}

          <div className="constitutional-guard-banner" style={{ display: "flex", alignItems: "flex-start", gap: "0.6rem" }}>
            <ScaleIcon size={18} />
            <div>
              <strong>{ui.boundaryTitle}:</strong>
              <p style={{ margin: "0.2rem 0 0" }}>{ui.boundaryText}</p>
            </div>
          </div>

          <div className="tab-grid ds-split-two">
            {/* Left column: work item explorer & interactive multi-sector simulation lab */}
            <div className="ds-stack">
              <Card
                title={ui.listTitle}
                actions={
                  <div className="ds-toolbar-row">
                    {unitOptions.length > 0 && (
                      <select
                        className="header-select header-select--role"
                        value={filterUnit}
                        onChange={(e) => setFilterUnit(e.target.value)}
                        aria-label={ui.unitFilterLabel}
                      >
                        <option value="ALL">{ui.allUnitsLabel}</option>
                        {unitOptions.map((u) => (
                          <option key={u} value={u}>{labelFor(u, ui.unitLabels)}</option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={loadItems}
                      disabled={loading}
                    >
                      <RefreshCwIcon size={14} />
                      <span>{loading ? "Refreshing..." : "Refresh"}</span>
                    </button>
                  </div>
                }
              >
                {loading && items.length === 0 ? (
                  <p className="text-sm text-muted">Loading active {workItemsLower} for {currentTenant.name}...</p>
                ) : filteredItems.length === 0 ? (
                  <p className="text-sm text-muted">No {workItemsLower} found matching the current {vocab.unit.toLowerCase()} filter.</p>
                ) : (
                  <div className="work-item-list" style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                    {filteredItems.map((m) => {
                      const isSelected = selected?.externalRef === m.externalRef;
                      const isHighStakes = highDemand.includes(m.demandWindow);
                      return (
                        <div
                          key={m.externalRef}
                          className={`work-item-card ${isSelected ? "selected" : ""}`}
                          style={{
                            padding: "1rem",
                            border: isSelected ? "2px solid var(--ds-aubergine-900)" : "1px solid var(--ds-ivory-200)",
                            borderLeft: isSelected ? "4px solid var(--ds-coral-marker)" : undefined,
                            borderRadius: "8px",
                            backgroundColor: isSelected ? "var(--ds-aubergine-50)" : "#FFFFFF"
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "0.5rem", gap: "0.5rem" }}>
                            <div>
                              <span className="monospace" style={{ fontWeight: 700, color: "var(--ds-aubergine-900)" }}>{m.externalRef}</span>
                              <h4 style={{ margin: "0.2rem 0 0 0", fontSize: "0.98rem", color: "var(--ds-ink-900)" }}>{m.title}</h4>
                            </div>
                            <Badge tone={isHighStakes ? "danger" : "neutral"}>
                              {m.demandWindow.replace(/_/g, " ")}
                            </Badge>
                          </div>

                          <div style={{ display: "flex", gap: "1rem", fontSize: "0.82rem", color: "var(--ds-ink-600)", flexWrap: "wrap" }}>
                            <span><strong>{vocab.unit}:</strong> {labelFor(m.unit, ui.unitLabels)}</span>
                            {m.jurisdiction && <span><strong>Jurisdiction:</strong> {m.jurisdiction}</span>}
                          </div>

                          <div style={{ marginTop: "0.65rem", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                            <span style={{ fontSize: "0.78rem", color: "var(--ds-ink-600)" }}>
                              Window: {m.activeWindowStart.slice(0, 10)} to {m.activeWindowEnd.slice(0, 10)}
                            </span>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => handleAnalyzeFatigue(m)}
                            >
                              <ActivityIcon size={14} />
                              <span>{ui.fatigueButtonLabel}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>

              {/* Interactive Multi-Sector Work-Pattern Simulation Console */}
              <div className="ds-card" data-testid="sector-simulation-console">
                <div className="ds-card-header">
                  <h3 className="ds-card-title">Interactive Sector Work-Pattern Simulator</h3>
                  <Badge tone="neutral">Multi-Sector Simulation Lab</Badge>
                </div>
                <p style={{ fontSize: "0.85rem", color: "var(--ds-ink-600)", marginBottom: "0.85rem" }}>
                  Test and verify industry-specific shift rotas, on-call schedules, and surge windows in real time.
                  Proves deterministic multi-rule evaluation without individual scoring or PII/PHI leakage.
                </p>

                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginBottom: "0.85rem", alignItems: "center" }}>
                  {sectorProfile && SIMULATION_PRESETS[sectorProfile.sectorKey] ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      data-testid={`sim-preset-${sectorProfile.sectorKey.toLowerCase()}`}
                      onClick={() => runSimulationPreset(sectorProfile.sectorKey)}
                      disabled={analyzingFatigue}
                    >
                      <ActivityIcon size={14} />
                      <span>{SIMULATION_PRESETS[sectorProfile.sectorKey].badge}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      data-testid="sim-preset-active-sector"
                      onClick={() => sectorProfile && runSimulationPreset(sectorProfile.sectorKey)}
                      disabled={analyzingFatigue}
                    >
                      <ActivityIcon size={14} />
                      <span>Simulate {vocab.workItem} Shift Pattern</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    data-testid="sim-toggle-all-presets"
                    onClick={() => setShowAllPresets((prev) => !prev)}
                  >
                    {showAllPresets ? "Hide Cross-Sector Presets" : "Explore Cross-Sector Presets"}
                  </button>

                  {showAllPresets &&
                    Object.keys(SIMULATION_PRESETS)
                      .filter((k) => k !== sectorProfile?.sectorKey)
                      .map((key) => {
                        const p = SIMULATION_PRESETS[key];
                        const isActive = simulatedScenario?.sectorKey === p.sectorKey;
                        return (
                          <button
                            key={key}
                            type="button"
                            className={`btn btn-sm ${isActive ? "btn-primary" : "btn-secondary"}`}
                            data-testid={`sim-preset-${key.toLowerCase()}`}
                            onClick={() => runSimulationPreset(key)}
                            disabled={analyzingFatigue}
                          >
                            {p.badge}
                          </button>
                        );
                      })}
                </div>

                {simulatedScenario && (
                  <div style={{ backgroundColor: "var(--ds-ivory-50)", border: "1px solid var(--ds-ivory-200)", padding: "0.75rem", borderRadius: "8px", fontSize: "0.82rem" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.35rem" }}>
                      <strong style={{ color: "var(--ds-aubergine-900)" }}>Active Scenario: {simulatedScenario.title}</strong>
                      <Badge tone="aubergine">{simulatedScenario.sectorKey}</Badge>
                    </div>
                    <p style={{ margin: "0 0 0.4rem 0", color: "var(--ds-ink-600)" }}>{simulatedScenario.description}</p>
                    <div style={{ display: "flex", gap: "1rem", color: "var(--ds-ink-600)", fontSize: "0.76rem", flexWrap: "wrap" }}>
                      <span>Demand Window: <code>{simulatedScenario.demandWindow}</code></span>
                      <span>Intervals: <code>{simulatedScenario.intervals.length} shift blocks</code></span>
                      <span>Reference: <code>{simulatedScenario.simulatedRef}</code></span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right column: fatigue analyzer, consultation gate and boundary lab */}
            <div className="ds-stack">
              <Card title={ui.fatigueCardTitle}>
                {!selected ? (
                  <p className="text-sm text-muted">
                    Select a {vocab.workItem.toLowerCase()} on the left to evaluate fatigue and {vocab.demandWindow.toLowerCase()} thresholds.
                  </p>
                ) : analyzingFatigue ? (
                  <p className="text-sm text-muted">
                    Evaluating work cadence intervals against the {sectorProfile?.displayName ?? "sector"} thresholds...
                  </p>
                ) : fatigueAssessment ? (
                  <div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "1rem", gap: "0.5rem", flexWrap: "wrap" }}>
                      <div>
                        <span style={{ fontSize: "0.8rem", color: "var(--ds-ink-600)" }}>{vocab.workItem}:</span>
                        <strong style={{ display: "block", color: "var(--ds-aubergine-900)" }}>{fatigueAssessment.workItemId}</strong>
                      </div>
                      <div>
                        {fatigueAssessment.hasFatigueSurge ? (
                          <Badge tone="danger">
                            <AlertTriangleIcon size={13} />
                            <span>{ui.surgeBadge}</span>
                          </Badge>
                        ) : (
                          <Badge tone="success">
                            <CheckCircle2Icon size={13} />
                            <span>{ui.compliantBadge}</span>
                          </Badge>
                        )}
                      </div>
                    </div>

                    {fatigueAssessment.intervalsSource === "SYNTHETIC_DEFAULT" && (
                      <p role="note" style={{ fontSize: "0.8rem", color: "#7C3806", margin: "0 0 0.5rem" }}>
                        Sample result: no work sessions were supplied, so this check ran on built-in sample evenings, not recorded activity.
                      </p>
                    )}

                    <div
                      className="stat-card"
                      style={{
                        padding: "1rem",
                        backgroundColor: fatigueAssessment.hasFatigueSurge ? "var(--danger-bg)" : "var(--ds-ivory-50)",
                        border: "1px solid var(--ds-ivory-200)",
                        borderRadius: "8px",
                        marginBottom: "1rem"
                      }}
                    >
                      <div style={{ fontSize: "0.82rem", color: "var(--ds-ink-600)", marginBottom: "0.25rem" }}>
                        Consecutive Late-Night Sessions:
                      </div>
                      <div style={{ fontSize: "1.65rem", fontWeight: 700, color: fatigueAssessment.hasFatigueSurge ? "var(--danger)" : "var(--ds-aubergine-900)" }}>
                        {fatigueAssessment.consecutiveLateNightsCount} Nights
                      </div>
                      <p style={{ margin: "0.35rem 0 0 0", fontSize: "0.8rem", color: "var(--ds-ink-600)" }}>{ui.thresholdNote}</p>
                    </div>

                    <div style={{ marginBottom: "0.85rem" }}>
                      <strong style={{ fontSize: "0.82rem", display: "block", marginBottom: "0.2rem" }}>Statutory Authority:</strong>
                      <div className="monospace" style={{ fontSize: "0.84rem", color: "var(--ds-aubergine-900)" }}>
                        {fatigueAssessment.statutoryReference}
                      </div>
                    </div>

                    <div style={{ marginBottom: "1rem" }}>
                      <strong style={{ fontSize: "0.82rem", display: "block", marginBottom: "0.25rem" }}>Regulatory Notice:</strong>
                      <div style={{ fontSize: "0.84rem", padding: "0.75rem", backgroundColor: "var(--ds-ivory-50)", border: "1px solid var(--ds-ivory-200)", borderRadius: "6px", lineHeight: "1.45" }}>
                        {fatigueAssessment.regulatoryNotice}
                      </div>
                    </div>

                    {fatigueAssessment.ruleFindings && fatigueAssessment.ruleFindings.length > 0 && (
                      <div style={{ marginBottom: "1rem" }} data-testid="sector-rule-findings">
                        <strong style={{ fontSize: "0.84rem", display: "block", marginBottom: "0.4rem" }}>
                          Cohort Rule Breakdown ({fatigueAssessment.ruleFindings.length} rules evaluated):
                        </strong>
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                          {fatigueAssessment.ruleFindings.map((rf) => (
                            <div
                              key={rf.ruleId}
                              style={{
                                padding: "0.55rem 0.7rem",
                                borderRadius: "6px",
                                border: rf.triggered ? "1px solid #F2BABA" : "1px solid var(--ds-ivory-200)",
                                backgroundColor: rf.triggered ? "var(--danger-bg)" : "var(--ds-ivory-50)",
                                fontSize: "0.8rem"
                              }}
                            >
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                                <strong>{rf.title}</strong>
                                <Badge tone={rf.triggered ? "danger" : "neutral"}>
                                  {rf.triggered ? `TRIGGERED (${rf.requiredGate})` : "WITHIN THRESHOLD"}
                                </Badge>
                              </div>
                              <div style={{ color: "var(--ds-ink-600)", marginTop: "0.2rem" }}>
                                Observed: <code>{rf.observedValue}</code> / Limit: <code>{rf.thresholdValue}</code> ({rf.unit.replace(/_/g, " ")}) &bull; Citation:{" "}
                                <code>{rf.citationStatus === "APPROVED" ? "APPROVED" : "PREVIEW — PENDING POLICY REVIEW"}</code>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {fatigueAssessment.jurisdictionOverlay && (
                      <div
                        style={{
                          marginBottom: "1rem",
                          fontSize: "0.8rem",
                          padding: "0.6rem 0.75rem",
                          backgroundColor: "var(--ds-ivory-50)",
                          borderRadius: "6px",
                          border: "1px solid var(--ds-ivory-200)"
                        }}
                        data-testid="sector-jurisdiction-overlay"
                      >
                        <strong>Jurisdiction Overlay:</strong>{" "}
                        <code>{fatigueAssessment.jurisdictionOverlay.overlayKey ?? "UNBOUND"}</code>{" "}
                        ({fatigueAssessment.jurisdictionOverlay.overlayStatus ?? "UNBOUND"}) &bull;{" "}
                        <span>{fatigueAssessment.jurisdictionOverlay.retentionNote}</span>
                      </div>
                    )}

                    {fatigueAssessment.hasFatigueSurge && (
                      <div style={{ borderTop: "1px solid var(--ds-ivory-200)", paddingTop: "1rem", marginTop: "1rem" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", margin: "0 0 0.5rem 0" }}>
                          <h4 style={{ margin: 0, fontSize: "0.95rem", color: "var(--ds-aubergine-900)" }}>{ui.consultationTitle}</h4>
                          <Badge tone="success">Audited &amp; Persisted</Badge>
                        </div>
                        <p style={{ fontSize: "0.82rem", color: "var(--ds-ink-600)", marginBottom: "0.5rem" }}>
                          Record workload mitigation sign-off by the {ui.consultationSignerLabel.toLowerCase()}. Persisted under tenant Forced RLS with append-only audit logging.
                        </p>
                        <p role="note" style={{ fontSize: "0.78rem", color: "var(--ds-ink-800)", backgroundColor: "var(--ds-ivory-100)", borderLeft: "3px solid var(--ds-aubergine-900)", padding: "0.45rem 0.65rem", margin: "0 0 0.75rem 0" }}>
                          <strong>Not professional advice:</strong> {CONSULTATION_DISCLAIMER}
                        </p>

                        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginBottom: "0.75rem" }}>
                          <label htmlFor="sector-consultation-signer" style={{ fontSize: "0.8rem", fontWeight: 600 }}>
                            {ui.consultationSignerLabel}:
                          </label>
                          <input
                            id="sector-consultation-signer"
                            type="text"
                            className="form-input"
                            placeholder={`Name of ${ui.consultationSignerLabel.toLowerCase()}`}
                            value={consultationSigner}
                            onChange={(e) => setConsultationSigner(e.target.value)}
                          />

                          <label htmlFor="sector-mitigation-action" style={{ fontSize: "0.8rem", fontWeight: 600 }}>
                            Workload Action:
                          </label>
                          <select
                            id="sector-mitigation-action"
                            className="form-input"
                            value={mitigationAction}
                            onChange={(e) => setMitigationAction(e.target.value)}
                          >
                            {ui.consultationActions.map((a) => (
                              <option key={a.value} value={a.value}>{a.label}</option>
                            ))}
                          </select>
                        </div>

                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ width: "100%" }}
                          disabled={consultationSaving || consultationSigned || consultationSigner.trim().length === 0}
                          onClick={() => void handleSignConsultation()}
                        >
                          <CheckCircle2Icon size={15} />
                          <span>
                            {consultationSaving
                              ? "Recording Attestation..."
                              : consultationSigned
                                ? "Consultation Attestation Recorded"
                                : `Sign & Record ${ui.consultationSignerLabel} Consultation Gate`}
                          </span>
                        </button>

                        {consultations.length > 0 && (
                          <div style={{ marginTop: "0.85rem", fontSize: "0.8rem" }}>
                            <strong>Recorded Consultations ({consultations.length}):</strong>
                            <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem", display: "grid", gap: "0.25rem" }}>
                              {consultations.slice(0, 5).map((c) => (
                                <li key={c.id}>
                                  <code>{c.workItemRef}</code> — {c.signerName} ({c.mitigationAction})
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => handleAnalyzeFatigue(selected)}
                  >
                    <ActivityIcon size={15} />
                    <span>Run {ui.fatigueButtonLabel} for {selected.externalRef}</span>
                  </button>
                )}
              </Card>

              {/* Neutral work-item translation and boundary minimization lab */}
              <Card title="Constitutional Translation & Minimization Lab">
                <p style={{ fontSize: "0.85rem", color: "var(--ds-ink-600)", marginBottom: "0.85rem" }}>
                  Test transforming sector-specific {vocab.workItem.toLowerCase()} metadata into Abate's domain-neutral <code>WORK_ITEM</code> representation.
                  Verify that prohibited surveillance or confidential fields are blocked at the perimeter.
                </p>

                <div style={{ backgroundColor: "var(--ds-ivory-50)", border: "1px solid var(--ds-ivory-200)", padding: "0.75rem", borderRadius: "8px", marginBottom: "1rem" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem", gap: "0.5rem", flexWrap: "wrap" }}>
                    <strong style={{ fontSize: "0.82rem" }}>Adversarial Decoy Injection (Minimization Gate):</strong>
                    <div style={{ display: "flex", gap: "0.25rem" }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${decoyCategory === "ACTIVE_PACK" ? "btn-primary" : "btn-secondary"}`}
                        onClick={() => setDecoyCategory("ACTIVE_PACK")}
                      >
                        Active Pack
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${decoyCategory === "CROSS_SECTOR" ? "btn-primary" : "btn-secondary"}`}
                        onClick={() => setDecoyCategory("CROSS_SECTOR")}
                      >
                        Cross-Sector Decoys
                      </button>
                    </div>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                    {(decoyCategory === "ACTIVE_PACK" ? ui.decoyFields : CROSS_SECTOR_DECOY_CATALOG).map((d) => (
                      <label key={d.field} htmlFor={`inject-${d.field}-check`} style={{ fontSize: "0.82rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
                        <input
                          id={`inject-${d.field}-check`}
                          type="checkbox"
                          checked={!!injected[d.field]}
                          onChange={(e) => setInjected((prev) => ({ ...prev, [d.field]: e.target.checked }))}
                        />
                        <span>{d.label} (<code>{typeof d.value === "number" ? `${d.field}: ${d.value}` : d.field}</code>)</span>
                        {"category" in d && (
                          <span style={{ marginLeft: "auto" }}>
                            <Badge tone="neutral">{(d as any).category}</Badge>
                          </span>
                        )}
                      </label>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleMapItem}
                  disabled={mappingLoading || !selected}
                  style={{ width: "100%" }}
                >
                  <ShieldCheckIcon size={15} />
                  <span>{mappingLoading ? "Validating & Translating..." : "Execute Translation & Boundary Gate"}</span>
                </button>

                {boundaryRejectionResult && (
                  <div className="feedback-alert alert-error" style={{ marginTop: "1rem" }}>
                    <div className="feedback-title">Constitutional Boundary Defended</div>
                    <p style={{ fontSize: "0.82rem", margin: 0 }}>{boundaryRejectionResult}</p>
                  </div>
                )}

                {mappingResult && (
                  <div style={{ marginTop: "1rem", backgroundColor: "var(--ds-aubergine-50)", border: "1px solid var(--ds-aubergine-100)", padding: "0.75rem", borderRadius: "8px" }}>
                    <div style={{ fontSize: "0.82rem", fontWeight: 700, color: "var(--ds-aubergine-900)", marginBottom: "0.35rem" }}>
                      Mapped Neutral Representation (Zero Confidential Leak):
                    </div>
                    <pre style={{ margin: 0, fontSize: "0.75rem", backgroundColor: "#FFFFFF", padding: "0.5rem", borderRadius: "6px", overflowX: "auto" }}>
                      {JSON.stringify(mappingResult.neutralWorkItem ?? mappingResult.workItem, null, 2)}
                    </pre>
                  </div>
                )}
              </Card>

              {sectorProfile?.rules && sectorProfile.rules.length > 0 && (
                <div className="ds-card" data-testid="sector-declared-rules-card">
                  <div className="ds-card-header">
                    <h3 className="ds-card-title">Active Sector Cohort Rules</h3>
                    {sectorProfile.packStatus && sectorProfile.packStatus !== "LAUNCHED" && (
                      <Badge tone="neutral">{sectorProfile.packStatus} — Pending Policy Review</Badge>
                    )}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
                    {sectorProfile.rules.map((r) => (
                      <div key={r.ruleId} style={{ padding: "0.65rem 0.75rem", border: "1px solid var(--ds-ivory-200)", borderRadius: "6px", fontSize: "0.8rem" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "center" }}>
                          <strong>{r.title}</strong>
                          <Badge tone="neutral">{r.type.replace(/_/g, " ")}</Badge>
                        </div>
                        <p style={{ margin: "0.25rem 0 0 0", color: "var(--ds-ink-600)" }}>{r.rationale}</p>
                        <div style={{ marginTop: "0.25rem", color: "var(--ds-ink-600)", fontSize: "0.74rem" }}>
                          Gate: <code>{r.requiredGate}</code> &bull; Status: <code>{r.citationStatus}</code>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
