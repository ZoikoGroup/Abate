// frontend/src/components/Tabs/ai/AiKillSwitchesPanel.tsx
// Stage 8, Screen 25 — Action Provider Mode indicator and multi-level AI/Action kill switches.
import type { KillSwitchRecord } from "../../../api/client";
import { Badge, Card } from "../../ui";
import { AI_KILL_SWITCH_SCOPES } from "./aiConstants";

export interface AiKillSwitchesPanelProps {
  killSwitches: KillSwitchRecord[];
  actionProviderMode: "live" | "simulation";
  devTokenEnabled: boolean;
  loading: boolean;
  onToggleKillSwitch: (scope: string, currentActive: boolean) => void | Promise<void>;
}

export function AiKillSwitchesPanel({
  killSwitches,
  actionProviderMode,
  devTokenEnabled,
  loading,
  onToggleKillSwitch
}: AiKillSwitchesPanelProps) {
  return (
    <Card
      title="Kill Switches & Safety Controls"
      subtitle="Multi-level kill switches override tenant quotas and isolate models, use cases, or external tools immediately."
      actions={
        <div className="ds-toolbar-row">
          <span
            className="badge"
            data-testid="action-provider-mode-badge"
            style={{
              background: actionProviderMode === "live" ? "#991B1B" : "#2B1B38",
              color: "#F6F4EF",
              fontWeight: 700,
              fontSize: "0.72rem",
              padding: "0.25rem 0.55rem"
            }}
          >
            {actionProviderMode === "live"
              ? "External Actions: Live (allow-listed)"
              : "External Actions: Simulation (off by default)"}
          </span>
          <Badge tone="coral">OPERATIONS LEVEL</Badge>
        </div>
      }
    >
      <div
        id="ai-kill-switches"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(260px, 100%), 1fr))",
          gap: "1rem"
        }}
      >
        {AI_KILL_SWITCH_SCOPES.map((item) => {
          const ks = killSwitches.find((k) => k.scope === item.scope);
          const active = Boolean(ks?.active);
          return (
            <div
              key={item.scope}
              style={{
                background: active ? "#FEF2F2" : "var(--ds-ivory-50, #F8FAFC)",
                border: `1px solid ${active ? "#FCA5A5" : "var(--ds-border, #E2E8F0)"}`,
                borderRadius: "8px",
                padding: "0.85rem"
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", marginBottom: "0.4rem" }}>
                <span style={{ fontSize: "0.875rem", fontWeight: 700, color: "var(--ds-aubergine-900, #1F122B)" }}>{item.title}</span>
                <Badge tone={active ? "danger" : "success"}>
                  {active ? "ACTIVE (DISABLED)" : "INACTIVE (ONLINE)"}
                </Badge>
              </div>
              <p style={{ fontSize: "0.775rem", color: "var(--ds-ink-600, #475569)", margin: "0 0 0.65rem 0" }}>{item.desc}</p>
              {devTokenEnabled ? (
                <button
                  type="button"
                  onClick={() => void onToggleKillSwitch(item.scope, active)}
                  disabled={loading}
                  className={`btn btn-sm ${active ? "btn-secondary" : "btn-danger"}`}
                  style={{ width: "100%", fontSize: "0.75rem" }}
                >
                  {active ? "Re-enable Service" : "Kill / Disable Immediately"}
                </button>
              ) : (
                <div className="text-sm text-muted" style={{ fontSize: "0.75rem" }}>
                  Read-only for tenant sessions (<code>canToggle: false</code>). Use <strong>Operations &amp; Support</strong> with a Support OIDC JWT.
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
