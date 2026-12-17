// frontend/src/components/Sidebar.tsx
// Accessible, server-driven left navigation sidebar built strictly from GET /api/v2/me allowedNav.
// Groups: WORKSPACE, ADMINISTRATION, and DEMO (demo mode only; never shown in staging/pilot).
// Platform Super Admin runs in its own isolated shell (SuperAdminConsole.tsx).

import React, { useEffect, useRef, useState } from "react";
import type { TenantSectorProfile } from "../api/client";
import { getSectorUi, isSectorPackActive } from "../utils/vocabulary";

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
  onOpenDemo: () => void;
}

interface NavEntry {
  tab?: SidebarTabKey;
  label: string;
  icon: string;
  demoAction?: boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  allowedNav,
  devTokenEnabled,
  sectorProfile,
  tenantName,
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
  if (isNavAllowed("DASHBOARD")) workspaceItems.push({ tab: "dashboard", icon: "◈", label: "Dashboard" });
  if (isNavAllowed("ORGANIZATIONS")) {
    workspaceItems.push({
      tab: "organizations",
      icon: "▦",
      label: devTokenEnabled ? "Organizations & Idempotency" : "Organizations"
    });
  }
  if (isNavAllowed("INGESTION")) {
    workspaceItems.push({
      tab: "ingestion",
      icon: "⇄",
      label: devTokenEnabled ? "Ingestion & Work Ledger (Phase 2)" : "Connections & Work Ledger"
    });
  }
  if (isNavAllowed("COHORT_ANALYTICS")) {
    workspaceItems.push({
      tab: "analytics",
      icon: "◔",
      label: devTokenEnabled ? "Cohort Analytics & Privacy (Phase 3)" : "Cohort Analytics & Privacy"
    });
  }
  if (isNavAllowed("HAZARD_CONTROL")) {
    workspaceItems.push({
      tab: "hazards",
      icon: "⛨",
      label: devTokenEnabled ? "Hazards & Controls (Phase 4)" : "Hazards & Controls"
    });
  }
  if (isNavAllowed("VERIFIER")) {
    workspaceItems.push({ tab: "verifier", icon: "✓", label: "Audit Verifier & Merkle" });
  }
  if (isNavAllowed("BOUNDED_AI")) {
    workspaceItems.push({
      tab: "ai",
      icon: "✦",
      label: devTokenEnabled ? "Bounded AI & Actions (Phase 6)" : "Bounded AI & Actions"
    });
  }
  if (isNavAllowed("OUTCOMES")) {
    workspaceItems.push({
      tab: "outcomes",
      icon: "◫",
      label: devTokenEnabled ? "Outcomes & AI Change (Phase 7)" : "Work-Design Outcomes & AI Change"
    });
  }
  if (isSectorPackActive(sectorProfile) && (isNavAllowed("SECTOR_PACK") || isNavAllowed("LEGAL_PRACTICE"))) {
    workspaceItems.push({ tab: "sector", icon: "§", label: getSectorUi(sectorProfile).navLabel });
  }

