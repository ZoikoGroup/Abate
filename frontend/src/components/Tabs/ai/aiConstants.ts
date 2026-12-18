// frontend/src/components/Tabs/ai/aiConstants.ts
// Shared kill-switch metadata for Stage 8 Bounded AI & Safe Actions panels.

export const AI_KILL_SWITCH_SCOPES = [
  { scope: "all_ai", title: "Global AI Master Switch", desc: "Instantly shuts down all AI endpoints across all tenants." },
  { scope: "use_case:explain_release", title: "Explain Release Use-Case", desc: "Disables explanation generation while leaving other features active." },
  { scope: "use_case:draft_cause", title: "Draft Cause Use-Case", desc: "Disables AI organizational cause hypothesis drafting." },
  { scope: "use_case:draft_control", title: "Draft Control Use-Case", desc: "Disables AI control parameter drafting." },
  { scope: "use_case:ai_change_suggest", title: "AI-Change Hazard Suggestions", desc: "Disables AI candidate hazard suggestions for AI-change profiles." },
  { scope: "tool:ticket_notification", title: "Ticket Notification Tool", desc: "Disables external action broker ticket dispatching." }
] as const;
