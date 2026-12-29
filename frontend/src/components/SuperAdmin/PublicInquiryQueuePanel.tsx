// frontend/src/components/SuperAdmin/PublicInquiryQueuePanel.tsx
// Platform Admin queue for public inquiries (GET /api/v2/admin/inquiries).
// Security:
// - Strictly plain React text rendering (zero dangerouslySetInnerHTML).
// - Emails are masked server-side; raw message bodies are not returned on the list endpoint.
// - Retention is a 90-day placeholder pending DPO approval.

import { useState, useEffect, useCallback } from "react";
import {
  fetchAdminInquiries,
  updateAdminInquiryStatus,
  ApiError,
  type AdminPublicInquiryRecord
} from "../../api/client";

interface PublicInquiryQueuePanelProps {
  adminToken: string;
}

export function PublicInquiryQueuePanel({ adminToken }: PublicInquiryQueuePanelProps) {
  const [items, setItems] = useState<AdminPublicInquiryRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [reasonById, setReasonById] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminInquiries(adminToken, statusFilter || undefined);
      setItems(res.items);
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : "Failed to load public inquiries.");
    } finally {
      setLoading(false);
    }
  }, [adminToken, statusFilter]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchAdminInquiries(adminToken, statusFilter || undefined);
        if (!cancelled) {
          setItems(res.items);
          setError(null);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "Failed to load public inquiries.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adminToken, statusFilter]);

  const handleStatusUpdate = async (id: string, nextStatus: "REVIEWED" | "CLOSED") => {
    const reason = (reasonById[id] || "").trim();
    if (reason.length < 5) {
      setError("Enter a review reason (at least 5 characters) before updating inquiry status.");
      return;
    }
    setBusyId(id);
    setError(null);
    try {
      await updateAdminInquiryStatus(id, nextStatus, reason, adminToken);
      setReasonById((prev) => ({ ...prev, [id]: "" }));
      await load();
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : "Failed to update inquiry status.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="ds-card" aria-labelledby="public-inquiries-heading">
      <div className="card-header">
        <div>
          <h2 id="public-inquiries-heading">Public Inquiries Queue</h2>
          <p className="card-desc">
            Internet-facing contact, data-rights, security, and support intake (insert-only <code>abate_public_intake</code>).
            Emails are masked server-side. Retention window (90 days) is a placeholder awaiting DPO sign-off.
          </p>
        </div>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
          <label htmlFor="inquiry-status-filter" className="context-label">Status:</label>
          <select
            id="inquiry-status-filter"
            className="select-control"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All</option>
            <option value="RECEIVED">Received</option>
            <option value="REVIEWED">Reviewed</option>
            <option value="CLOSED">Closed</option>
          </select>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()} disabled={loading}>
            {loading ? "Loading..." : "Refresh"}
          </button>
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert" style={{ marginTop: "0.75rem" }}>
          {error}
        </div>
      )}

      {items.length === 0 && !loading ? (
        <p role="status" style={{ marginTop: "1rem", color: "#4A5568" }}>
          No public inquiries match the selected status.
        </p>
      ) : (
        <div className="ds-table-wrap" style={{ marginTop: "0.75rem" }}>
          <table className="ds-table" style={{ width: "100%" }}>
            <thead>
              <tr>
                <th>Received</th>
                <th>Category</th>
                <th>Source Path</th>
                <th>Organization</th>
                <th>Contact (Masked)</th>
                <th>Status</th>
                <th>Retain Until</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>{new Date(item.createdAt).toISOString().slice(0, 19).replace("T", " ")} UTC</td>
                  <td><code>{item.category}</code></td>
                  <td>{item.sourcePath}</td>
                  <td>{item.organizationName || "—"}</td>
                  <td>{item.maskedEmail || "—"}</td>
                  <td><span className="badge">{item.status}</span></td>
                  <td>{new Date(item.retainUntil).toISOString().slice(0, 10)}</td>
                  <td>
                    {item.status !== "CLOSED" ? (
                      <div style={{ display: "flex", gap: "0.35rem", alignItems: "center", flexWrap: "wrap" }}>
                        <input
                          type="text"
                          className="input-control"
                          aria-label={`Review reason for inquiry ${item.id}`}
                          placeholder="Reason (min 5 chars)"
                          value={reasonById[item.id] || ""}
                          onChange={(e) => setReasonById((prev) => ({ ...prev, [item.id]: e.target.value }))}
                          style={{ minWidth: "140px", fontSize: "0.78rem" }}
                        />
                        {item.status === "RECEIVED" && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={busyId === item.id}
                            onClick={() => void handleStatusUpdate(item.id, "REVIEWED")}
                          >
                            Mark Reviewed
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busyId === item.id}
                          onClick={() => void handleStatusUpdate(item.id, "CLOSED")}
                        >
                          Close
                        </button>
                      </div>
                    ) : (
                      <span style={{ color: "#64748B", fontSize: "0.8rem" }}>Closed</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
