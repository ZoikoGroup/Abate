// frontend/src/components/Tabs/OnboardingWizardPanel.tsx
// Guided 8-Step Tenant Onboarding Wizard (Save & Resume), Versioned Terms/DPA Acceptance,
// Readiness Checklist, Account Active Sessions, and Offboarding Request panel.

import { useState, useEffect, useCallback, type FormEvent } from "react";
import {
  fetchTenantOnboarding,
  saveTenantOnboarding,
  completeTenantOnboarding,
  fetchLegalDocuments,
  acceptTenantTermsDocument,
  fetchAccountSessions,
  revokeAccountSession,
  fetchTenantOffboardingRequests,
  submitTenantOffboardingRequest,
  ApiError,
  type TenantOnboardingState,
  type LegalDocumentVersion,
  type AccountSessionItem,
  type TenantOffboardingRequestRecord
} from "../../api/client";
import { StateView, type ViewState } from "../StateView";

interface OnboardingWizardPanelProps {
  token: string | null;
  mode: "onboarding" | "account" | "offboarding";
  onSignOut?: () => void;
}

const WIZARD_STEPS = [
  {
    num: 1,
    key: "org_profile",
    title: "1. Organisation Profile",
    desc: "Confirm your root organisation unit name, data residency region, and operating boundaries."
  },
  {
    num: 2,
    key: "sector_vocabulary",
    title: "2. Sector & Vocabulary",
    desc: "Confirm your baseline or launched sector vocabulary pack. Unlaunched preview packs remain disabled."
  },
  {
    num: 3,
    key: "invite_roles",
    title: "3. Invite Team Roles",
    desc: "Invite distinct RISK_OWNER, CONTROL_OWNER, APPROVER, and DPO principals to enforce Separation of Duties."
  },
  {
    num: 4,
    key: "connect_source",
    title: "4. Connect First Source",
    desc: "Review strict data minimization boundaries before activating any time or calendar cadence connector."
  },
  {
    num: 5,
    key: "demand_windows",
    title: "5. Demand Windows",
    desc: "Configure cohort-level scheduled work hours and demand windows (including approved night shifts and DST rules)."
  },
  {
    num: 6,
    key: "notices_checklist",
    title: "6. Notices & Consultation Checklist",
    desc: "Review employee notice and worker-representative consultation readiness template (not legal advice)."
  },
  {
    num: 7,
    key: "retention_placeholders",
    title: "7. Retention & Legal Terms",
    desc: "Acknowledge placeholder retention durations and record tenant acceptance of Terms of Service, DPA, and Privacy Notice."
  },
  {
    num: 8,
    key: "review_activate",
    title: "8. Review & Activate",
    desc: "Confirm all steps and legal acceptances to complete onboarding and unlock connector ingestion."
  }
] as const;

