// frontend/src/components/ui/WorkspaceStrip.tsx
// Accessible breadcrumb trail + server-driven quick-jump navigation search.
// Strictly filters destinations against GET /api/v2/me allowedNav (fail-closed).
import { useMemo, useState } from "react";
import type { SidebarTabKey } from "../Sidebar";
import { Breadcrumbs, type BreadcrumbItem } from "./Breadcrumbs";
import { SearchInput } from "./SearchInput";

interface TabMeta {
  tab: SidebarTabKey;
  navKeys: readonly string[];
  group: "Workspace" | "Administration";
  label: string;
  keywords: string;
}

const TAB_CATALOG: readonly TabMeta[] = [
  { tab: "dashboard", navKeys: ["DASHBOARD"], group: "Workspace", label: "Overview", keywords: "dashboard home summary overview" },
  { tab: "organizations", navKeys: ["ORGANIZATIONS"], group: "Workspace", label: "Organizations", keywords: "org teams units hierarchy memberships" },
  { tab: "ingestion", navKeys: ["INGESTION"], group: "Workspace", label: "Connections", keywords: "connectors sync receipts facts ingestion work ledger" },
  { tab: "analytics", navKeys: ["COHORT_ANALYTICS"], group: "Workspace", label: "Analytics & Privacy Release", keywords: "metrics cohort release privacy csv analytics" },
  { tab: "hazards", navKeys: ["HAZARD_CONTROL"], group: "Workspace", label: "Hazards & Controls", keywords: "risk causes approval verification intervention controls" },
  { tab: "verifier", navKeys: ["VERIFIER"], group: "Workspace", label: "Evidence", keywords: "merkle package hash audit verifier evidence" },
  { tab: "ai", navKeys: ["BOUNDED_AI"], group: "Workspace", label: "AI Assistant", keywords: "bounded ai proposals actions kill switch assistant" },
  { tab: "outcomes", navKeys: ["OUTCOMES"], group: "Workspace", label: "Outcomes & AI Change", keywords: "plane b work design assessment outcomes" },
  { tab: "tenant_admin", navKeys: ["TENANT_ADMIN"], group: "Administration", label: "Users & Roles", keywords: "users roles invites onboarding usage sessions offboarding tenant admin" },
  { tab: "retention", navKeys: ["RETENTION"], group: "Administration", label: "Data Lifecycle", keywords: "retention erasure rights requests legal holds lifecycle" },
  { tab: "sector", navKeys: ["POLICY_SECTOR", "SECTOR_PACK", "LEGAL_PRACTICE"], group: "Administration", label: "Policy & Sector", keywords: "policy sector pack jurisdiction consultation entitlements" },
  { tab: "audit", navKeys: ["AUDIT"], group: "Administration", label: "Audit Log", keywords: "events trail history exports audit" },
  { tab: "operations", navKeys: ["OPS"], group: "Administration", label: "Operations & Support", keywords: "slo health jobs alerts dossier diagnostics" },
  { tab: "isolation", navKeys: ["ISOLATION"], group: "Administration", label: "Tenant Isolation Lab", keywords: "rls security boundary" },
  { tab: "outbox", navKeys: ["OUTBOX"], group: "Administration", label: "Transactional Outbox", keywords: "worker queue events drain" },
  { tab: "constitutional", navKeys: ["CONSTITUTIONAL"], group: "Administration", label: "System Invariants", keywords: "invariants contract" },
  { tab: "help", navKeys: ["HELP_DOCS"], group: "Administration", label: "Help & API Docs", keywords: "glossary docs openapi never collect" }
];

export interface WorkspaceStripProps {
  activeTab: SidebarTabKey;
  allowedNav: string[] | null;
  devTokenEnabled: boolean;
  sectorPackActive: boolean;
  sectorLabel?: string;
  tenantName?: string;
  onSelectTab: (tab: SidebarTabKey) => void;
  embeddedInHeader?: boolean;
}

export function WorkspaceStrip({
  activeTab,
  allowedNav,
  devTokenEnabled,
  sectorPackActive,
  sectorLabel,
  tenantName,
  onSelectTab,
  embeddedInHeader = false
}: WorkspaceStripProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const allowedEntries = useMemo(() => {
    if (!allowedNav || allowedNav.length === 0) return [];
    return TAB_CATALOG.filter((entry) => {
      if ((entry.tab === "isolation" || entry.tab === "outbox") && !devTokenEnabled) return false;
      return entry.navKeys.some((k) => allowedNav.includes(k));
    }).map((entry) =>
      entry.tab === "sector" && sectorPackActive && sectorLabel
        ? { ...entry, keywords: `${entry.keywords} ${sectorLabel.toLowerCase()}` }
        : entry
    );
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
    <div
      className={`ds-workspace-strip${embeddedInHeader ? " ds-workspace-strip--header" : ""}`}
      data-testid="workspace-strip"
    >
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
            placeholder="Search or jump to view..."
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
