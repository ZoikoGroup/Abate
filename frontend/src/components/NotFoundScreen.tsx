// frontend/src/components/NotFoundScreen.tsx
// ZAB-WEB-URL-001 §2 & §17: Real 404 Not Found state at requested URL (never redirects missing URLs to homepage; noindex).
import React from "react";

export interface NotFoundScreenProps {
  path: string;
  onNavigate: (to: string) => void;
}

export const NotFoundScreen: React.FC<NotFoundScreenProps> = ({ path, onNavigate }) => {
  return (
    <main id="content" className="app-main" style={{ maxWidth: "680px", margin: "2.5rem auto", padding: "0 1rem" }}>
      <section className="ds-card" role="region" aria-labelledby="not-found-heading">
        <p className="monospace-badge" style={{ display: "inline-block", marginBottom: "0.75rem" }}>
          HTTP 404 &middot; NOT FOUND
        </p>
        <h1 id="not-found-heading" style={{ marginTop: 0 }}>Page Not Found</h1>
        <p>
          The requested path <code>{path}</code> is not an active or published Zoiko Abate URL.
        </p>
        <p className="muted">
          If you followed an outdated link or are looking for an authenticated workspace view, verify the URL or use one of the destinations below.
        </p>
        <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap", marginTop: "1.25rem" }}>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate("/platform")}>
            Platform Overview
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => onNavigate("/sitemap")}>
            HTML Sitemap
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => onNavigate("/login")}>
            Sign In to Workspace
          </button>
        </div>
        <footer
          style={{
            marginTop: "1.5rem",
            paddingTop: "1rem",
            borderTop: "1px solid var(--card-border)",
            display: "flex",
            gap: "1rem",
            flexWrap: "wrap",
            fontSize: "0.82rem"
          }}
        >
          <a href="/privacy" onClick={(e) => { e.preventDefault(); onNavigate("/privacy"); }}>Privacy Policy</a>
          <a href="/accessibility" onClick={(e) => { e.preventDefault(); onNavigate("/accessibility"); }}>Accessibility</a>
          <a href="/support" onClick={(e) => { e.preventDefault(); onNavigate("/support"); }}>Support</a>
        </footer>
      </section>
    </main>
  );
}
