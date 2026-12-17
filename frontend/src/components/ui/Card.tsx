// frontend/src/components/ui/Card.tsx
import React from "react";

export interface CardProps {
  title?: string;
  subtitle?: string;
  actions?: React.ReactNode;
  variant?: "default" | "compact" | "flush";
  accent?: boolean;
  className?: string;
  children?: React.ReactNode;
}

export function Card({
  title,
  subtitle,
  actions,
  variant = "default",
  accent = false,
  className,
  children
}: CardProps) {
  const classes = [
    "ds-card",
    variant === "compact" ? "ds-card--compact" : "",
    variant === "flush" ? "ds-card--flush" : "",
    accent ? "ds-card--accent" : "",
    className || ""
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section className={classes}>
      {(title || subtitle || actions) && (
        <div className="ds-card-header">
          <div>
            {title && <h3 className="ds-card-title">{title}</h3>}
            {subtitle && <p className="ds-card-subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="ds-card-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
