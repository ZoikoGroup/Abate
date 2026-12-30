// frontend/src/components/CookieConsentModal.tsx
// ZAB-WEB-URL-001 §1 & §13: Cookie settings is an accessible consent control/modal, NEVER a navigable page.
import React, { useEffect, useState } from "react";

export interface CookiePreferences {
  essential: true;
  functional: boolean;
  savedAt: string;
}

const STORAGE_KEY = "abate_cookie_preferences_v1";

function loadCookiePreferences(): CookiePreferences {
  if (typeof window === "undefined") {
    return { essential: true, functional: false, savedAt: "" };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        essential: true,
        functional: Boolean(parsed.functional),
        savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : ""
      };
    }
  } catch {
    // ignore storage failures
  }
  return { essential: true, functional: false, savedAt: "" };
}

export interface CookieConsentModalProps {
  open: boolean;
  onClose: () => void;
}

export const CookieConsentModal: React.FC<CookieConsentModalProps> = ({ open, onClose }) => {
  const [functional, setFunctional] = useState<boolean>(() => loadCookiePreferences().functional);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const save = (nextFunctional: boolean) => {
    const prefs: CookiePreferences = {
      essential: true,
      functional: nextFunctional,
      savedAt: new Date().toISOString()
    };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // ignore
    }
    setFunctional(nextFunctional);
    setSavedNotice("Cookie preferences saved.");
    window.setTimeout(() => {
      setSavedNotice(null);
      onClose();
    }, 500);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cookie-consent-title"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(43, 27, 56, 0.55)",
        display: "grid",
        placeItems: "center",
        padding: "1rem",
        zIndex: 1000
      }}
    >
      <div className="ds-card" style={{ maxWidth: "520px", width: "100%", margin: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
          <h2 id="cookie-consent-title" style={{ margin: 0 }}>Cookie Settings</h2>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close cookie settings">
            Close
          </button>
        </div>
        <p className="muted" style={{ marginTop: "0.5rem" }}>
          Zoiko Abate never uses third-party advertising trackers or surveillance analytics on protected or form routes.
        </p>

        <div style={{ display: "grid", gap: "0.75rem", margin: "1rem 0" }}>
          <label style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start" }}>
            <input type="checkbox" checked disabled />
            <span>
              <strong>Strictly necessary cookies</strong> — Required for SameSite/Secure/HttpOnly session security, CSRF protection, and routing. Always active.
            </span>
          </label>

          <label style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start" }}>
            <input
              type="checkbox"
              checked={functional}
              onChange={(e) => setFunctional(e.target.checked)}
            />
            <span>
              <strong>Functional preferences</strong> — Remembers non-sensitive UI preferences such as accessibility display settings. Optional.
            </span>
          </label>
        </div>

        {savedNotice && (
          <p role="status" aria-live="polite" style={{ margin: "0 0 0.75rem", color: "#1E5B45", fontWeight: 600 }}>
            {savedNotice}
          </p>
        )}

        <div style={{ display: "flex", gap: "0.5rem", justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => save(false)}>
            Essential Only
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => save(functional)}>
            Save Preferences
          </button>
        </div>
      </div>
    </div>
  );
}
