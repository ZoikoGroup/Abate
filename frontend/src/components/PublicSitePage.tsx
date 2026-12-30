// frontend/src/components/PublicSitePage.tsx
// Accessible public architecture & consultation portal covering ZAB-WEB-URL-001 Sections 01–13 & /participate.
import React, { useState, type FormEvent } from "react";
import { PUBLIC_PAGE_CATALOG, type PublicPageEntry } from "../routing/urlArchitecture";
import { submitPublicInquiry, ApiError, type PublicInquiryPayload } from "../api/client";
import { PlaneBadge } from "./PlaneBadge";
import { CookieConsentModal } from "./CookieConsentModal";

function resolveInquiryCategory(path: string, kind?: string): PublicInquiryPayload["category"] {
  if (kind === "participate" || path.startsWith("/participate")) return "CONSULTATION";
  if (path.includes("data-rights")) return "DATA_RIGHTS";
  if (path.includes("security")) return "SECURITY_REVIEW";
  if (path.includes("support")) return "SUPPORT";
  if (path.includes("contact") || path.includes("pilot")) return "CONTACT";
  return "OTHER";
}

export interface PublicSitePageProps {
  page: PublicPageEntry;
  onNavigate: (path: string) => void;
}

const TOP_NAV_LINKS: Array<{ label: string; path: string }> = [
  { label: "Platform", path: "/platform" },
  { label: "Risk Assurance", path: "/risk-assurance" },
  { label: "Outcomes", path: "/work-design-outcomes" },
  { label: "AI Work-Design", path: "/ai-work-design/overview" },
  { label: "Solutions", path: "/solutions" },
  { label: "How It Works", path: "/how-it-works" },
  { label: "Trust & Privacy", path: "/trust" },
  { label: "Security", path: "/security" },
  { label: "Resources", path: "/resources" }
];

const FOOTER_LINKS: Array<{ label: string; path: string }> = [
  { label: "About", path: "/about" },
  { label: "Contact", path: "/contact" },
  { label: "FAQs", path: "/faqs" },
  { label: "Jurisdictions", path: "/jurisdictions" },
  { label: "Support", path: "/support" },
  { label: "Privacy", path: "/privacy" },
  { label: "Terms", path: "/terms" },
  { label: "Cookies", path: "/cookies" },
  { label: "Accessibility", path: "/accessibility" },
  { label: "HTML Sitemap", path: "/sitemap" }
];

