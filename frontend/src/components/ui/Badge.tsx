// frontend/src/components/ui/Badge.tsx
import React from "react";

export type BadgeTone = "neutral" | "aubergine" | "coral" | "success" | "warning" | "danger" | "info";

export interface BadgeProps {
  tone?: BadgeTone;
  children?: React.ReactNode;
  className?: string;
  title?: string;
}

export function Badge({ tone = "neutral", children, className, title }: BadgeProps) {
  return (
    <span className={`ds-badge ds-badge--${tone}${className ? ` ${className}` : ""}`} title={title}>
      {children}
    </span>
  );
}
