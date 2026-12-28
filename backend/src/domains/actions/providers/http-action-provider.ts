// backend/src/domains/actions/providers/http-action-provider.ts
// SSRF-guarded, idempotency-keyed HTTP adapter for S09 Action Broker external effects
// (Phase 6 / G-28 / S09). Mirrors HttpModelProvider: inactive by default in local/test
// and enabled explicitly via ACTION_PROVIDER_MODE=live when outbound endpoints are approved.

import { AppError } from "../../../platform/errors";
import { assertSafeOutboundDns, assertSafeOutboundUrl, safePinnedHttpRequest } from "../../../platform/ssrf";
import { isHardenedEnv, loadConfig } from "../../../platform/config";
import type { ToolSender } from "../dispatch";

export const DEFAULT_MAX_ACTION_RESPONSE_BYTES = 64 * 1024; // 64 KiB
export const DEFAULT_MAX_ACTION_REQUEST_BYTES = 64 * 1024; // 64 KiB

export interface HttpActionProviderConfig {
  tool: string;
  endpointUrl: string;
  receiptEndpointUrl?: string;
  bearerToken?: string;
  allowedHosts?: string[];
  maxResponseBytes?: number;
  maxRequestBytes?: number;
  allowLocalInDev?: boolean;
  dnsLookup?: (hostname: string) => Promise<Array<{ address: string }>>;
  fetchImpl?: typeof fetch;
}

/**
 * Thrown only when the action certainly did not happen (stopped before sending, or refused by the provider). Any
 * other failure may have reached the provider, so it is recorded as an unknown outcome and never re-sent blindly.
 */
export class ActionNotSentError extends AppError {}

// Failures raised while opening the connection, before a byte of the request leaves
const NOT_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]);

async function readBoundedJson(res: Response, maxBytes: number, label: string): Promise<any> {
  const contentLength = res.headers?.get?.("content-length");
  if (contentLength) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new AppError("VALIDATION", `${label} response exceeded maximum allowed size (${maxBytes} bytes).`);
    }
  }

  if (typeof res.text === "function") {
    const raw = await res.text();
    if (Buffer.byteLength(raw, "utf8") > maxBytes) {
      throw new AppError("VALIDATION", `${label} response exceeded maximum allowed size (${maxBytes} bytes).`);
    }
    if (!raw.trim()) return {};
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }

  if (typeof res.json === "function") {
    const parsed = await res.json();
    if (Buffer.byteLength(JSON.stringify(parsed ?? {}), "utf8") > maxBytes) {
      throw new AppError("VALIDATION", `${label} response exceeded maximum allowed size (${maxBytes} bytes).`);
    }
    return parsed ?? {};
  }
  return {};
}

export class HttpActionProvider implements ToolSender {
  public readonly tool: string;
  private readonly endpointUrl: string;
  private readonly receiptEndpointUrl?: string;
  private readonly bearerToken?: string;
  private readonly allowedHosts?: string[];
  private readonly maxResponseBytes: number;
  private readonly maxRequestBytes: number;
  private readonly allowLocalInDev: boolean;
  private readonly dnsLookup?: (hostname: string) => Promise<Array<{ address: string }>>;
  private readonly fetchImpl: typeof fetch;
  private readonly usesDefaultFetch: boolean;

  constructor(config: HttpActionProviderConfig) {
    this.tool = config.tool;
    this.endpointUrl = config.endpointUrl;
    this.receiptEndpointUrl = config.receiptEndpointUrl;
    this.bearerToken = config.bearerToken;
    this.allowedHosts = config.allowedHosts;
    this.maxResponseBytes = config.maxResponseBytes ?? DEFAULT_MAX_ACTION_RESPONSE_BYTES;
    this.maxRequestBytes = config.maxRequestBytes ?? DEFAULT_MAX_ACTION_REQUEST_BYTES;
    this.allowLocalInDev = config.allowLocalInDev ?? true;
    this.dnsLookup = config.dnsLookup;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.usesDefaultFetch = !config.fetchImpl;
  }

