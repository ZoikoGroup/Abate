// frontend/src/components/ui/MetricChart.tsx
// Lightweight, zero-dependency accessible horizontal bar visualization.
// Never renders numeric values when an item is marked suppressed.

export interface MetricBarItem {
  id: string;
  label: string;
  value: number | null;
  formattedValue?: string;
  tone?: "aubergine" | "coral" | "success" | "warning";
  suppressed?: boolean;
}

export interface MetricBarChartProps {
  ariaLabel: string;
  items: MetricBarItem[];
  maxValue?: number;
}

export function MetricBarChart({ ariaLabel, items, maxValue }: MetricBarChartProps) {
  const numericValues = items
    .filter((i) => !i.suppressed && typeof i.value === "number" && Number.isFinite(i.value))
    .map((i) => i.value as number);
  const ceiling = maxValue && maxValue > 0 ? maxValue : Math.max(...numericValues, 1);

  return (
    <div className="ds-bar-chart" role="img" aria-label={ariaLabel}>
      {items.map((item) => {
        const isSuppressed = Boolean(item.suppressed || item.value === null || !Number.isFinite(item.value));
        const pct = isSuppressed ? 0 : Math.max(0, Math.min(100, ((item.value as number) / ceiling) * 100));
        const fillClass =
          item.tone && item.tone !== "aubergine" ? `ds-bar-fill ds-bar-fill--${item.tone}` : "ds-bar-fill";
        return (
          <div key={item.id} className="ds-bar-row">
            <span className="ds-bar-label" title={item.label}>
              {item.label}
            </span>
            <div className="ds-bar-track" aria-hidden="true">
              <div className={fillClass} style={{ width: `${pct.toFixed(1)}%` }} />
            </div>
            <span className="ds-bar-value">
              {isSuppressed ? "UNAVAILABLE" : item.formattedValue ?? String(item.value)}
            </span>
          </div>
        );
      })}
    </div>
  );
}
