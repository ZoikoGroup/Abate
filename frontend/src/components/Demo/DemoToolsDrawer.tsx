// frontend/src/components/Demo/DemoToolsDrawer.tsx
// Slide-over drawer shown ONLY in demo mode (devTokenEnabled === true).
// Keeps role switching, principal identity, Live Demo Console, and Super Admin
// out of the main workspace top bar.
import React, { useEffect, useId, useRef } from "react";
import type { SystemHealth } from "../../api/client";
import { PlayCircleIcon, RefreshCwIcon, ShieldCheckIcon, XIcon } from "../ui/Icons";

export interface DemoToolsDrawerProps {
  open: boolean;
  onClose: () => void;
  currentRole: string;
  onSelectRole: (role: string) => void;
  principalLabel: string;
  health: SystemHealth | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenDemo?: () => void;
  onOpenSuperAdmin?: () => void;
}

export const DemoToolsDrawer: React.FC<DemoToolsDrawerProps> = ({
  open,
  onClose,
  currentRole,
  onSelectRole,
  principalLabel,
  health,
  loading,
  onRefresh,
  onOpenDemo,
  onOpenSuperAdmin
}) => {
  const titleId = useId();
  const drawerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const prevFocused = document.activeElement as HTMLElement | null;
    const node = drawerRef.current;
    const focusables = node
      ? Array.from(
          node.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        )
      : [];
    focusables[0]?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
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
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      prevFocused?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="ds-drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        ref={drawerRef}
        className="ds-demo-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="ds-demo-drawer-header">
          <div>
            <h2 id={titleId} className="ds-demo-drawer-title">
              Demo tools
            </h2>
            <p className="ds-demo-drawer-sub">
              Sandbox controls shown only in synthetic demo mode.
            </p>
          </div>
          <button
            type="button"
            className="ds-modal-close"
            aria-label="Close demo tools"
            onClick={onClose}
          >
            <XIcon size={16} />
          </button>
        </div>

        <div className="ds-demo-drawer-body">
          <div className="ds-field">
            <label htmlFor="role-select" className="ds-field-label">
              Active demo role
            </label>
            <select
              id="role-select"
              className="form-select"
              aria-label="Effective Domain Role:"
              value={currentRole}
              onChange={(e) => onSelectRole(e.target.value)}
            >
              <option value="RISK_OWNER">Risk Owner</option>
              <option value="CONTROL_OWNER">Control Owner</option>
              <option value="REVIEWER">Reviewer</option>
              <option value="EMPLOYER_ADMIN">Employer Admin</option>
            </select>
          </div>

          <div className="ds-demo-drawer-meta">
            <div className="ds-detail-dt">Principal identity</div>
            <div className="ds-detail-dd monospace">{principalLabel}</div>
          </div>

          <div className="ds-demo-drawer-meta">
            <div className="ds-detail-dt">API status</div>
            <div className="ds-detail-dd">
              {health ? `Connected (v${health.version})` : "Disconnected"}
            </div>
          </div>

          <div className="ds-demo-drawer-actions">
            {onOpenDemo && (
              <button
                type="button"
                className="ds-btn ds-btn--primary"
                onClick={() => {
                  onClose();
                  onOpenDemo();
                }}
              >
                <PlayCircleIcon size={16} />
                <span>Live Demo Console</span>
              </button>
            )}

            {onOpenSuperAdmin && (
              <button
                type="button"
                className="ds-btn ds-btn--secondary"
                onClick={() => {
                  onClose();
                  onOpenSuperAdmin();
                }}
              >
                <ShieldCheckIcon size={16} />
                <span>Super Admin Console</span>
              </button>
            )}

            <button
              type="button"
              className="ds-btn ds-btn--secondary"
              disabled={loading}
              onClick={onRefresh}
            >
              <RefreshCwIcon size={16} />
              <span>{loading ? "Refreshing..." : "Refresh workspace data"}</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
};
