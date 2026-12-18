// frontend/src/components/Tabs/operations/OperationsDossierPanel.tsx
// Stage 10, Screen 52/56 — Release Evidence Dossier Gates (P0 = 0 Check).

export interface OperationsDossierPanelProps {
  dossier: any;
  formatDate: (iso: string | null) => string;
}

export function OperationsDossierPanel({ dossier, formatDate }: OperationsDossierPanelProps) {
  const suites: Array<{ status?: string; failed?: number }> = Array.isArray(dossier?.testSuites) ? dossier.testSuites : [];
  const suitesOk = suites.length > 0 && suites.every((s) => s.status === "PASS" && Number(s.failed ?? 0) === 0);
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
            <strong>Signed At:</strong> {formatDate(dossier.signOff.signedAt)}
            {dossier.signOff.expiresAt ? ` · Expires: ${formatDate(dossier.signOff.expiresAt)}` : ""}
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
              <th scope="col">Gate Name</th>
              <th scope="col">Verification Scope</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {gateRows.map((g) => (
              <tr key={g.name}>
                <td><strong>{g.name}</strong></td>
                <td>{g.scope}</td>
                <td>
                  <span className={`badge ${g.status === "REJECTED (NO_GO)" ? "badge-danger" : g.status === "PASSED" || g.status === "RATIFIED" || g.status === "READY" ? "badge-success" : "badge-warning"}`}>
                    {g.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
