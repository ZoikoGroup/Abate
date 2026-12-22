// frontend/src/components/NotificationCenter.tsx
// Accessible Notification Bell, Unread Badge, Drawer, and Preferences Panel.
// Notifications carry IDs and links only — zero personal data or below-floor counts.
import { useCallback, useEffect, useState } from "react";
import {
  fetchNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  fetchNotificationPreferences,
  updateNotificationPreferences,
  type NotificationItem,
  type NotificationPreferenceItem
} from "../api/client";
import { formatTenantDateTime } from "../utils/datetime";
import { BellIcon, XIcon } from "./ui/Icons";

interface NotificationCenterProps {
  token: string | null;
  displayTimezone?: string | null;
  onNavigatePath?: (path: string) => void;
}

const EVENT_LABELS: Record<NotificationPreferenceItem["eventType"], string> = {
  APPROVAL_REQUESTED: "Approval requested",
  CONTROL_OVERDUE: "Control overdue",
  CONNECTOR_STALE: "Connector stale",
  JOB_FAILED: "Background job failed"
};

export function NotificationCenter({
  token,
  displayTimezone,
  onNavigatePath
}: NotificationCenterProps) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"inbox" | "prefs">("inbox");
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [prefs, setPrefs] = useState<NotificationPreferenceItem[]>([]);
  const [busy, setBusy] = useState(false);

  const loadInbox = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetchNotifications(token, { limit: 25 });
      setItems(res.items);
      setUnreadCount(res.unreadCount);
    } catch {
      // Non-blocking background poll
    }
  }, [token]);

  const loadPrefs = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetchNotificationPreferences(token);
      setPrefs(res.preferences);
    } catch {
      // Non-blocking
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchNotifications(token, { limit: 25 })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setUnreadCount(res.unreadCount);
      })
      .catch(() => {
        // Non-blocking
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleToggleOpen = () => {
    const next = !open;
    setOpen(next);
    if (next && token) {
      void loadInbox();
      void loadPrefs();
    }
  };

  const handleMarkRead = async (id: string) => {
    if (!token) return;
    setBusy(true);
    try {
      await markNotificationRead(token, id);
      await loadInbox();
    } finally {
      setBusy(false);
    }
  };

  const handleMarkAllRead = async () => {
    if (!token) return;
    setBusy(true);
    try {
      await markAllNotificationsRead(token);
      await loadInbox();
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePref = async (eventType: NotificationPreferenceItem["eventType"], inAppEnabled: boolean) => {
    if (!token) return;
    setBusy(true);
    try {
      const res = await updateNotificationPreferences(token, [{ eventType, inAppEnabled }]);
      setPrefs(res.preferences);
    } finally {
      setBusy(false);
    }
  };

  if (!token) return null;

  return (
    <div className="notification-center">
      <button
        type="button"
        className="header-icon-btn"
        onClick={handleToggleOpen}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
      >
        <BellIcon size={17} />
        {unreadCount > 0 && <span className="notification-badge">{unreadCount}</span>}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notification Centre"
          className="header-popover notification-popover"
        >
          <div className="header-popover-top">
            <strong className="header-popover-title">Notifications</strong>
            <div className="header-popover-tabs">
              <button
                type="button"
                className={`btn btn-sm ${view === "inbox" ? "btn-primary" : "btn-secondary"}`}
                onClick={() => setView("inbox")}
              >
                Inbox
              </button>
              <button
                type="button"
                className={`btn btn-sm ${view === "prefs" ? "btn-primary" : "btn-secondary"}`}
                onClick={() => setView("prefs")}
              >
                Preferences
              </button>
              <button
                type="button"
                className="header-icon-btn"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
              >
                <XIcon size={15} />
              </button>
            </div>
          </div>

          {view === "inbox" ? (
            <div>
              {unreadCount > 0 && (
                <div style={{ marginBottom: "0.5rem", textAlign: "right" }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => void handleMarkAllRead()}
                  >
                    Mark all read
                  </button>
                </div>
              )}
              {items.length === 0 ? (
                <p className="text-sm text-muted" style={{ margin: "0.5rem 0" }}>
                  No notifications yet. Operational alerts carry IDs and links only.
                </p>
              ) : (
                <ul className="notification-list">
                  {items.map((n) => (
                    <li
                      key={n.id}
                      className={`notification-item${n.readAt ? "" : " notification-item--unread"}`}
                    >
                      <div className="notification-item-head">
                        <strong>{n.title}</strong>
                        <span className="ds-badge ds-badge--aubergine">{n.severity}</span>
                      </div>
                      <p className="notification-item-body">{n.body}</p>
                      <div className="notification-item-foot">
                        <span>{formatTenantDateTime(n.createdAt, displayTimezone)}</span>
                        <div style={{ display: "flex", gap: "0.35rem" }}>
                          {n.actionPath && onNavigatePath && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => {
                                onNavigatePath(n.actionPath!);
                                setOpen(false);
                              }}
                            >
                              Open
                            </button>
                          )}
                          {!n.readAt && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => void handleMarkRead(n.id)}
                            >
                              Read
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div style={{ display: "grid", gap: "0.5rem" }}>
              <p className="text-xs text-muted" style={{ margin: 0 }}>
                Configure in-app operational alert subscriptions for your principal account.
              </p>
              {(["APPROVAL_REQUESTED", "CONTROL_OVERDUE", "CONNECTOR_STALE", "JOB_FAILED"] as const).map((ev) => {
                const match = prefs.find((p) => p.eventType === ev);
                const enabled = match ? match.inAppEnabled : true;
                return (
                  <label
                    key={ev}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      fontSize: "0.82rem",
                      padding: "0.4rem 0.5rem",
                      border: "1px solid var(--ds-ivory-200)",
                      borderRadius: "6px"
                    }}
                  >
                    <span>{EVENT_LABELS[ev]}</span>
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={busy}
                      onChange={(e) => void handleTogglePref(ev, e.target.checked)}
                    />
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
