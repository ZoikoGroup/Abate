// frontend/src/components/ui/Disclosure.tsx
// Accessible "How this works" / technical details disclosure to keep user-facing copy jargon-free.
import React from "react";

export interface DisclosureProps {
  summary: string;
  defaultOpen?: boolean;
  className?: string;
  children?: React.ReactNode;
}

export function Disclosure({
  summary,
  defaultOpen = false,
  className,
  children
}: DisclosureProps) {
  return (
    <details
      className={`ds-disclosure${className ? ` ${className}` : ""}`}
      open={defaultOpen || undefined}
    >
      <summary className="ds-disclosure-summary">{summary}</summary>
      <div className="ds-disclosure-body">{children}</div>
    </details>
  );
}
