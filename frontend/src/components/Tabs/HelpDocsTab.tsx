// frontend/src/components/Tabs/HelpDocsTab.tsx
// In-app Glossary, "What We Never Collect" boundary panel, and self-hosted OpenAPI 3.1 Reference.
// Zero external CDN dependencies (CSP script-src 'self' clean) and zero overclaim wording.
import { useEffect, useMemo, useState } from "react";
import { StateView, type ViewState } from "../StateView";
import { PageHeader } from "../ui";

interface GlossaryEntry {
  term: string;
  plane?: string;
  definition: string;
}

const GLOSSARY_ENTRIES: readonly GlossaryEntry[] = [
  {
    term: "Release",
    plane: "Privacy Engine",
    definition:
      "A governed, immutable cohort measurement snapshot compiled through the privacy engine after passing minimum cohort size, complement, and dominance checks. Every hazard and control record cites an explicit release ID rather than raw work facts."
  },
  {
    term: "Cohort",
    plane: "Privacy Engine",
    definition:
      "An organizational group (such as a practice group, division, or site) with enough distinct active contributors to meet the tenant privacy floor (n >= 10) without enabling single-person identification."
  },
  {
    term: "Suppressed",
    plane: "Privacy Engine",
    definition:
      "A uniform UNAVAILABLE state returned whenever a requested slice fails the privacy floor, complement check, or dominance rule. Suppressed responses never disclose underlying counts, exact reasons, or partial values."
  },
  {
    term: "Plane A (Risk Assurance)",
    plane: "Plane A",
    definition:
      "The core psychosocial-risk governance plane covering privacy-safe cohort measurements, hazard identification, cause review, control lifecycle, verification, retention, and immutable evidence packages."
  },
  {
    term: "Plane B (Work-Design Outcomes)",
    plane: "Plane B",
    definition:
      "An optional, strictly separated plane for organizational work-design outcome evaluations and AI-change assessments. Plane B is disabled by default and can never write to, alter, or bypass Plane A risk controls."
  },
  {
    term: "Decision Envelope",
    plane: "Governance",
    definition:
      "The versioned policy, jurisdiction, and role context recorded alongside a governance decision so reviewers can verify which rules and authority were active when an approval or disposition occurred."
  },
  {
    term: "Transfer of Risk",
    plane: "Governance",
    definition:
      "A review safeguard highlighting when a proposed control shifts workload or pressure from one team onto another instead of addressing the structural root cause."
  }
];

const NEVER_COLLECT_ITEMS: ReadonlyArray<{ category: string; neverCollected: string; why: string }> = [
  {
    category: "Message & Email Content",
    neverCollected: "Slack/Teams messages, email subjects or bodies, meeting titles, attachments, or chat transcripts.",
    why: "Zoiko Abate measures structural work patterns (such as out-of-hours cadence), never communication content."
  },
  {
    category: "Employee Surveillance Telemetry",
    neverCollected: "Keystrokes, screenshots, webcam feeds, mouse movement, browser URLs, or active window titles.",
    why: "Surveillance signals are constitutionally prohibited and rejected fail-closed at the ingestion boundary."
  },
  {
    category: "Individual Scores & Rankings",
    neverCollected: "Person-level dashboards, individual burnout scores, stack rankings, or manager drill-downs to one person.",
    why: "All outputs are cohort-level releases protected by minimum group size, complement, and dominance rules."
  },
  {
    category: "Sentiment & Clinical Data",
    neverCollected: "Sentiment mining, tone analysis, medical records, occupational health files, or psychological diagnoses.",
    why: "Abate evaluates work-design hazards, not personal medical or emotional profiling."
  }
];

interface OpenApiSpecShape {
  openapi?: string;
  info?: { title?: string; version?: string; description?: string };
  paths?: Record<string, Record<string, { tags?: string[]; summary?: string; parameters?: Array<{ name: string; in: string; required?: boolean }> }>>;
}

interface FlatOperation {
  method: string;
  path: string;
  tag: string;
  summary: string;
  params: string[];
}

