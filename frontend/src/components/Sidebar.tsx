// frontend/src/components/Sidebar.tsx
// Enterprise SaaS Left Navigation Sidebar built strictly from GET /api/v2/me allowedNav.
// Groups: WORKSPACE, ADMINISTRATION, and DEMO (demo mode only; never shown in staging/pilot).
// Platform Super Admin runs in its own isolated shell (SuperAdminConsole.tsx).

import React, { useEffect, useRef, useState } from "react";
import { PRESET_TENANTS, type TenantSectorProfile, type TenantWorkspaceItem } from "../api/client";
import { getSectorUi, isSectorPackActive } from "../utils/vocabulary";
import {
  ActivityIcon,
  BarChart3Icon,
  Building2Icon,
  CableIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  DatabaseIcon,
  FastForwardIcon,
  FileCheck2Icon,
  GitCompareArrowsIcon,
  HelpCircleIcon,
  LayersIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  MenuIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlayCircleIcon,
  ScaleIcon,
  ScrollTextIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  ShieldIcon,
  SparklesIcon,
  UserIcon,
  UsersIcon,
  XIcon
} from "./ui/Icons";

export type SidebarTabKey =
  | "dashboard"
  | "constitutional"
  | "isolation"
  | "organizations"
  | "tenant_admin"
  | "ingestion"
  | "analytics"
  | "hazards"
  | "retention"
  | "ai"
  | "outcomes"
  | "sector"
  | "operations"
  | "outbox"
  | "audit"
  | "verifier"
  | "help";

export interface SidebarProps {
  activeTab: SidebarTabKey;
  onSelectTab: (tab: SidebarTabKey) => void;
  allowedNav: string[] | null;
  devTokenEnabled: boolean;
  sectorProfile: TenantSectorProfile | null;
  tenantName?: string;
  tenantRegion?: string | null;
  currentTenantId?: string;
  availableTenants?: TenantWorkspaceItem[];
  onSelectTenant?: (tenantId: string) => void;
  userSubject?: string | null;
  currentRole?: string | null;
  onOpenAccount?: () => void;
  onSignOut?: () => void;
  onOpenDemo: () => void;
}

interface NavEntry {
  tab?: SidebarTabKey;
  label: string;
  icon: React.ReactNode;
  demoAction?: boolean;
}

