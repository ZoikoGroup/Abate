// frontend/src/utils/datetime.ts
// Tenant-scoped en-GB date/time formatting with explicit time zone name (e.g. GMT / BST / UTC).

export const DEFAULT_TENANT_TIMEZONE = "Europe/London";

export const COMMON_TIMEZONES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "Europe/London", label: "Europe/London (UK — GMT/BST)" },
  { value: "UTC", label: "UTC (Coordinated Universal Time)" },
  { value: "Europe/Dublin", label: "Europe/Dublin (Ireland — GMT/IST)" },
  { value: "Europe/Paris", label: "Europe/Paris (CET/CEST)" },
  { value: "Europe/Berlin", label: "Europe/Berlin (CET/CEST)" },
  { value: "America/New_York", label: "America/New_York (ET)" },
  { value: "America/Chicago", label: "America/Chicago (CT)" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles (PT)" },
  { value: "Asia/Singapore", label: "Asia/Singapore (SGT)" },
  { value: "Australia/Sydney", label: "Australia/Sydney (AEST/AEDT)" }
];

export function isValidIanaTimeZone(tz: string | null | undefined): boolean {
  if (!tz || typeof tz !== "string" || tz.trim().length === 0) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz.trim() }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function resolveSafeTimeZone(tz?: string | null): string {
  return isValidIanaTimeZone(tz) ? tz!.trim() : DEFAULT_TENANT_TIMEZONE;
}

/**
 * Formats an ISO timestamp in en-GB format (DD/MM/YYYY, HH:mm <TZ>) in the tenant's time zone.
 */
export function formatTenantDateTime(iso: string | Date | null | undefined, timeZone?: string | null): string {
  if (!iso) return "—";
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const tz = resolveSafeTimeZone(timeZone);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short"
  }).format(date);
}

/**
 * Formats a calendar date in en-GB format (DD/MM/YYYY) in the tenant's time zone.
 */
export function formatTenantDate(iso: string | Date | null | undefined, timeZone?: string | null): string {
  if (!iso) return "—";
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const tz = resolveSafeTimeZone(timeZone);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(date);
}
