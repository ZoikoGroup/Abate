// frontend/src/components/CorrectionBanner.tsx
// Append-only revision notice banner using unified flat brand tokens.
import React from "react";
import { formatTenantDateTime } from "../utils/datetime";
import { InfoIcon } from "./ui/Icons";

export interface CorrectionBannerProps {
  revisionNumber: number;
  supersededAt: string;
  reason?: string;
  auditRef?: string;
  supersededById?: string | null;
  onViewUpdated?: (id: string) => void;
  onViewHistory?: () => void;
}

export const CorrectionBanner: React.FC<CorrectionBannerProps> = ({
  revisionNumber,
  supersededAt,
  reason,
  auditRef,
  supersededById,
  onViewUpdated,
  onViewHistory
}) => {
  return (
    <div
      role="status"
      aria-label="Correction notice"
      style={{
        background: "var(--ds-ivory-50)",
        border: "1px solid var(--ds-ivory-200)",
        borderLeft: "3px solid var(--ds-coral-marker)",
        padding: "0.875rem 1rem",
        borderRadius: "8px",
        margin: "0.75rem 0",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: "1rem",
        flexWrap: "wrap"
      }}
    >
      <div style={{ fontSize: "0.875rem", color: "var(--ds-ink-800)", lineHeight: 1.5 }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.25rem", flexWrap: "wrap" }}>
          <span className="ds-badge ds-badge--coral">
            <InfoIcon size={12} aria-hidden="true" />
            <span>REVISION #{revisionNumber}</span>
          </span>
          <strong style={{ color: "var(--ds-aubergine-900)" }}>Correction Notice (Append-Only Ledger)</strong>
        </div>
        <div>
          A correction was made after <strong>{formatTenantDateTime(supersededAt)}</strong>. This result may be out of date; prior records remain preserved in the immutable audit log and are never overwritten.
        </div>
        {reason && (
          <div style={{ marginTop: "0.25rem", color: "var(--ds-ink-600)" }}>
            Reason: {reason}
          </div>
        )}
        {auditRef && (
          <div style={{ marginTop: "0.25rem", fontSize: "0.75rem", fontFamily: "var(--font-mono)", color: "var(--ds-ink-600)" }}>
            Audit Reference: {auditRef}
          </div>
        )}
        {supersededById && (
          <div style={{ marginTop: "0.25rem", fontSize: "0.8rem" }}>
            Updated record: <code className="monospace">{supersededById}</code>
          </div>
        )}
      </div>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        {supersededById && onViewUpdated && (
          <button
            type="button"
            className="ds-btn ds-btn--secondary ds-btn--sm"
            onClick={() => onViewUpdated(supersededById)}
          >
            View Updated Result
          </button>
        )}
        {onViewHistory && (
          <button
            type="button"
            className="ds-btn ds-btn--primary ds-btn--sm"
            onClick={onViewHistory}
          >
            View Audit Stream
          </button>
        )}
      </div>
    </div>
  );
};