function deriveInitials(subject?: string | null): string {
  if (!subject) return "ZA";
  const cleaned = subject.replace(/^auth0\|/i, "").replace(/[^a-zA-Z0-9@._-]/g, "");
  const parts = cleaned.split(/[@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase() || "ZA";
}

function formatRoleDisplay(role?: string | null): string {
  if (!role) return "Workspace Member";
  return role
    .toLowerCase()
    .split("_")
    .map((part) => (part === "dpo" ? "DPO" : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(" ");
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  allowedNav,
  devTokenEnabled,
  sectorProfile,
  tenantName,
  tenantRegion,
  currentTenantId,
  availableTenants = [],
  onSelectTenant,
  userSubject,
  currentRole,
  onOpenAccount,
  onSignOut,
  onOpenDemo
}) => {
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    WORKSPACE: true,
    ADMINISTRATION: true,
    DEMO: true
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const drawerRef = useRef<HTMLElement | null>(null);
  const drawerTriggerRef = useRef<HTMLButtonElement | null>(null);

  // Fail closed: never render navigation items before /api/v2/me allowedNav is explicitly provided
  const isNavAllowed = (navKey: string): boolean => Boolean(allowedNav && allowedNav.includes(navKey));

  // Focus trap & Escape handler when mobile drawer modal is active
  useEffect(() => {
    if (!drawerOpen) return;
    const node = drawerRef.current;
    const focusables = node
      ? Array.from(node.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'))
      : [];
    focusables[0]?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setDrawerOpen(false);
        drawerTriggerRef.current?.focus();
        return;
      }
      if (e.key === "Tab" && focusables.length > 0) {
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  const workspaceItems: NavEntry[] = [];
  if (isNavAllowed("DASHBOARD")) {
    workspaceItems.push({ tab: "dashboard", icon: <LayoutDashboardIcon size={18} />, label: "Overview" });
  }
  if (isNavAllowed("ORGANIZATIONS")) {
    workspaceItems.push({ tab: "organizations", icon: <Building2Icon size={18} />, label: "Organizations" });
  }
  if (isNavAllowed("INGESTION")) {
    workspaceItems.push({ tab: "ingestion", icon: <CableIcon size={18} />, label: "Connections" });
  }
  if (isNavAllowed("COHORT_ANALYTICS")) {
    workspaceItems.push({ tab: "analytics", icon: <BarChart3Icon size={18} />, label: "Analytics" });
  }
  if (isNavAllowed("HAZARD_CONTROL")) {
    workspaceItems.push({ tab: "hazards", icon: <ShieldAlertIcon size={18} />, label: "Hazards & Controls" });
  }
  if (isNavAllowed("VERIFIER")) {
    workspaceItems.push({ tab: "verifier", icon: <FileCheck2Icon size={18} />, label: "Evidence" });
  }
  if (isNavAllowed("BOUNDED_AI")) {
    workspaceItems.push({ tab: "ai", icon: <SparklesIcon size={18} />, label: "AI Assistant" });
  }
  if (isNavAllowed("OUTCOMES")) {
    workspaceItems.push({ tab: "outcomes", icon: <GitCompareArrowsIcon size={18} />, label: "Outcomes" });
  }

  const adminItems: NavEntry[] = [];
  if (isNavAllowed("TENANT_ADMIN")) {
    adminItems.push({ tab: "tenant_admin", icon: <UsersIcon size={18} />, label: "Users & Roles" });
  }
  if (isNavAllowed("RETENTION")) {
    adminItems.push({ tab: "retention", icon: <DatabaseIcon size={18} />, label: "Data Lifecycle" });
  }
  if (isNavAllowed("POLICY_SECTOR") || isNavAllowed("SECTOR_PACK") || isNavAllowed("LEGAL_PRACTICE")) {
    adminItems.push({ tab: "sector", icon: <ScaleIcon size={18} />, label: "Policy & Sector" });
  }
  if (isNavAllowed("AUDIT")) {
    adminItems.push({ tab: "audit", icon: <ScrollTextIcon size={18} />, label: "Audit Log" });
  }
  if (isNavAllowed("OPS")) {
    adminItems.push({ tab: "operations", icon: <ActivityIcon size={18} />, label: "Operations & Support" });
  }
  if (isNavAllowed("HELP_DOCS")) {
    adminItems.push({ tab: "help", icon: <HelpCircleIcon size={18} />, label: "Help & API Docs" });
  }
  if (!devTokenEnabled && isNavAllowed("CONSTITUTIONAL")) {
    adminItems.push({ tab: "constitutional", icon: <ShieldCheckIcon size={18} />, label: "System Invariants" });
  }

  const demoItems: NavEntry[] = [];
  if (devTokenEnabled) {
    demoItems.push(
      { icon: <PlayCircleIcon size={18} />, label: "Live Demo Console", demoAction: true },
      { icon: <FastForwardIcon size={18} />, label: "30-Day Simulation", demoAction: true }
    );
    if (isNavAllowed("ISOLATION")) {
      demoItems.push({ tab: "isolation", icon: <ShieldIcon size={18} />, label: "Tenant Isolation Lab" });
    }
    if (isNavAllowed("OUTBOX")) {
      demoItems.push({ tab: "outbox", icon: <LayersIcon size={18} />, label: "Transactional Outbox" });
    }
    if (isNavAllowed("CONSTITUTIONAL")) {
      demoItems.push({ tab: "constitutional", icon: <ShieldCheckIcon size={18} />, label: "System Invariants" });
    }
  }

  const toggleGroup = (groupKey: string) => {
    setOpenGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  const handleItemClick = (item: NavEntry) => {
    if (item.demoAction) {
      onOpenDemo();
    } else if (item.tab) {
      onSelectTab(item.tab);
    }
    if (drawerOpen) {
      setDrawerOpen(false);
    }
  };

  const isCompactRail = collapsed && !drawerOpen;

  const renderGroup = (groupKey: "WORKSPACE" | "ADMINISTRATION" | "DEMO", title: string, items: NavEntry[]) => {
    if (items.length === 0) return null;
    const expanded = openGroups[groupKey] !== false;
    const listId = `sidebar-group-${groupKey.toLowerCase()}`;
    return (
      <div className="sidebar-group" key={groupKey}>
        {!isCompactRail && (
          <button
            type="button"
            className="sidebar-group-toggle"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => toggleGroup(groupKey)}
          >
            <span>{title}</span>
            <span className="sidebar-group-chevron" aria-hidden="true">
              {expanded ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
            </span>
          </button>
        )}
        {(isCompactRail || expanded) && (
          <div id={listId} className="sidebar-group-items">
            {items.map((item) => {
              const isActive = !item.demoAction && item.tab === activeTab;
              return (
                <button
                  key={item.label}
                  type="button"
                  className={`tab-button sidebar-item ${isActive ? "active" : ""} ${item.demoAction ? "demo-tab-btn" : ""}`}
                  aria-current={isActive ? "page" : undefined}
                  aria-label={isCompactRail ? item.label : undefined}
                  title={isCompactRail ? item.label : undefined}
                  onClick={() => handleItemClick(item)}
                >
                  <span className="sidebar-item-icon" aria-hidden="true">{item.icon}</span>
                  <span className={isCompactRail ? "sr-only" : "sidebar-item-label"}>{item.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const activePackActive = isSectorPackActive(sectorProfile);
  const activePackLabel = activePackActive ? getSectorUi(sectorProfile).navLabel : null;
  const displaySubject = userSubject || "Authenticated Principal";
  const displayRole = formatRoleDisplay(currentRole);

  const tenantOptions =
    availableTenants.length > 0
      ? availableTenants.map((t) => ({ id: t.id, name: t.name, region: t.region }))
      : devTokenEnabled
        ? PRESET_TENANTS.map((t) => ({ id: t.id, name: t.name, region: t.region }))
        : [];
  const canSwitchTenant = Boolean(onSelectTenant && currentTenantId && tenantOptions.length > 1);

  return (
    <>
      <div className="sidebar-mobile-bar">
        <button
          ref={drawerTriggerRef}
          type="button"
          className="sidebar-drawer-trigger"
          aria-label="Open navigation menu"
          aria-expanded={drawerOpen}
          aria-controls="abate-workspace-sidebar"
          onClick={() => setDrawerOpen((v) => !v)}
        >
          <MenuIcon size={17} />
          <span>{drawerOpen ? "Close Menu" : "Navigation"}</span>
        </button>
        {tenantName && <span className="sidebar-mobile-tenant">{tenantName}</span>}
      </div>

      {drawerOpen && (
        <div
          className="sidebar-drawer-backdrop"
          aria-hidden="true"
          onClick={() => {
            setDrawerOpen(false);
            drawerTriggerRef.current?.focus();
          }}
        />
      )}

      <aside
        id="abate-workspace-sidebar"
        ref={drawerRef as React.RefObject<HTMLElement>}
        className={`app-sidebar ${isCompactRail ? "collapsed" : ""} ${drawerOpen ? "drawer-open" : ""}`}
        role={drawerOpen ? "dialog" : undefined}
        aria-modal={drawerOpen ? "true" : undefined}
        aria-label={drawerOpen ? "Navigation Drawer" : "Workspace Sidebar"}
      >
        <div className="sidebar-header-meta">
          <div className="sidebar-brand-row">
            <div className="sidebar-brand-lockup">
              <span className="sidebar-brand-emblem" aria-hidden="true">A</span>
              {!isCompactRail && (
                <div className="sidebar-brand-copy">
                  <span className="sidebar-brand-mark">ZOIKO ABATE</span>
                  <span className="sidebar-brand-tagline">Risk &amp; Work Design</span>
                </div>
              )}
            </div>
            {!drawerOpen && (
              <button
                type="button"
                className="sidebar-collapse-btn"
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-expanded={!collapsed}
                title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                onClick={() => setCollapsed((v) => !v)}
              >
                {collapsed ? <PanelLeftOpenIcon size={16} /> : <PanelLeftCloseIcon size={16} />}
              </button>
            )}
            {drawerOpen && (
              <button
                type="button"
                className="sidebar-drawer-close"
                aria-label="Close navigation menu"
                onClick={() => {
                  setDrawerOpen(false);
                  drawerTriggerRef.current?.focus();
                }}
              >
                <XIcon size={16} />
              </button>
            )}
          </div>

          {tenantName && !isCompactRail && (
            <div className="sidebar-org-context" data-testid="sidebar-org-context">
              <div className="sidebar-org-row">
                <Building2Icon size={15} className="sidebar-org-icon" />
                {canSwitchTenant && onSelectTenant ? (
                  <>
                    <label htmlFor="tenant-select" className="sr-only">Active workspace</label>
                    <select
                      id="tenant-select"
                      className="sidebar-tenant-select"
                      aria-label="Active workspace"
                      value={currentTenantId}
                      onChange={(e) => onSelectTenant(e.target.value)}
                    >
                      {tenantOptions.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.region ? `${t.name} (${t.region})` : t.name}
                        </option>
                      ))}
                    </select>
                  </>
                ) : (
                  <>
                    <span className="sidebar-org-name" title={tenantName}>{tenantName}</span>
                    {tenantRegion && <span className="sidebar-org-region">{tenantRegion}</span>}
                  </>
                )}
              </div>
              {activePackLabel && (
                <div className="sidebar-pack-tag" title={activePackLabel}>
                  {activePackLabel}
                </div>
              )}
            </div>
          )}
        </div>

        <nav className="tabs-navigation sidebar-nav" aria-label="Abate Workspaces">
          {renderGroup("WORKSPACE", "WORKSPACE", workspaceItems)}
          {renderGroup("ADMINISTRATION", "ADMINISTRATION", adminItems)}
          {renderGroup("DEMO", "DEMO", demoItems)}
        </nav>

        <div className="sidebar-user-footer" data-testid="sidebar-user-footer">
          {onOpenAccount && isNavAllowed("TENANT_ADMIN") ? (
            <button
              type="button"
              className="sidebar-user-card sidebar-user-card--interactive"
              onClick={() => {
                onOpenAccount();
                if (drawerOpen) setDrawerOpen(false);
              }}
              aria-label={`Account profile: ${displaySubject}, role ${displayRole}`}
              title={`${displaySubject} (${displayRole})`}
            >
              <span className="sidebar-user-avatar" aria-hidden="true">{deriveInitials(userSubject)}</span>
              {!isCompactRail && (
                <span className="sidebar-user-meta">
                  <span className="sidebar-user-name">{displaySubject}</span>
                  <span className="sidebar-user-role">{displayRole}</span>
                </span>
              )}
            </button>
          ) : (
            <div
              className="sidebar-user-card"
              title={`${displaySubject} (${displayRole})`}
            >
              <span className="sidebar-user-avatar" aria-hidden="true">{deriveInitials(userSubject)}</span>
              {!isCompactRail && (
                <span className="sidebar-user-meta">
                  <span className="sidebar-user-name">
                    {userSubject ? displaySubject : <UserIcon size={14} />}
                    {!userSubject && " Workspace Session"}
                  </span>
                  <span className="sidebar-user-role">{displayRole}</span>
                </span>
              )}
            </div>
          )}
          {onSignOut && !isCompactRail && (
            <button
              type="button"
              className="sidebar-collapse-btn"
              onClick={onSignOut}
              aria-label="Sign out"
              title="Sign out"
              style={{ marginLeft: "auto", flexShrink: 0 }}
            >
              <LogOutIcon size={15} />
            </button>
          )}
        </div>
      </aside>
    </>
  );
};
