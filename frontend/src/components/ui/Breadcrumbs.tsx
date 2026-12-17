// frontend/src/components/ui/Breadcrumbs.tsx

export interface BreadcrumbItem {
  label: string;
  onClick?: () => void;
}

export interface BreadcrumbsProps {
  items: BreadcrumbItem[];
  className?: string;
}

export function Breadcrumbs({ items, className }: BreadcrumbsProps) {
  if (items.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className={`ds-breadcrumbs${className ? ` ${className}` : ""}`}>
      <ol className="ds-breadcrumbs-list">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <li key={`${item.label}-${idx}`} className="ds-breadcrumbs-item">
              {idx > 0 && (
                <span className="ds-breadcrumbs-sep" aria-hidden="true">
                  /
                </span>
              )}
              {isLast || !item.onClick ? (
                <span className="ds-breadcrumbs-current" aria-current={isLast ? "page" : undefined}>
                  {item.label}
                </span>
              ) : (
                <button type="button" className="ds-breadcrumbs-link" onClick={item.onClick}>
                  {item.label}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
