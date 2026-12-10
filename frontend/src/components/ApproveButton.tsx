// frontend/src/components/ApproveButton.tsx
// Phase 4 Step 4.2: Version-bound approval button with stable per-intent Idempotency-Key,
// If-Match optimistic concurrency check, server-computed allowedActions gating, and 409 alert.
import React, { useRef, useState } from "react";
import { api, ApiError } from "../api/client";

export interface ApproveControlTarget {
  id: string;
  version: number;
  etag?: string;
  allowedActions: string[];
}

export interface ApproveButtonProps {
  control: ApproveControlTarget;
  token: string;
  onApproved?: () => void;
}

export const ApproveButton: React.FC<ApproveButtonProps> = ({ control, token, onApproved }) => {
  const [state, setState] = useState<"idle" | "saving" | "conflict" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const intentKey = `${control.id}:v${control.version}`;
  const idempotencyKeyRef = useRef<{ intent: string; key: string } | null>(null);

  // Server decides, UI renders: never display Approve unless allowedActions includes it
  const canApprove = control.allowedActions.includes("approve") || control.allowedActions.includes("control.approve");
  if (!canApprove) {
    return null;
  }

  async function handleClick() {
    if (!idempotencyKeyRef.current || idempotencyKeyRef.current.intent !== intentKey) {
      idempotencyKeyRef.current = {
        intent: intentKey,
        key:
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `approve-${control.id}-v${control.version}`
      };
    }
    setState("saving");
    setErrorMessage(null);
    try {
      await api(`/api/v2/controls/${control.id}/approve`, {
        method: "POST",
        token,
        idempotencyKey: idempotencyKeyRef.current.key,
        headers: {
          "If-Match": control.etag || `"${control.version}"`
        },
        body: JSON.stringify({})
      });
      setState("idle");
      onApproved?.();
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 409) {
        setState("conflict");
      } else {
        setState("error");
        setErrorMessage(err instanceof Error ? err.message : "Approval could not be completed.");
      }
    }
  }

  return (
    <div style={{ display: "inline-flex", flexDirection: "column", gap: "0.35rem" }}>
      <button
        type="button"
        className="btn btn-primary btn-sm"
        onClick={() => void handleClick()}
        disabled={state === "saving"}
      >
        {state === "saving" ? `Approving v${control.version}...` : `Approve version ${control.version}`}
      </button>
      {state === "conflict" && (
        <p role="alert" style={{ margin: 0, fontSize: "0.82rem", color: "#A83828" }}>
          This changed while you were reviewing. Reload to review the updated changes and approve again.
        </p>
      )}
      {state === "error" && errorMessage && (
        <p role="alert" style={{ margin: 0, fontSize: "0.82rem", color: "#A83828" }}>
          {errorMessage}
        </p>
      )}
    </div>
  );
}