export function PublicSitePage({ page, onNavigate }: PublicSitePageProps) {
  const [cookieModalOpen, setCookieModalOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [orgName, setOrgName] = useState("");
  const [notes, setNotes] = useState("");
  const [noEmployeeData, setNoEmployeeData] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [lastPath, setLastPath] = useState(page.path);

  if (lastPath !== page.path) {
    setLastPath(page.path);
    setEmail("");
    setOrgName("");
    setNotes("");
    setNoEmployeeData(false);
    setFormError(null);
    setSubmitting(false);
  }

  const handleNavClick = (e: React.MouseEvent<HTMLAnchorElement>, target: string) => {
    e.preventDefault();
    onNavigate(target);
  };

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!noEmployeeData) {
      setFormError("Please confirm that no raw employee personal data or confidential client material is included.");
      return;
    }
    if (notes.trim().length < 5) {
      setFormError("Please provide at least 5 characters of safe metadata details.");
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      const idempotencyKey = `inquiry-${crypto.randomUUID()}`;
      await submitPublicInquiry(
        {
          sourcePath: page.path,
          category: resolveInquiryCategory(page.path, page.kind),
          ...(page.kind === "form" && email.trim() ? { email: email.trim() } : {}),
          ...(page.kind === "form" && orgName.trim() ? { organizationName: orgName.trim() } : {}),
          notes: notes.trim(),
          noEmployeeDataConfirmed: true
        },
        idempotencyKey
      );
      onNavigate(page.confirmationTarget || "/contact/confirmation");
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setFormError(`${err.message}${err.requestId ? ` (Request ID: ${err.requestId})` : ""}`);
      } else {
        setFormError(err instanceof Error ? err.message : "Could not submit form. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const groupedSitemap = page.kind === "sitemap"
    ? PUBLIC_PAGE_CATALOG.filter((p) => p.indexable).reduce<Record<string, PublicPageEntry[]>>((acc, item) => {
        if (!acc[item.section]) acc[item.section] = [];
        acc[item.section].push(item);
        return acc;
      }, {})
    : null;

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="header-top">
          <div className="brand-group">
            <a
              href="/platform"
              onClick={(e) => handleNavClick(e, "/platform")}
              style={{ display: "flex", alignItems: "center", gap: "0.75rem", color: "inherit", textDecoration: "none" }}
            >
              <div className="brand-logo" aria-hidden="true">
                <span className="logo-symbol">Ω</span>
              </div>
              <div>
                <div className="brand-title">ZOIKO ABATE</div>
                <div className="brand-subtitle">Workplace Psychosocial-Risk &amp; Work-Design Infrastructure</div>
              </div>
            </a>
          </div>
          <div className="header-status">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate("/login")}>
              Workspace Sign In
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate("/request-demo")}>
              Request a Demo
            </button>
          </div>
        </div>

        <nav className="header-context-bar" aria-label="Public Site Navigation" style={{ flexWrap: "wrap", gap: "0.5rem 1rem" }}>
          {TOP_NAV_LINKS.map((link) => (
            <a
              key={link.path}
              href={link.path}
              onClick={(e) => handleNavClick(e, link.path)}
              aria-current={page.path === link.path ? "page" : undefined}
              style={{
                fontWeight: page.path === link.path ? 700 : 500,
                textDecoration: page.path === link.path ? "underline" : "none",
                color: "var(--ivory, #F6F4EF)",
                fontSize: "0.9rem"
              }}
            >
              {link.label}
            </a>
          ))}
        </nav>
      </header>

      <main id="content" className="app-main" style={{ maxWidth: "960px", margin: "1.5rem auto", padding: "0 1rem" }}>
        <nav aria-label="Breadcrumb" style={{ marginBottom: "0.75rem", fontSize: "0.85rem" }}>
          <a href="/platform" onClick={(e) => handleNavClick(e, "/platform")}>Home</a>
          {(() => {
            const segs = page.path.split("/").filter(Boolean);
            return segs.map((seg, i) => {
              const target = `/${segs.slice(0, i + 1).join("/")}`;
              const label = i === segs.length - 1
                ? page.h1
                : seg.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
              const isLast = i === segs.length - 1;
              return (
                <React.Fragment key={target}>
                  {" / "}
                  {isLast ? (
                    <span aria-current="page"><strong>{label}</strong></span>
                  ) : (
                    <a href={target} onClick={(e) => handleNavClick(e, target)}>{label}</a>
                  )}
                </React.Fragment>
              );
            });
          })()}
        </nav>

        <article className="ds-card">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
            <span className="monospace-badge">{page.section}</span>
            <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
              {page.plane === "A" && <PlaneBadge plane="A" />}
              {page.plane === "B" && <PlaneBadge plane="B" />}
              {page.plane === "BOTH" && (
                <>
                  <PlaneBadge plane="A" />
                  <PlaneBadge plane="B" />
                </>
              )}
              {!page.indexable && <span className="monospace-badge">noindex</span>}
            </div>
          </div>

          <h1 style={{ marginTop: "0.75rem", marginBottom: "0.5rem" }}>{page.h1}</h1>
          <p style={{ fontSize: "1.05rem", lineHeight: 1.55 }}>{page.lead}</p>

          <section aria-labelledby="key-principles-heading" style={{ marginTop: "1.25rem" }}>
            <h2 id="key-principles-heading" style={{ fontSize: "1.1rem" }}>Key Architectural Guarantees</h2>
            <ul style={{ display: "grid", gap: "0.5rem", paddingLeft: "1.25rem" }}>
              {page.highlights.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>

          {page.limitationsNote && (
            <aside role="note" className="ethical-callout" style={{ marginTop: "1.25rem" }}>
              <strong>Scope &amp; Evidence Limitation:</strong> {page.limitationsNote}
            </aside>
          )}

          {(page.kind === "form" || page.kind === "participate") && (
            <form onSubmit={(e) => void handleFormSubmit(e)} style={{ marginTop: "1.5rem", display: "grid", gap: "0.85rem", maxWidth: "560px" }}>
              {page.kind === "form" && (
                <>
                  <div>
                    <label htmlFor="pub-email" className="context-label" style={{ display: "block", marginBottom: "0.25rem" }}>
                      Business Email
                    </label>
                    <input
                      id="pub-email"
                      type="email"
                      className="select-control"
                      style={{ width: "100%" }}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="pub-org" className="context-label" style={{ display: "block", marginBottom: "0.25rem" }}>
                      Organization Name
                    </label>
                    <input
                      id="pub-org"
                      type="text"
                      className="select-control"
                      style={{ width: "100%" }}
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      required
                    />
                  </div>
                </>
              )}

              <div>
                <label htmlFor="pub-notes" className="context-label" style={{ display: "block", marginBottom: "0.25rem" }}>
                  {page.kind === "participate" ? "Structured Work-Condition Observation (Cohort Consultation)" : "Details (Safe Metadata Only)"}
                </label>
                <textarea
                  id="pub-notes"
                  className="select-control"
                  style={{ width: "100%", minHeight: "96px" }}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  required
                />
              </div>

              <label style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start" }}>
                <input
                  type="checkbox"
                  checked={noEmployeeData}
                  onChange={(e) => setNoEmployeeData(e.target.checked)}
                />
                <span>
                  I confirm this submission contains no personal employee records, medical information, or confidential client material.
                </span>
              </label>

              {formError && (
                <p role="alert" style={{ margin: 0, color: "#A83828", fontWeight: 600 }}>
                  {formError}
                </p>
              )}

              <div>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? "Submitting..." : "Submit"}
                </button>
              </div>
            </form>
          )}

          {groupedSitemap && (
            <section aria-label="Published URL Directory" style={{ marginTop: "1.5rem", display: "grid", gap: "1.25rem" }}>
              {Object.entries(groupedSitemap).map(([sectionName, entries]) => (
                <div key={sectionName}>
                  <h2 style={{ fontSize: "1rem", marginBottom: "0.4rem" }}>{sectionName}</h2>
                  <ul style={{ display: "grid", gap: "0.3rem", paddingLeft: "1.25rem", margin: 0 }}>
                    {entries.map((entry) => (
                      <li key={entry.path}>
                        <a href={entry.path} onClick={(e) => handleNavClick(e, entry.path)}>
                          {entry.h1}
                        </a>{" "}
                        <code style={{ fontSize: "0.8rem" }}>{entry.path}</code>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )}

          {page.relatedPaths && page.relatedPaths.length > 0 && (
            <section aria-label="Related Pages" style={{ marginTop: "1.5rem", paddingTop: "1rem", borderTop: "1px solid rgba(43,27,56,0.12)" }}>
              <h2 style={{ fontSize: "0.95rem", marginTop: 0 }}>Explore Next</h2>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                {page.relatedPaths.map((rp) => {
                  const target = PUBLIC_PAGE_CATALOG.find((c) => c.path === rp);
                  return (
                    <button
                      key={rp}
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onNavigate(rp)}
                    >
                      {target ? target.h1 : rp}
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </article>
      </main>

      <footer
        style={{
          marginTop: "2rem",
          padding: "1.25rem 1.5rem",
          borderTop: "1px solid rgba(43,27,56,0.15)",
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.75rem",
          fontSize: "0.85rem"
        }}
      >
        <nav aria-label="Footer Navigation" style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem 1rem", alignItems: "center" }}>
          {FOOTER_LINKS.map((link) => (
            <a key={link.path} href={link.path} onClick={(e) => handleNavClick(e, link.path)}>
              {link.label}
            </a>
          ))}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setCookieModalOpen(true)}
          >
            Cookie Settings
          </button>
        </nav>
        <span className="muted">Zoiko Abate &middot; Change the work. Not the worker.</span>
      </footer>

      <CookieConsentModal open={cookieModalOpen} onClose={() => setCookieModalOpen(false)} />
    </div>
  );
}
