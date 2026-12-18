// frontend/src/components/ui/PageHeader.tsx
import React from "react";
import { Breadcrumbs, type BreadcrumbItem } from "./Breadcrumbs";

export interface PageHeaderProps {
  title: string;
  description?: string;
  breadcrumbs?: BreadcrumbItem[];
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  headingLevel?: "h1" | "h2";
  className?: string;
}

export function PageHeader({
  title,
  description,
  breadcrumbs,
  badge,
  actions,
  headingLevel = "h1",
  className
}: PageHeaderProps) {
  const Heading = headingLevel;
  return (
    <div className={`ds-page-header${className ? ` ${className}` : ""}`}>
      <div className="ds-page-header-copy">
        {breadcrumbs && breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} />}
        <div className="ds-page-title-row">
          <Heading className="ds-page-title">{title}</Heading>
          {badge}
        </div>
        {description && <p className="ds-page-description">{description}</p>}
      </div>
      {actions && <div className="ds-page-actions">{actions}</div>}
    </div>
  );
}
