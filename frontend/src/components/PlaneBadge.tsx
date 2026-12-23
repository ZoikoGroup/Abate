// frontend/src/components/PlaneBadge.tsx
// Flat, high-contrast plane indicator (text + icon, never color alone).
import React from "react";
import { GitCompareArrowsIcon, ShieldCheckIcon } from "./ui/Icons";

interface PlaneBadgeProps {
  plane: "A" | "B";
  showLabel?: boolean;
}

export const PlaneBadge: React.FC<PlaneBadgeProps> = ({ plane, showLabel = true }) => {
  if (plane === "A") {
    return (
      <span
        className="ds-badge ds-badge--aubergine"
        aria-label="Value plane: Risk assurance"
        title="Risk assurance: authoritative hazard, cause, intervention, verification, and evidence records."
      >
        <ShieldCheckIcon size={13} aria-hidden="true" />
        <span>Risk assurance</span>
        {showLabel && <span className="sr-only"> (Plane A)</span>}
      </span>
    );
  }

  return (
    <span
      className="ds-badge ds-badge--info"
      aria-label="Value plane: Work-design outcome"
      title="Work-design outcome: optional work-design and AI-change metrics that never alter risk assurance controls."
    >
      <GitCompareArrowsIcon size={13} aria-hidden="true" />
      <span>Work-design outcome</span>
      {showLabel && <span className="sr-only"> (Plane B)</span>}
    </span>
  );
};
