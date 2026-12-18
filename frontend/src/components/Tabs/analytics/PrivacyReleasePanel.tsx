// frontend/src/components/Tabs/analytics/PrivacyReleasePanel.tsx
// Stage 5, Screen 17 — Privacy Release Lookup & Disclosure Controls.
import { useState } from "react";
import type { ReleaseView } from "../../../api/client";
import { Badge, Card, StateView } from "../../ui";
import { CohortResult } from "../../CohortResult";

export interface PrivacyReleasePanelProps {
  onLookupRelease: (releaseId: string) => Promise<void>;
  activeRelease: ReleaseView | null;
  onExportCsv: () => void | Promise<void>;
  loading: boolean;
}

export function PrivacyReleasePanel({
  onLookupRelease,
  activeRelease,
  onExportCsv,
  loading
}: PrivacyReleasePanelProps) {
  const [releaseIdInput, setReleaseIdInput] = useState("");

  return (
    <div className="ds-stack">
      <Card
        title="Disclosure-Control Policy (Suppression-Only)"
        subtitle="Abate enforces deterministic disclosure controls with cross-request accounting and never claims unapproved noise mechanisms."
        actions={<Badge tone="aubergine">No Count Leakage</Badge>}
      >
        <ul className="ds-chip-list">
          <li><Badge tone="neutral">Contributor floor: n ≥ 10</Badge></li>
          <li><Badge tone="neutral">CLASS_B min window: 28 days</Badge></li>
          <li><Badge tone="neutral">Symmetric difference: ≥ 5</Badge></li>
          <li><Badge tone="neutral">Parent/child residual: ≥ 5</Badge></li>
          <li><Badge tone="neutral">Serialized via pg_advisory_xact_lock</Badge></li>
        </ul>
      </Card>

      <Card
        title="Inspect Release by ID"
        subtitle="Fetch an existing privacy-gated artifact via GET /api/v2/releases/{id}."
      >
        <form
          className="ds-toolbar-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (releaseIdInput.trim()) void onLookupRelease(releaseIdInput.trim());
          }}
        >
          <label htmlFor="lookup-release-id" className="sr-only">Release ID</label>
          <input
            id="lookup-release-id"
            type="text"
            className="form-input monospace"
            style={{ flex: "1 1 280px" }}
            value={releaseIdInput}
            onChange={(e) => setReleaseIdInput(e.target.value)}
            placeholder="Enter release UUID..."
            required
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={loading || !releaseIdInput.trim()}>
            {loading ? "Looking up..." : "Lookup Release"}
          </button>
        </form>

        <div style={{ marginTop: "1rem" }}>
          {!activeRelease ? (
            <StateView state={{ kind: "empty", reason: "Enter a release ID above or compile a release on the Analytics tab." }} />
          ) : (
            <CohortResult release={activeRelease} onExportCsv={() => void onExportCsv()} />
          )}
        </div>
      </Card>
    </div>
  );
}