  async send(
    params: Record<string, any>,
    options: { idempotencyKey: string; timeoutMs: number }
  ): Promise<{ messageId: string; status: string }> {
    const label = `Action provider endpoint (${this.tool})`;
    let safeUrl: URL;
    try {
      safeUrl = assertSafeOutboundUrl(this.endpointUrl, {
        label,
        allowLocalInDev: this.allowLocalInDev,
        allowedHosts: this.allowedHosts
      });
      if (this.usesDefaultFetch || this.dnsLookup) {
        await assertSafeOutboundDns(safeUrl, {
          label,
          allowLocalInDev: this.allowLocalInDev,
          dnsLookup: this.dnsLookup
        });
      }
    } catch (err: any) {
      throw new ActionNotSentError(err instanceof AppError ? err.code : "UNAVAILABLE", String(err?.message ?? err));
    }

    const bodyStr = JSON.stringify({
      tool: this.tool,
      idempotencyKey: options.idempotencyKey,
      params
    });
    if (Buffer.byteLength(bodyStr, "utf8") > this.maxRequestBytes) {
      throw new ActionNotSentError("VALIDATION", `${label} request payload exceeded maximum allowed size (${this.maxRequestBytes} bytes).`);
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Idempotency-Key": options.idempotencyKey,
      "X-Abate-Tool": this.tool
    };
    if (this.bearerToken) {
      headers["Authorization"] = `Bearer ${this.bearerToken}`;
    }

    let data: any;
    if (this.usesDefaultFetch) {
      let pinned;
      try {
        pinned = await safePinnedHttpRequest(this.endpointUrl, {
          method: "POST",
          headers,
          body: bodyStr,
          label,
          allowLocalInDev: this.allowLocalInDev,
          allowedHosts: this.allowedHosts,
          dnsLookup: this.dnsLookup,
          timeoutMs: options.timeoutMs,
          maxResponseBytes: this.maxResponseBytes
        });
      } catch (err: any) {
        const netCode = err?.code ?? err?.cause?.code;
        if (NOT_CONNECTED.has(netCode)) {
          throw new ActionNotSentError("UNAVAILABLE", `${label} could not be reached (${netCode}).`);
        }
        throw err;
      }
      if (pinned.status < 200 || pinned.status >= 300) {
        if (pinned.status >= 400 && pinned.status < 500 && pinned.status !== 408 && pinned.status !== 429) {
          throw new ActionNotSentError("VALIDATION", `External tool '${this.tool}' rejected request with HTTP ${pinned.status}.`);
        }
        throw new Error(`HTTP_${pinned.status}: External tool '${this.tool}' returned transient status ${pinned.status}`);
      }
      data = (() => {
        try {
          return pinned.text.trim() ? JSON.parse(pinned.text) : {};
        } catch {
          return {};
        }
      })();
    } else {
      let res: Response;
      try {
        res = await this.fetchImpl(safeUrl.toString(), {
          method: "POST",
          headers,
          body: bodyStr,
          redirect: "error",
          signal: AbortSignal.timeout(options.timeoutMs)
        });
      } catch (err: any) {
        const netCode = err?.cause?.code ?? err?.code;
        if (NOT_CONNECTED.has(netCode)) {
          throw new ActionNotSentError("UNAVAILABLE", `${label} could not be reached (${netCode}).`);
        }
        throw err;
      }

      if (res.status >= 300 && res.status < 400) {
        throw new AppError("FORBIDDEN", `${label} attempted an HTTP redirect (${res.status}), which is prohibited.`);
      }

      if (!res.ok) {
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
          throw new ActionNotSentError("VALIDATION", `External tool '${this.tool}' rejected request with HTTP ${res.status}.`);
        }
        throw new Error(`HTTP_${res.status}: External tool '${this.tool}' returned transient status ${res.status}`);
      }

      data = await readBoundedJson(res, this.maxResponseBytes, label);
    }

    const messageId =
      typeof data?.messageId === "string" && data.messageId
        ? data.messageId
        : typeof data?.id === "string" && data.id
          ? data.id
          : `${this.tool}-${options.idempotencyKey.slice(0, 12)}`;

    const status =
      typeof data?.status === "string" && data.status
        ? data.status
        : "DELIVERED";