export function OnboardingWizardPanel({ token, mode, onSignOut }: OnboardingWizardPanelProps) {
  const [viewState, setViewState] = useState<ViewState>({ kind: "loading", message: "Loading..." });
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Onboarding + legal state
  const [onboarding, setOnboarding] = useState<TenantOnboardingState | null>(null);
  const [legalDocs, setLegalDocs] = useState<LegalDocumentVersion[]>([]);
  const [legalNotice, setLegalNotice] = useState("");
  const [activeStep, setActiveStep] = useState(1);

  // Account sessions state
  const [accountInfo, setAccountInfo] = useState<{ subject: string; principalId: string; sessions: AccountSessionItem[] } | null>(null);

  // Offboarding state
  const [offboardingItems, setOffboardingItems] = useState<TenantOffboardingRequestRecord[]>([]);
  const [offboardingReason, setOffboardingReason] = useState("");

  const load = useCallback(async (showSpinner = false) => {
    if (!token) {
      setViewState({ kind: "empty", reason: "Sign in to access this workspace section." });
      return;
    }
    if (showSpinner) setViewState({ kind: "loading", message: "Loading workspace data..." });
    try {
      if (mode === "onboarding") {
        const [ob, docs] = await Promise.all([fetchTenantOnboarding(token), fetchLegalDocuments()]);
        setOnboarding(ob);
        setActiveStep(ob.currentStep || 1);
        setLegalDocs(docs.documents || []);
        setLegalNotice(docs.notice || "");
        setViewState({ kind: "ok" });
      } else if (mode === "account") {
        const res = await fetchAccountSessions(token);
        setAccountInfo({ subject: res.subject, principalId: res.principalId, sessions: res.sessions || [] });
        setViewState({ kind: "ok" });
      } else {
        const res = await fetchTenantOffboardingRequests(token);
        setOffboardingItems(res.items || []);
        setViewState({ kind: "ok" });
      }
    } catch (err: unknown) {
      setViewState({
        kind: "failed",
        requestId: err instanceof ApiError ? err.requestId || "unknown" : "client-error",
        message: err instanceof ApiError ? err.message : "Failed to load section."
      });
    }
  }, [token, mode]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!token) {
        await Promise.resolve();
        if (active) setViewState({ kind: "empty", reason: "Sign in to access this workspace section." });
        return;
      }
      try {
        if (mode === "onboarding") {
          const [ob, docs] = await Promise.all([fetchTenantOnboarding(token), fetchLegalDocuments()]);
          if (!active) return;
          setOnboarding(ob);
          setActiveStep(ob.currentStep || 1);
          setLegalDocs(docs.documents || []);
          setLegalNotice(docs.notice || "");
          setViewState({ kind: "ok" });
        } else if (mode === "account") {
          const res = await fetchAccountSessions(token);
          if (!active) return;
          setAccountInfo({ subject: res.subject, principalId: res.principalId, sessions: res.sessions || [] });
          setViewState({ kind: "ok" });
        } else {
          const res = await fetchTenantOffboardingRequests(token);
          if (!active) return;
          setOffboardingItems(res.items || []);
          setViewState({ kind: "ok" });
        }
      } catch (err: unknown) {
        if (!active) return;
        setViewState({
          kind: "failed",
          requestId: err instanceof ApiError ? err.requestId || "unknown" : "client-error",
          message: err instanceof ApiError ? err.message : "Failed to load section."
        });
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [token, mode]);

  const handleToggleStep = async (stepKey: string, nextStepNum: number) => {
    if (!token || !onboarding) return;
    setBusy(true);
    setFeedback(null);
    try {
      const updatedSteps = { ...onboarding.stepsCompleted, [stepKey]: true };
      await saveTenantOnboarding(
        { currentStep: Math.min(8, nextStepNum), stepsCompleted: updatedSteps },
        `ob-save-${crypto.randomUUID()}`,
        token
      );
      setFeedback({ kind: "success", text: `Saved onboarding progress (Step ${nextStepNum}).` });
      await load();
    } catch (err: unknown) {
      setFeedback({
        kind: "error",
        text: err instanceof ApiError ? `${err.message} (Request ID: ${err.requestId})` : "Failed to save onboarding progress."
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptDoc = async (doc: LegalDocumentVersion) => {
    if (!token) return;
    setBusy(true);
    setFeedback(null);
    try {
      await acceptTenantTermsDocument(doc.id, `terms-acc-${crypto.randomUUID()}`, token);
      setFeedback({ kind: "success", text: `Recorded acceptance of ${doc.docType} (${doc.version}).` });
      await load();
    } catch (err: unknown) {
      setFeedback({
        kind: "error",
        text: err instanceof ApiError ? `${err.message} (Request ID: ${err.requestId})` : "Failed to record terms acceptance."
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteOnboarding = async () => {
    if (!token) return;
    setBusy(true);
    setFeedback(null);
    try {
      await completeTenantOnboarding(`ob-complete-${crypto.randomUUID()}`, token);
      setFeedback({ kind: "success", text: "Onboarding completed. Connector ingestion is now unlocked for this tenant." });
      await load();
    } catch (err: unknown) {
      setFeedback({
        kind: "error",
        text: err instanceof ApiError ? `${err.message} (Request ID: ${err.requestId})` : "Could not complete onboarding."
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    if (!token) return;
    setBusy(true);
    setFeedback(null);
    try {
      await revokeAccountSession(sessionId, token);
      setFeedback({ kind: "success", text: `Session ${sessionId.slice(0, 8)}... revoked.` });
      await load();
    } catch (err: unknown) {
      setFeedback({
        kind: "error",
        text: err instanceof ApiError ? `${err.message} (Request ID: ${err.requestId})` : "Failed to revoke session."
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitOffboarding = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await submitTenantOffboardingRequest(offboardingReason.trim(), `offboard-${crypto.randomUUID()}`, token);
      setFeedback({ kind: "success", text: res.message });
      setOffboardingReason("");
      await load();
    } catch (err: unknown) {
      setFeedback({
        kind: "error",
        text: err instanceof ApiError ? `${err.message} (Request ID: ${err.requestId})` : "Failed to submit offboarding request."
      });
    } finally {
      setBusy(false);
    }
  };

  if (mode === "account") {
    return (
      <StateView state={viewState}>
        <div className="ds-card" style={{ display: "grid", gap: "0.9rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <div>
              <h3 style={{ margin: 0, color: "var(--ds-ink-900, #0F172A)" }}>Account &amp; Active Sessions</h3>
              <p style={{ margin: "0.25rem 0 0", fontSize: "0.875rem", color: "#475569" }}>
                Signed in as <code className="monospace">{accountInfo?.subject}</code>
              </p>
            </div>
            {onSignOut && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onSignOut}>
                Sign Out
              </button>
            )}
          </div>

          {feedback && (
            <div className={feedback.kind === "success" ? "success-banner" : "error-banner"} role={feedback.kind === "error" ? "alert" : "status"}>
              {feedback.text}
            </div>
          )}

          {accountInfo && accountInfo.sessions.length === 0 ? (
            <div role="note" style={{ padding: "0.75rem", background: "#FAF9FC", border: "1px solid #E2E8F0", borderRadius: 6, fontSize: "0.875rem" }}>
              No persisted server-side sessions found for this token context.
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>Session ID</th>
                    <th>Role / Auth</th>
                    <th>MFA</th>
                    <th>Created</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(accountInfo?.sessions || []).map((s) => (
                    <tr key={s.id}>
                      <td className="monospace">{s.id.slice(0, 12)}... {s.current ? "(Current)" : ""}</td>
                      <td>{s.role} ({s.authMethod})</td>
                      <td>{s.mfaVerified ? "Verified" : "Unverified"}</td>
                      <td style={{ fontSize: "0.8rem" }}>{s.createdAt.slice(0, 19).replace("T", " ")}</td>
                      <td>{s.revokedAt ? `Revoked (${s.revokedReason || "REVOKED"})` : "ACTIVE"}</td>
                      <td>
                        {!s.revokedAt && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={busy}
                            onClick={() => void handleRevokeSession(s.id)}
                          >
                            Revoke Session
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </StateView>
    );
  }

  if (mode === "offboarding") {
    return (
      <StateView state={viewState}>
        <div className="ds-card" style={{ display: "grid", gap: "1rem" }}>
          <div>
            <h3 style={{ margin: 0, color: "var(--ds-ink-900, #0F172A)" }}>Tenant Offboarding Request</h3>
            <p style={{ margin: "0.25rem 0 0", fontSize: "0.875rem", color: "#475569" }}>
              Offboarding strictly respects active legal holds, retention classes, and cryptographic deletion tombstones. Active legal holds block destructive purge until released.
            </p>
          </div>

          {feedback && (
            <div className={feedback.kind === "success" ? "success-banner" : "error-banner"} role={feedback.kind === "error" ? "alert" : "status"}>
              {feedback.text}
            </div>
          )}

          <form onSubmit={(e) => void handleSubmitOffboarding(e)} style={{ display: "grid", gap: "0.75rem" }}>
            <div>
              <label htmlFor="offboard-reason" className="context-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                Offboarding Reason (mandatory, audited)
              </label>
              <textarea
                id="offboard-reason"
                className="select-control"
                style={{ width: "100%", minHeight: 72 }}
                value={offboardingReason}
                onChange={(e) => setOffboardingReason(e.target.value)}
                placeholder="State business reason for pilot conclusion or tenant decommission"
                minLength={5}
                required
              />
            </div>
            <div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy || offboardingReason.trim().length < 5}>
                {busy ? "Recording Request..." : "Submit Offboarding Request"}
              </button>
            </div>
          </form>

          {offboardingItems.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>Request ID</th>
                    <th>Status</th>
                    <th>Active Legal Holds</th>
                    <th>Reason</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {offboardingItems.map((o) => (
                    <tr key={o.id}>
                      <td className="monospace">{o.id.slice(0, 10)}...</td>
                      <td><span className="badge badge-aubergine">{o.status}</span></td>
                      <td>{o.activeLegalHoldsCount}</td>
                      <td>{o.reason}</td>
                      <td style={{ fontSize: "0.8rem" }}>{o.createdAt.slice(0, 19).replace("T", " ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </StateView>
    );
  }

  // Default mode: Guided 8-Step Onboarding Wizard + Readiness Checklist
  const currentStepDef = WIZARD_STEPS.find((s) => s.num === activeStep) || WIZARD_STEPS[0];
  const acceptedDocTypes = new Set((onboarding?.termsAccepted || []).map((t) => t.docType));

  return (
    <StateView state={viewState}>
      <div style={{ display: "grid", gap: "1rem" }}>
        <div className="ds-card" style={{ display: "grid", gap: "0.85rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <div>
              <span className="badge badge-aubergine">GUIDED TENANT ONBOARDING</span>
              <h3 style={{ margin: "0.35rem 0 0.2rem", color: "var(--ds-ink-900, #0F172A)" }}>
                Pilot Readiness &amp; 8-Step Onboarding Wizard
              </h3>
              <p style={{ margin: 0, fontSize: "0.875rem", color: "#475569" }}>
                Save and resume across all 8 steps. Connector ingestion remains refused until onboarding is completed and all required legal documents are accepted.
              </p>
            </div>
            <span className="badge" style={{ background: onboarding?.ingestionUnlocked ? "#0F766E" : "#92400E", color: "#FFFFFF" }}>
              {onboarding?.ingestionUnlocked ? "INGESTION UNLOCKED" : "INGESTION LOCKED UNTIL COMPLETE"}
            </span>
          </div>

          {feedback && (
            <div className={feedback.kind === "success" ? "success-banner" : "error-banner"} role={feedback.kind === "error" ? "alert" : "status"}>
              {feedback.text}
            </div>
          )}

          {/* Step navigation */}
          <ol aria-label="Onboarding wizard steps" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "0.4rem", listStyle: "none", padding: 0, margin: 0 }}>
            {WIZARD_STEPS.map((st) => {
              const done = Boolean(onboarding?.stepsCompleted?.[st.key]);
              const isCurrent = activeStep === st.num;
              return (
                <li key={st.key}>
                  <button
                    type="button"
                    onClick={() => setActiveStep(st.num)}
                    aria-current={isCurrent ? "step" : undefined}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      padding: "0.5rem 0.6rem",
                      borderRadius: 6,
                      border: isCurrent ? "2px solid var(--ds-coral-600, #2563EB)" : "1px solid var(--ds-ivory-300, #CBD5E1)",
                      background: done ? "#ECFDF5" : isCurrent ? "var(--ds-aubergine-50, #EFF6FF)" : "#FFFFFF",
                      color: "#1E293B",
                      fontSize: "0.78rem",
                      cursor: "pointer"
                    }}
                  >
                    <div style={{ fontWeight: 700 }}>{st.title}</div>
                    <div style={{ fontSize: "0.7rem", color: done ? "#065F46" : "#475569" }}>
                      {done ? "Completed" : isCurrent ? "Current" : "Pending"}
                    </div>
                  </button>
                </li>
              );
            })}
          </ol>

          {/* Active Step Detail Card */}
          <div style={{ padding: "1rem", border: "1px solid var(--ds-ivory-200, #E2E8F0)", borderRadius: 6, background: "var(--ds-ivory-100, #F6F8FB)", display: "grid", gap: "0.75rem" }}>
            <h4 style={{ margin: 0, color: "var(--ds-ink-900, #0F172A)" }}>{currentStepDef.title}</h4>
            <p style={{ margin: 0, fontSize: "0.9rem", color: "#2F343A" }}>{currentStepDef.desc}</p>

            {currentStepDef.key === "connect_source" && (
              <div role="note" style={{ background: "#FFF5F3", borderLeft: "4px solid #A83828", padding: "0.75rem 1rem", borderRadius: 4, fontSize: "0.85rem", color: "#2F343A" }}>
                <strong>What We Never Collect:</strong> Zoiko Abate strictly refuses keystroke logs, mouse tracking, screenshots, webcam feeds, message/email content, meeting titles/attendees, client names, billing rates, or individual employee scores. Any disallowed field is rejected at the ingestion boundary with zero persistence.
              </div>
            )}

            {currentStepDef.key === "notices_checklist" && (
              <div role="note" style={{ background: "#FFFBEB", borderLeft: "4px solid #B45309", padding: "0.75rem 1rem", borderRadius: 4, fontSize: "0.85rem", color: "#2F343A" }}>
                <strong>Template — Not Legal Advice:</strong> Confirm your organization has prepared employee transparency notices, DPIA records, and worker-representative consultations with your own legal counsel and DPO before activating data connectors.
              </div>
            )}

            {currentStepDef.key === "retention_placeholders" && (
              <div style={{ display: "grid", gap: "0.6rem" }}>
                <div role="note" style={{ background: "var(--ds-aubergine-50, #EFF6FF)", borderLeft: "4px solid var(--ds-coral-600, #2563EB)", padding: "0.65rem 0.9rem", borderRadius: 4, fontSize: "0.83rem", color: "var(--ds-ink-800, #1E293B)" }}>
                  {legalNotice || "Draft pending legal review (G-07): acknowledging a placeholder satisfies the pilot workflow test gate only and does not constitute agreement to final legal terms."}
                </div>
                {legalDocs.map((doc) => {
                  const accepted = acceptedDocTypes.has(doc.docType);
                  const statusLabel = doc.status === "PLACEHOLDER_DRAFT" ? "Draft pending legal review" : doc.status;
                  return (
                    <div key={doc.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", padding: "0.65rem 0.85rem", border: "1px solid #CBD5E1", borderRadius: 6, background: "#FFFFFF", flexWrap: "wrap" }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: "0.88rem", color: "var(--ds-ink-900, #0F172A)" }}>
                          {doc.title} <span className="badge badge-aubergine">{statusLabel}</span>
                        </div>
                        <div style={{ fontSize: "0.8rem", color: "#475569" }}>{doc.summary}</div>
                      </div>
                      {accepted ? (
                        <span className="badge" style={{ background: "#0F766E", color: "#FFFFFF" }}>Draft Acknowledged (Pending Legal Review)</span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy}
                          onClick={() => void handleAcceptDoc(doc)}
                        >
                          Acknowledge Draft {doc.docType} (Pending Legal Review)
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {currentStepDef.key === "review_activate" && (
              <div style={{ display: "grid", gap: "0.5rem", fontSize: "0.85rem" }}>
                <div><strong>Remaining Steps:</strong> {onboarding?.missingSteps.length ? onboarding.missingSteps.join(", ") : "None"}</div>
                <div><strong>Missing Legal Documents:</strong> {onboarding?.missingTerms.length ? onboarding.missingTerms.join(", ") : "None"}</div>
              </div>
            )}

            <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void handleToggleStep(currentStepDef.key, Math.min(8, currentStepDef.num + 1))}
              >
                {onboarding?.stepsCompleted?.[currentStepDef.key] ? "Saved — Continue" : "Save Step & Continue"}
              </button>
              {currentStepDef.num === 8 && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy || onboarding?.status === "COMPLETED"}
                  onClick={() => void handleCompleteOnboarding()}
                >
                  {onboarding?.status === "COMPLETED" ? "Onboarding Complete" : "Complete Onboarding & Unlock Ingestion"}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </StateView>
  );
}
