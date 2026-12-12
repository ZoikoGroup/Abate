// frontend/src/components/NotificationCenter.tsx
// Accessible Notification Bell, Unread Badge, Drawer, and Preferences Panel (Item 5).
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
    <div style={{ position: "relative", display: "inline-block" }}>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={handleToggleOpen}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
      >
        🔔 {unreadCount > 0 ? `(${unreadCount})` : ""}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notification Centre"
          style={{
            position: "absolute",
            right: 0,
            top: "calc(100% + 6px)",
            width: "340px",
            maxWidth: "90vw",
            background: "#FFFFFF",
            color: "#1E293B",
            border: "1px solid #CBD5E1",
            borderRadius: "8px",
            boxShadow: "0 10px 25px rgba(15, 23, 42, 0.18)",
            zIndex: 1000,
            padding: "0.75rem"
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" }}>
            <strong style={{ fontSize: "0.9rem" }}>Notifications</strong>
            <div style={{ display: "flex", gap: "0.35rem" }}>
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
                className="btn btn-secondary btn-sm"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
              >
                ✕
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
                <ul style={{ listStyle: "none", margin: 0, padding: 0, maxHeight: "280px", overflowY: "auto", display: "grid", gap: "0.5rem" }}>
                  {items.map((n) => (
                    <li
                      key={n.id}
                      style={{
                        padding: "0.5rem",
                        borderRadius: "6px",
                        border: "1px solid #E2E8F0",
                        background: n.readAt ? "#FFFFFF" : "#F8FAFC"
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "center" }}>
                        <strong style={{ fontSize: "0.82rem" }}>{n.title}</strong>
                        <span className="badge badge-dark">{n.severity}</span>
                      </div>
                      <p style={{ margin: "0.25rem 0", fontSize: "0.8rem" }}>{n.body}</p>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.75rem", color: "#64748B" }}>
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
                Choose which operational events appear in your in-app Notification Centre.
              </p>
              {prefs.map((p) => (
                <label
                  key={p.eventType}
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.85rem", padding: "0.35rem 0" }}
                >
                  <span>{EVENT_LABELS[p.eventType]}</span>
                  <input
                    type="checkbox"
                    checked={p.inAppEnabled}
                    disabled={busy}
                    onChange={(e) => void handleTogglePref(p.eventType, e.target.checked)}
                  />
                </label>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
