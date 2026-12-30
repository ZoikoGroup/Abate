// frontend/src/components/CohortResult.tsx
// Phase 3 Step 5.1: Typed Cohort Result component rendering RELEASED / STALE / UNAVAILABLE
// without ever exposing hidden contributor counts or which suppression control fired.
import React from "react";
import type { ReleaseView } from "../api/client";
import { PlaneBadge } from "./PlaneBadge";

export interface CohortResultProps {
  release: ReleaseView;
  onExportCsv?: (releaseId: string) => void;
}

export const CohortResult: React.FC<CohortResultProps> = ({ release, onExportCsv }) => {
  switch (release.status) {
    case "UNAVAILABLE":
      return (
        <section className="ds-card" role="status" aria-label="Result unavailable">
          <h2>Not available</h2>
          <p>
            This result cannot be shown for this selection. Try a broader organizational group or a longer period.
          </p>
        </section>
      );

    case "STALE":
      return (
        <section className="ds-card" role="status" aria-label="Out of date result">
          <h2>Out of date</h2>
          <p>
            A source correction or lifecycle change occurred after <strong>{release.asOf}</strong> (reason:{" "}
            <code>{release.reason}</code>). A superseding result is being prepared.
          </p>
        </section>
      );

    case "RELEASED": {
      const plane = release.plane === "B" ? "B" : "A";
      const headingId = `cohort-result-${release.releaseId}`;
      return (
        <section className="ds-card" aria-labelledby={headingId}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap" }}>
            <h2 id={headingId} style={{ margin: 0 }}>
              {release.metricName}
            </h2>
            <PlaneBadge plane={plane} />
          </div>

          <p style={{ margin: "0.75rem 0 0.25rem", fontSize: "1.5rem", fontWeight: 700 }}>
            <strong>
              {release.value}
              {release.unit === "percent" ? "%" : ` ${release.unit}`}
            </strong>{" "}
            <small style={{ fontSize: "0.85rem", fontWeight: 400 }}>
              {release.periodStart} to {release.periodEnd} (quality: {release.quality})
            </small>
          </p>

          <p className="muted" style={{ fontSize: "0.8rem", margin: "0 0 0.5rem" }}>
            Release ID: <code>{release.releaseId}</code> &middot; Version {release.version}
          </p>

          {release.interpretation && <p>{release.interpretation}</p>}

          <details>
            <summary>What this does not mean</summary>
            <p>{release.limits || "Cohort work-pattern condition. Not an individual score and not a legal threshold."}</p>
          </details>

          {onExportCsv && (
            <div style={{ marginTop: "0.75rem" }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onExportCsv(release.releaseId)}
              >
                Export Released CSV
              </button>
            </div>
          )}
        </section>
      );
    }
  }
}
