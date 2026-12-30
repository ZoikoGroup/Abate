// frontend/src/components/Tabs/tenant-admin/TenantAdminAccountPanel.tsx
// Stage 10, Screen 39 — Tenant Display Time Zone, Sessions & Notification Preferences.
import { COMMON_TIMEZONES, formatTenantDateTime } from "../../../utils/datetime";
import { OnboardingWizardPanel } from "../OnboardingWizardPanel";

export interface TenantAdminAccountPanelProps {
  token: string | null;
  selectedTimezone: string;
  onChangeSelectedTimezone: (tz: string) => void;
  savingTimezone: boolean;
  previewTimestamp: string;
  onSaveTimezone: () => void | Promise<void>;
}

export function TenantAdminAccountPanel({
  token,
  selectedTimezone,
  onChangeSelectedTimezone,
  savingTimezone,
  previewTimestamp,
  onSaveTimezone
}: TenantAdminAccountPanelProps) {
  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      <section className="ds-card" aria-labelledby="tenant-tz-heading">
        <h3 id="tenant-tz-heading" style={{ marginTop: 0 }}>Tenant Display Time Zone (en-GB)</h3>
        <p className="card-desc">
          Timestamps across the workspace are displayed in <code>en-GB</code> format with the active zone name.
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center" }}>
          <label htmlFor="tenant-timezone-select" className="text-sm">
            Display Time Zone
          </label>
          <select
            id="tenant-timezone-select"
            className="form-input"
            value={selectedTimezone}
            onChange={(e) => onChangeSelectedTimezone(e.target.value)}
          >
            {COMMON_TIMEZONES.map((tz) => (
              <option key={tz.value} value={tz.value}>{tz.label}</option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={savingTimezone}
            onClick={() => void onSaveTimezone()}
          >
            {savingTimezone ? "Saving..." : "Save Time Zone"}
          </button>
          <span className="text-sm text-muted">
            Preview: <strong>{formatTenantDateTime(previewTimestamp, selectedTimezone)}</strong>
          </span>
        </div>
      </section>
      <OnboardingWizardPanel token={token} mode="account" />
    </div>
  );
}
