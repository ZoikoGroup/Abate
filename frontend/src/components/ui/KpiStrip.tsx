// frontend/src/components/ui/KpiStrip.tsx
// Reusable KPI metric strip for workspace and administration headers.
import React from "react";

export interface KpiItem {
  id: string;
  label: string;
  value: React.ReactNode;
  meta?: React.ReactNode;
  planeLabel?: "Risk assurance" | "Work-design outcome";
}

export interface KpiStripProps {
  items: KpiItem[];
  ariaLabel?: string;
  className?: string;
}

export function KpiStrip({ items, ariaLabel = "Key metrics", className }: KpiStripProps) {
  if (items.length === 0) return null;
  return (
    <section
      className={`ds-kpi-strip${className ? ` ${className}` : ""}`}
      aria-label={ariaLabel}
    >
      {items.map((item) => (
        <div key={item.id} className="ds-kpi-card">
          <div className="ds-kpi-top">
            <span className="ds-kpi-label">{item.label}</span>
            {item.planeLabel && (
              <span className="ds-kpi-plane">{item.planeLabel}</span>
            )}
          </div>
          <div className="ds-kpi-value">{item.value}</div>
          {item.meta && <div className="ds-kpi-meta">{item.meta}</div>}
        </div>
      ))}
    </section>
  );
}