    return { messageId, status };
  }

  async lookupReceipt(
    idempotencyKey: string
  ): Promise<{ messageId: string; status: "DELIVERED" | "NOT_FOUND" } | null> {
    if (!this.receiptEndpointUrl) {
      return null;
    }

    const label = `Action receipt lookup endpoint (${this.tool})`;
    const baseUrl = assertSafeOutboundUrl(this.receiptEndpointUrl, {
      label,
      allowLocalInDev: this.allowLocalInDev,
      allowedHosts: this.allowedHosts
    });
    if (this.usesDefaultFetch || this.dnsLookup) {
      await assertSafeOutboundDns(baseUrl, {
        label,
        allowLocalInDev: this.allowLocalInDev,
        dnsLookup: this.dnsLookup
      });
    }
    const lookupUrl = new URL(baseUrl.toString());
    lookupUrl.searchParams.set("idempotencyKey", idempotencyKey);

    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Abate-Tool": this.tool
    };
    if (this.bearerToken) {
      headers["Authorization"] = `Bearer ${this.bearerToken}`;
    }

    try {
      let status = 0;
      let data: any = {};
      if (this.usesDefaultFetch) {
        const pinned = await safePinnedHttpRequest(lookupUrl.toString(), {
          method: "GET",
          headers,
          label,
          allowLocalInDev: this.allowLocalInDev,
          allowedHosts: this.allowedHosts,
          dnsLookup: this.dnsLookup,
          timeoutMs: 5000,
          maxResponseBytes: this.maxResponseBytes
        });
        status = pinned.status;
        if (status === 404) return { messageId: "", status: "NOT_FOUND" };
        if (status < 200 || status >= 300) return null;
        try {
          data = pinned.text.trim() ? JSON.parse(pinned.text) : {};
        } catch {
          data = {};
        }
      } else {
        const res = await this.fetchImpl(lookupUrl.toString(), {
          method: "GET",
          headers,
          redirect: "error",
          signal: AbortSignal.timeout(5000)
        });
        if (res.status >= 300 && res.status < 400) {
          return null;
        }
        if (res.status === 404) {
          return { messageId: "", status: "NOT_FOUND" };
        }
        if (!res.ok) {
          return null;
        }
        data = await readBoundedJson(res, this.maxResponseBytes, label);
      }
      if (data?.status === "NOT_FOUND" || data?.found === false) {
        return { messageId: "", status: "NOT_FOUND" };
      }
      if (typeof data?.messageId === "string" && data.messageId) {
        return { messageId: data.messageId, status: "DELIVERED" };
      }
      return null;
    } catch {
      // Unreachable reconciliation endpoint holds UNKNOWN_OUTCOME safely
      return null;
    }
  }
}

export function isLiveActionProviderEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.ACTION_PROVIDER_MODE || "").toLowerCase() === "live";
}

export function registerConfiguredHttpActionProviders(
  env: NodeJS.ProcessEnv = process.env,
  registry: Record<string, ToolSender> = {}
): string[] {
  if (!isLiveActionProviderEnabled(env)) {
    return [];
  }

  const allowedHosts = (env.ACTION_ALLOWED_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  // Fail closed in staging/production: live outbound actions require an explicit ACTION_ALLOWED_HOSTS allow-list.
  const cfg = loadConfig();
  if (isHardenedEnv(cfg.appEnv) && allowedHosts.length === 0) {
    return [];
  }

  const registered: string[] = [];
  const token = (env.ACTION_PROVIDER_TOKEN || "").trim() || undefined;
  const maxResponseBytes = Number(env.ACTION_MAX_RESPONSE_BYTES || 0) || DEFAULT_MAX_ACTION_RESPONSE_BYTES;

  const ticketUrl = (env.ACTION_TICKET_ENDPOINT || "").trim();
  if (ticketUrl) {
    registry["ticket_notification"] = new HttpActionProvider({
      tool: "ticket_notification",
      endpointUrl: ticketUrl,
      receiptEndpointUrl: (env.ACTION_TICKET_RECEIPT_ENDPOINT || "").trim() || undefined,
      bearerToken: token,
      allowedHosts: allowedHosts.length > 0 ? allowedHosts : undefined,
      maxResponseBytes
    });
    registered.push("ticket_notification");
  }

  const calendarUrl = (env.ACTION_CALENDAR_ENDPOINT || "").trim();
  if (calendarUrl) {
    registry["calendar_window"] = new HttpActionProvider({
      tool: "calendar_window",
      endpointUrl: calendarUrl,
      receiptEndpointUrl: (env.ACTION_CALENDAR_RECEIPT_ENDPOINT || "").trim() || undefined,
      bearerToken: token,
      allowedHosts: allowedHosts.length > 0 ? allowedHosts : undefined,
      maxResponseBytes
    });
    registered.push("calendar_window");
  }

  return registered;
}