  const adminItems: NavEntry[] = [];
  if (isNavAllowed("TENANT_ADMIN")) adminItems.push({ tab: "tenant_admin", icon: "⚙", label: "Tenant Admin" });
  if (isNavAllowed("RETENTION")) {
    adminItems.push({
      tab: "retention",
      icon: "⧗",
      label: devTokenEnabled ? "Retention & Legal Hold (Phase 5)" : "Retention, Holds & Rights"
    });
  }
  if (isNavAllowed("AUDIT")) adminItems.push({ tab: "audit", icon: "≡", label: "Append-Only Audit Trail" });
  if (isNavAllowed("OPS")) {
    adminItems.push({
      tab: "operations",
      icon: "◉",
      label: devTokenEnabled ? "Operations & Support (B8)" : "Operations & Support"
    });
  }
  if (devTokenEnabled && isNavAllowed("ISOLATION")) {
    adminItems.push({ tab: "isolation", icon: "⛊", label: "Tenant Isolation & Attack Lab" });
  }
  if (devTokenEnabled && isNavAllowed("OUTBOX")) {
    adminItems.push({ tab: "outbox", icon: "⤴", label: "Transactional Outbox" });
  }
  if (isNavAllowed("CONSTITUTIONAL")) {
    adminItems.push({ tab: "constitutional", icon: "⚖", label: "Constitutional Invariants" });
  }
  if (isNavAllowed("HELP_DOCS")) {
    adminItems.push({ tab: "help", icon: "?", label: "Help, Glossary & API Docs" });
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

  const renderGroup = (groupKey: "WORKSPACE" | "ADMINISTRATION" | "DEMO", title: string, items: NavEntry[]) => {
    if (items.length === 0) return null;
    const expanded = openGroups[groupKey] !== false;
    const listId = `sidebar-group-${groupKey.toLowerCase()}`;
    return (
      <div className="sidebar-group" key={groupKey}>
        {!collapsed && (
          <button
            type="button"
            className="sidebar-group-toggle"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => toggleGroup(groupKey)}
          >
            <span>{title}</span>
            <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
          </button>
        )}
        {(collapsed || expanded) && (
          <div id={listId} className="sidebar-group-items">
            {items.map((item) => {
              const isActive = !item.demoAction && item.tab === activeTab;
              return (
                <button
                  key={item.label}
                  type="button"
                  className={`tab-button sidebar-item ${isActive ? "active" : ""} ${item.demoAction ? "demo-tab-btn" : ""}`}
                  aria-current={isActive ? "page" : undefined}
                  aria-label={collapsed ? item.label : undefined}
                  title={collapsed ? item.label : undefined}
                  onClick={() => handleItemClick(item)}
                >
                  <span className="sidebar-item-icon" aria-hidden="true">{item.icon}</span>
                  <span className={collapsed ? "sr-only" : "sidebar-item-label"}>{item.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const demoItems: NavEntry[] = devTokenEnabled
    ? [
        { icon: "✨", label: "Live Demo Console", demoAction: true },
        { icon: "▶", label: "30-Day Simulation (Simulation)", demoAction: true }
      ]
    : [];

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
          {drawerOpen ? "Close Menu" : "☰ Navigation"}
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

      <div
        id="abate-workspace-sidebar"
        ref={drawerRef as React.RefObject<HTMLDivElement>}
        className={`app-sidebar ${collapsed && !drawerOpen ? "collapsed" : ""} ${drawerOpen ? "drawer-open" : ""}`}
        role={drawerOpen ? "dialog" : undefined}
        aria-modal={drawerOpen ? "true" : undefined}
        aria-label={drawerOpen ? "Navigation Drawer" : undefined}
      >
        <div className="sidebar-header-meta">
          <div className="sidebar-brand-row">
            <span className="sidebar-brand-mark">{collapsed && !drawerOpen ? "Ω" : "ABATE"}</span>
            {tenantName && (!collapsed || drawerOpen) && <span className="sidebar-tenant-pill">{tenantName}</span>}
            {!drawerOpen && (
              <button
                type="button"
                className="sidebar-collapse-btn"
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-expanded={!collapsed}
                title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                onClick={() => setCollapsed((v) => !v)}
              >
                {collapsed ? "»" : "«"}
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
                ✕
              </button>
            )}
          </div>
          {devTokenEnabled && (
            <div className="sidebar-synthetic-banner" role="note">
              Synthetic demo data. Not customer data.
            </div>
          )}
        </div>

        <nav className="tabs-navigation sidebar-nav" aria-label="Abate Workspaces">
          {renderGroup("WORKSPACE", "WORKSPACE", workspaceItems)}
          {renderGroup("ADMINISTRATION", "ADMINISTRATION", adminItems)}
          {renderGroup("DEMO", "DEMO", demoItems)}
        </nav>
      </div>
    </>
  );
};
