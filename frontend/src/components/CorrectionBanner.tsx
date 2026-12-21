// frontend/src/components/CorrectionBanner.tsx
// Zoiko Abate Shared Component - Phase Build Guide Section F.6
import React from "react";
import { formatTenantDateTime } from "../utils/datetime";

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
        background: "linear-gradient(135deg, rgba(226, 109, 90, 0.08) 0%, rgba(141, 154, 150, 0.12) 100%)",
        borderLeft: "4px solid #B84230",
        padding: "0.75rem 1rem",
        borderRadius: "4px",
        margin: "0.75rem 0",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: "1rem",
        flexWrap: "wrap"
      }}
    >
      <div style={{ fontSize: "0.85rem", color: "#2F343A", lineHeight: 1.5 }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.25rem" }}>
          <span
            style={{
              background: "#B84230",
              color: "#FFFFFF",
              fontSize: "0.68rem",
              fontWeight: 700,
              padding: "0.15rem 0.4rem",
              borderRadius: "3px",
              letterSpacing: "0.03em"
            }}
          >
            REVISION #{revisionNumber}
          </span>
          <strong style={{ color: "#2B1B38" }}>Correction Notice (Append-Only Ledger)</strong>
        </div>
        <div>
          A correction was made after <strong>{formatTenantDateTime(supersededAt)}</strong>. This result may be out of date; prior records remain preserved in the immutable audit log and are never overwritten.
        </div>
        {reason && (
          <div style={{ marginTop: "0.25rem", fontStyle: "italic", opacity: 0.9 }}>
            Reason: {reason}
          </div>
        )}
        {auditRef && (
          <div style={{ marginTop: "0.25rem", fontSize: "0.75rem", fontFamily: "monospace", opacity: 0.8 }}>
            Audit Reference: {auditRef}
          </div>
        )}
        {supersededById && (
          <div style={{ marginTop: "0.25rem", fontSize: "0.78rem" }}>
            Updated record: <code className="monospace">{supersededById}</code>
          </div>
        )}
      </div>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        {supersededById && onViewUpdated && (
          <button
            type="button"
            onClick={() => onViewUpdated(supersededById)}
            style={{
              background: "#B84230",
              color: "#FFFFFF",
              border: "none",
              borderRadius: "4px",
              padding: "0.35rem 0.75rem",
              fontSize: "0.75rem",
              fontWeight: 600,
              cursor: "pointer",
              whiteSpace: "nowrap"
            }}
          >
            View Updated Result
          </button>
        )}
        {onViewHistory && (
          <button
            type="button"
            onClick={onViewHistory}
            style={{
              background: "#2B1B38",
              color: "#FFFFFF",
              border: "none",
              borderRadius: "4px",
              padding: "0.35rem 0.75rem",
              fontSize: "0.75rem",
              fontWeight: 600,
              cursor: "pointer",
              whiteSpace: "nowrap"
            }}
          >
            View Audit Stream
          </button>
        )}
      </div>
    </div>
  );
};

