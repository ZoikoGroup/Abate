// frontend/src/components/Tabs/outcomes/outcomesConstants.ts
// Shared constants for Stage 9 Outcomes (Plane B) and AI-Change Assessment (Screens 26–27).
import type { AiChangeStage } from "../../../api/client";

export const AI_CHANGE_STAGES: AiChangeStage[] = [
  "REGISTERED",
  "BASELINE",
  "DETECT",
  "ATTRIBUTE",
  "CONTROL",
  "VERIFY",
  "PERFORMANCE_REVIEW",
  "CLOSED"
];
