// backend/src/domains/control/state-machine.ts
import { ControlState } from "../../contracts/control";

export type Role =
  | "RISK_OWNER"
  | "CONTROL_OWNER"
  | "APPROVER"
  | "REVIEWER"
  | "MEMBER"
  | "INGESTION_OPERATOR";

export interface TransitionRule {
  from: ControlState;
  to: ControlState;
  role: Role;
  guardName: string;
}

/**
 * State machine as data: Playbook B4 §3.
 * Encodes all valid transitions between control lifecycle states.
 * Invalid transitions fail closed with CONFLICT.
 */
export const RULES: TransitionRule[] = [
  {
    from: "DRAFT",
    to: "PROPOSED",
    role: "RISK_OWNER",
    guardName: "hasHazardAndAcceptedCause"
  },
  {
    from: "PROPOSED",
    to: "APPROVAL_REQUIRED",
    role: "RISK_OWNER",
    guardName: "policyResolved"
  },
  {
    from: "APPROVAL_REQUIRED",
    to: "APPROVED",
    role: "APPROVER",
    guardName: "approvalBindsCurrentVersion"
  },
  {
    from: "APPROVED",
    to: "IMPLEMENTING",
    role: "CONTROL_OWNER",
    guardName: "authorityStillValid"
  },
  {
    from: "IMPLEMENTING",
    to: "IMPLEMENTED",
    role: "CONTROL_OWNER",
    guardName: "implementationEvidenceExists"
  },
  {
    from: "IMPLEMENTED",
    to: "VERIFYING",
    role: "RISK_OWNER",
    guardName: "observationWindowReady"
  },
  {
    from: "VERIFYING",
    to: "CLOSED",
    role: "REVIEWER",
    guardName: "reviewerConclusionRecorded"
  },
  {
    from: "CLOSED",
    to: "REOPENED",
    role: "RISK_OWNER",
    guardName: "recurrenceEvidence"
  }
];

export function canTransition(from: ControlState, to: ControlState): boolean {
  return RULES.some((r) => r.from === from && r.to === to);
}

/**
 * computeAllowedActions: Server-computed UI contract.
 * The server computes what the actor may do based on role, state, and current version.
 * The frontend renders these; it never decides permissions.
 */
export function computeAllowedActions(
  state: ControlState,
  role: string,
  options: {
    isOwner: boolean;
    hasApproval: boolean;
    hasReceipt: boolean;
    hasEvaluation: boolean;
  }
): string[] {
  const normalizedRole = String(role || "").toUpperCase();
  if (normalizedRole === "VIEWER" || normalizedRole === "WORKER_REP" || normalizedRole === "OUTCOME_ANALYST") {
    return [];
  }
  const canEdit = ["RISK_OWNER", "CONTROL_OWNER", "REVIEWER", "EMPLOYER_ADMIN"].includes(normalizedRole);
  const canApprove = normalizedRole === "APPROVER" || normalizedRole === "RISK_OWNER";
  const canImplement = ["RISK_OWNER", "CONTROL_OWNER", "IMPLEMENTATION_OWNER", "EMPLOYER_ADMIN"].includes(normalizedRole);
  const canVerify = ["RISK_OWNER", "REVIEWER", "RISK_REVIEWER", "APPROVER", "EMPLOYER_ADMIN"].includes(normalizedRole);

  const actions: string[] = [];

  switch (state) {
    case "DRAFT":
      if (canEdit) actions.push("submit", "edit");
      break;

    case "PROPOSED":
      if (canApprove) actions.push("approve");
      if (canEdit) actions.push("request_approval", "edit");
      break;

    case "APPROVAL_REQUIRED":
      if (canApprove) actions.push("approve", "request_changes");
      if (canEdit) actions.push("edit");
      break;

    case "APPROVED":
      if (options.hasApproval && canImplement) {
        actions.push("start_implementation", "record_implementation");
      }
      if (canEdit) actions.push("edit");
      break;

    case "IMPLEMENTING":
      if (canImplement) actions.push("record_implementation");
      if (canEdit) actions.push("edit");
      break;

    case "IMPLEMENTED":
      if (canVerify || canEdit) actions.push("pin_plan", "start_verification");
      if (canEdit) actions.push("edit");
      break;

    case "VERIFYING":
      // reopen is only valid from CLOSED (the /reopen route refuses VERIFYING)
      if (canVerify) actions.push("conclude");
      break;

    case "CLOSED":
      if (canVerify) actions.push("reopen");
      break;

    case "REOPENED":
      if (canApprove) actions.push("approve");
      if (canEdit) actions.push("edit");
      break;

    default:
      break;
  }

  return actions;
}

