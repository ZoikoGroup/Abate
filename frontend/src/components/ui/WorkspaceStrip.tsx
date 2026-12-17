// frontend/src/components/ui/WorkspaceStrip.tsx
// Accessible breadcrumb trail + server-driven quick-jump navigation search.
// Strictly filters destinations against GET /api/v2/me allowedNav (fail-closed).
import { useMemo, useState } from "react";
import type { SidebarTabKey } from "../Sidebar";
import { Breadcrumbs, type BreadcrumbItem } from "./Breadcrumbs";
import { SearchInput } from "./SearchInput";

interface TabMeta {
  tab: SidebarTabKey;
  navKey: string;
  group: "Workspace" | "Administration";
  label: string;
  keywords: string;
}

const TAB_CATALOG: readonly TabMeta[] = [
  { tab: "dashboard", navKey: "DASHBOARD", group: "Workspace", label: "Overview", keywords: "dashboard home summary" },
  { tab: "organizations", navKey: "ORGANIZATIONS", group: "Workspace", label: "Organizations", keywords: "org teams units hierarchy" },
  { tab: "ingestion", navKey: "INGESTION", group: "Workspace", label: "Connections & Work Ledger", keywords: "connectors sync receipts facts ingestion" },
  { tab: "analytics", navKey: "COHORT_ANALYTICS", group: "Workspace", label: "Analytics & Privacy Release", keywords: "metrics cohort release privacy csv" },
  { tab: "hazards", navKey: "HAZARD_CONTROL", group: "Workspace", label: "Hazards & Controls", keywords: "risk causes approval verification intervention" },
  { tab: "verifier", navKey: "VERIFIER", group: "Workspace", label: "Evidence & Verifier", keywords: "merkle package hash audit verifier" },
  { tab: "ai", navKey: "BOUNDED_AI", group: "Workspace", label: "AI Assistant", keywords: "bounded ai proposals actions kill switch" },
  { tab: "outcomes", navKey: "OUTCOMES", group: "Workspace", label: "Outcomes & AI Change", keywords: "plane b work design assessment" },
  { tab: "sector", navKey: "SECTOR_PACK", group: "Workspace", label: "Policy & Sector", keywords: "sector pack consultation" },
  { tab: "tenant_admin", navKey: "TENANT_ADMIN", group: "Administration", label: "Tenant Administration", keywords: "users roles invites onboarding usage sessions offboarding" },
  { tab: "retention", navKey: "RETENTION", group: "Administration", label: "Data Lifecycle & Holds", keywords: "retention erasure rights requests" },
  { tab: "audit", navKey: "AUDIT", group: "Administration", label: "Audit Log", keywords: "events trail history" },
  { tab: "operations", navKey: "OPS", group: "Administration", label: "Operations & Support", keywords: "slo health jobs alerts dossier diagnostics" },
  { tab: "isolation", navKey: "ISOLATION", group: "Administration", label: "Tenant Isolation", keywords: "rls security boundary" },
  { tab: "outbox", navKey: "OUTBOX", group: "Administration", label: "Transactional Outbox", keywords: "worker queue events drain" },
  { tab: "constitutional", navKey: "CONSTITUTIONAL", group: "Administration", label: "System Invariants", keywords: "invariants contract" },
  { tab: "help", navKey: "HELP_DOCS", group: "Administration", label: "Help & API Reference", keywords: "glossary docs openapi never collect" }
];

export interface WorkspaceStripProps {
  activeTab: SidebarTabKey;
  allowedNav: string[] | null;
  devTokenEnabled: boolean;
  sectorPackActive: boolean;
  sectorLabel?: string;
  tenantName?: string;
  onSelectTab: (tab: SidebarTabKey) => void;
}

export function WorkspaceStrip({
  activeTab,
  allowedNav,
  devTokenEnabled,
  sectorPackActive,
  sectorLabel,
  tenantName,
  onSelectTab
}: WorkspaceStripProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const allowedEntries = useMemo(() => {
    if (!allowedNav || allowedNav.length === 0) return [];
    return TAB_CATALOG.filter((entry) => {
      if ((entry.tab === "isolation" || entry.tab === "outbox") && !devTokenEnabled) return false;
      if (entry.tab === "sector") {
        return sectorPackActive && allowedNav.includes("SECTOR_PACK");
      }
      return allowedNav.includes(entry.navKey);
    }).map((entry) => (entry.tab === "sector" && sectorLabel ? { ...entry, label: sectorLabel } : entry));
  }, [allowedNav, devTokenEnabled, sectorPackActive, sectorLabel]);

  const currentMeta = allowedEntries.find((e) => e.tab === activeTab) || TAB_CATALOG.find((e) => e.tab === activeTab);
  const canGoHome = allowedEntries.some((e) => e.tab === "dashboard");

  const breadcrumbs: BreadcrumbItem[] = [
    {
      label: tenantName || "Workspace",
      onClick: canGoHome && activeTab !== "dashboard" ? () => onSelectTab("dashboard") : undefined
    }
  ];
  if (currentMeta) {
    breadcrumbs.push({ label: currentMeta.group });
    breadcrumbs.push({ label: currentMeta.label });
  }

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allowedEntries.slice(0, 8);
    return allowedEntries.filter(
      (e) =>
        e.label.toLowerCase().includes(q) ||
        e.group.toLowerCase().includes(q) ||
        e.keywords.includes(q)
    );
  }, [allowedEntries, query]);

  const handleChoose = (tab: SidebarTabKey) => {
    onSelectTab(tab);
    setQuery("");
    setOpen(false);
  };

  return (
    <div className="ds-workspace-strip" data-testid="workspace-strip">
      <Breadcrumbs items={breadcrumbs} />
      {allowedEntries.length > 0 && (
        <div className="ds-quickjump">
          <SearchInput
            id="workspace-quick-jump"
            value={query}
            onChange={(next) => {
              setQuery(next);
              setOpen(true);
            }}
            placeholder="Jump to view..."
            ariaLabel="Jump to workspace view"
            onFocus={() => setOpen(true)}
            onBlur={() => {
              window.setTimeout(() => setOpen(false), 120);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setOpen(false);
                setQuery("");
              } else if (e.key === "Enter" && matches.length > 0) {
                e.preventDefault();
                handleChoose(matches[0].tab);
              }
            }}
          />
          {open && (
            <div className="ds-quickjump-menu" role="listbox" aria-label="Matching views">
              {matches.length === 0 ? (
                <div className="ds-quickjump-empty">No matching views available.</div>
              ) : (
                matches.map((item) => (
                  <button
                    key={item.tab}
                    type="button"
                    role="option"
                    aria-selected={item.tab === activeTab}
                    className="ds-quickjump-item"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleChoose(item.tab)}
                  >
                    <span className="ds-quickjump-item-title">{item.label}</span>
                    <span className="ds-quickjump-item-group">{item.group}</span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
