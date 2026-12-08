// frontend/src/components/AccessDeniedScreen.tsx
// Uniform safe access-denied view that never reveals whether a tenant or resource exists.
interface AccessDeniedScreenProps {
  reason?: string | null;
  requestId?: string | null;
  onReturnToSignIn: () => void;
  onRequestDemo?: () => void;
}

export function AccessDeniedScreen({
  reason,
  requestId,
  onReturnToSignIn,
  onRequestDemo
}: AccessDeniedScreenProps) {
  return (
    <main className="main-content" style={{ maxWidth: 640, margin: "2.5rem auto" }}>
      <section className="card" aria-labelledby="access-denied-heading" role="region">
        <div style={{ marginBottom: "1rem" }}>
          <span className="badge badge-coral">ACCESS DENIED</span>
          <h1 id="access-denied-heading" style={{ color: "#2B1B38", margin: "0.5rem 0 0.35rem" }}>
            Workspace Access Unavailable
          </h1>
          <p style={{ margin: 0, color: "#2F343A", lineHeight: 1.6 }}>
            {reason ||
              "Access to the requested workspace cannot be granted. Your account may not have an active membership or may require an invitation from your Tenant Administrator."}
          </p>
          {requestId && (
            <p className="monospace" style={{ marginTop: "0.5rem", fontSize: "0.8rem", color: "#475569" }}>
              Support Reference (X-Request-Id): {requestId}
            </p>
          )}
        </div>

        <div
          role="note"
          style={{
            background: "#F5F2F8",
            borderLeft: "4px solid #2B1B38",
            padding: "0.75rem 1rem",
            borderRadius: 4,
            fontSize: "0.875rem",
            color: "#2F343A",
            marginBottom: "1.25rem"
          }}
        >
          For tenant isolation and security, Zoiko Abate returns a uniform message whenever a workspace membership is missing,
          expired, or outside your authorized scope.
        </div>

        <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
          <button type="button" className="btn btn-primary" onClick={onReturnToSignIn}>
            Return to Sign In
          </button>
          {onRequestDemo && (
            <button type="button" className="btn btn-secondary" onClick={onRequestDemo}>
              Request a Pilot Demo
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