export function HelpDocsTab() {
  const [spec, setSpec] = useState<OpenApiSpecShape | null>(null);
  const [loadingSpec, setLoadingSpec] = useState(true);
  const [specError, setSpecError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedTag, setSelectedTag] = useState("ALL");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/openapi.json", { credentials: "same-origin" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as OpenApiSpecShape;
      })
      .then((data) => {
        if (!cancelled) {
          setSpec(data);
          setSpecError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setSpecError(err instanceof Error ? err.message : "Could not load OpenAPI specification.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSpec(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const operations = useMemo<FlatOperation[]>(() => {
    if (!spec?.paths) return [];
    const out: FlatOperation[] = [];
    for (const [p, methods] of Object.entries(spec.paths)) {
      for (const [m, op] of Object.entries(methods || {})) {
        const upper = m.toUpperCase();
        if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(upper)) continue;
        out.push({
          method: upper,
          path: `/api/v2${p}`,
          tag: op.tags?.[0] || "General",
          summary: op.summary || "",
          params: (op.parameters || []).map((param) => `${param.name} (${param.in})`)
        });
      }
    }
    return out;
  }, [spec]);

  const tags = useMemo(() => {
    const set = new Set<string>(operations.map((o) => o.tag));
    return ["ALL", ...Array.from(set).sort()];
  }, [operations]);

  const filteredOps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return operations.filter((op) => {
      if (selectedTag !== "ALL" && op.tag !== selectedTag) return false;
      if (!q) return true;
      return (
        op.path.toLowerCase().includes(q) ||
        op.summary.toLowerCase().includes(q) ||
        op.tag.toLowerCase().includes(q) ||
        op.method.toLowerCase().includes(q)
      );
    });
  }, [operations, search, selectedTag]);

  const apiViewState: ViewState = loadingSpec
    ? { kind: "loading", message: "Loading OpenAPI 3.1 contract..." }
    : specError
      ? { kind: "failed", requestId: "openapi-load", message: specError }
      : filteredOps.length === 0
        ? { kind: "empty", reason: "No API operations match your search filter." }
        : { kind: "ok" };

  return (
    <div className="tab-pane ds-stack">
      <PageHeader
        title="Help & API Reference"
        description="Plain-English glossary, collection boundaries, and self-hosted OpenAPI 3.1 contract."
      />
      <section className="ds-card" aria-labelledby="help-glossary-heading">
        <div className="card-header">
          <div>
            <h3 id="help-glossary-heading">Glossary of Core Concepts</h3>
            <p className="card-desc">
              Plain-English definitions for the privacy, governance, and architectural terms used across Zoiko Abate.
            </p>
          </div>
          <span className="badge badge-aubergine">LEGAL REVIEW READY</span>
        </div>

        <dl style={{ display: "grid", gap: "0.85rem", margin: 0 }}>
          {GLOSSARY_ENTRIES.map((item) => (
            <div
              key={item.term}
              style={{
                padding: "0.75rem 1rem",
                border: "1px solid var(--border-color, #E2E8F0)",
                borderRadius: "6px"
              }}
            >
              <dt style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.25rem" }}>
                <span>{item.term}</span>
                {item.plane && <span className="badge badge-dark">{item.plane}</span>}
              </dt>
              <dd style={{ margin: 0, fontSize: "0.92rem", lineHeight: 1.5 }}>{item.definition}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="ds-card" aria-labelledby="help-never-collect-heading">
        <div className="card-header">
          <div>
            <h3 id="help-never-collect-heading">What We Never Collect</h3>
            <p className="card-desc">
              Hard architectural boundaries enforced at ingestion schemas, database roles, and the privacy engine.
            </p>
          </div>
          <span className="badge badge-coral">PROHIBITED BY DESIGN</span>
        </div>

        <div className="table-responsive" tabIndex={0} role="region" aria-label="Categories of data never collected">
          <table className="ds-table">
            <caption className="sr-only">Categories of data Zoiko Abate never collects</caption>
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col">Never Collected or Stored</th>
                <th scope="col">Architectural Reason</th>
              </tr>
            </thead>
            <tbody>
              {NEVER_COLLECT_ITEMS.map((row) => (
                <tr key={row.category}>
                  <td><strong>{row.category}</strong></td>
                  <td>{row.neverCollected}</td>
                  <td className="text-sm">{row.why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ds-card" aria-labelledby="help-api-ref-heading">
        <div className="card-header">
          <div>
            <h3 id="help-api-ref-heading">API Reference (OpenAPI {spec?.openapi || "3.1"})</h3>
            <p className="card-desc">
              Generated directly from <code>GET /api/openapi.json</code> ({operations.length} operations). Zero external CDN scripts.
            </p>
          </div>
          <a
            href="/api/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary btn-sm"
          >
            Download openapi.json
          </a>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.75rem" }}>
          <input
            type="search"
            className="form-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search path, method, or summary..."
            aria-label="Search API operations"
            style={{ minWidth: "240px", flex: "1 1 240px" }}
          />
          <select
            className="form-input"
            value={selectedTag}
            onChange={(e) => setSelectedTag(e.target.value)}
            aria-label="Filter API operations by domain tag"
          >
            {tags.map((t) => (
              <option key={t} value={t}>
                {t === "ALL" ? "All Domains" : t}
              </option>
            ))}
          </select>
        </div>

        <StateView state={apiViewState}>
          <div className="table-responsive" tabIndex={0} role="region" aria-label="OpenAPI Operations Table">
            <table className="ds-table">
              <caption className="sr-only">Zoiko Abate API Reference</caption>
              <thead>
                <tr>
                  <th scope="col">Method</th>
                  <th scope="col">Endpoint</th>
                  <th scope="col">Domain</th>
                  <th scope="col">Summary</th>
                </tr>
              </thead>
              <tbody>
                {filteredOps.map((op) => (
                  <tr key={`${op.method}:${op.path}`}>
                    <td>
                      <span className={`badge ${op.method === "GET" ? "badge-success" : op.method === "DELETE" ? "badge-coral" : "badge-aubergine"}`}>
                        {op.method}
                      </span>
                    </td>
                    <td className="monospace text-sm">{op.path}</td>
                    <td className="text-sm">{op.tag}</td>
                    <td className="text-sm">{op.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </StateView>
      </section>
    </div>
  );
}
