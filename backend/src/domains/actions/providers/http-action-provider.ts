// backend/src/domains/actions/providers/http-action-provider.ts
// SSRF-guarded, idempotency-keyed HTTP adapter for S09 Action Broker external effects
// (Phase 6 / G-28 / S09). Mirrors HttpModelProvider: inactive by default in local/test
// and enabled explicitly via ACTION_PROVIDER_MODE=live when outbound endpoints are approved.

import { AppError } from "../../../platform/errors";
import { assertSafeOutboundUrl } from "../../../platform/ssrf";
import type { ToolSender } from "../dispatch";

export interface HttpActionProviderConfig {
  tool: string;
  endpointUrl: string;
  receiptEndpointUrl?: string;
  bearerToken?: string;
  fetchImpl?: typeof fetch;
}

export class HttpActionProvider implements ToolSender {
  public readonly tool: string;
  private readonly endpointUrl: string;
  private readonly receiptEndpointUrl?: string;
  private readonly bearerToken?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: HttpActionProviderConfig) {
    this.tool = config.tool;
    this.endpointUrl = config.endpointUrl;
    this.receiptEndpointUrl = config.receiptEndpointUrl;
    this.bearerToken = config.bearerToken;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async send(
    params: Record<string, any>,
    options: { idempotencyKey: string; timeoutMs: number }
  ): Promise<{ messageId: string; status: string }> {
    const safeUrl = assertSafeOutboundUrl(this.endpointUrl, {
      label: `Action provider endpoint (${this.tool})`,
      allowLocalInDev: true
    });

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Idempotency-Key": options.idempotencyKey,
      "X-Abate-Tool": this.tool
    };
    if (this.bearerToken) {
      headers["Authorization"] = `Bearer ${this.bearerToken}`;
    }

    const res = await this.fetchImpl(safeUrl.toString(), {
      method: "POST",
      headers,
      body: JSON.stringify({
        tool: this.tool,
        idempotencyKey: options.idempotencyKey,
        params
      }),
      signal: AbortSignal.timeout(options.timeoutMs)
    });

    if (!res.ok) {
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        throw new AppError("VALIDATION", `External tool '${this.tool}' rejected request with HTTP ${res.status}.`);
      }
      throw new Error(`HTTP_${res.status}: External tool '${this.tool}' returned transient status ${res.status}`);
    }

    let data: any = {};
    try {
      data = await res.json();
    } catch {
      data = {};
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

    const baseUrl = assertSafeOutboundUrl(this.receiptEndpointUrl, {
      label: `Action receipt lookup endpoint (${this.tool})`,
      allowLocalInDev: true
    });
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
      const res = await this.fetchImpl(lookupUrl.toString(), {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(5000)
      });
      if (res.status === 404) {
        return { messageId: "", status: "NOT_FOUND" };
      }
      if (!res.ok) {
        return null;
      }
      const data: any = await res.json();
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

export function registerConfiguredHttpActionProviders(
  env: NodeJS.ProcessEnv = process.env,
  registry: Record<string, ToolSender> = {}
): string[] {
  if ((env.ACTION_PROVIDER_MODE || "").toLowerCase() !== "live") {
    return [];
  }

  const registered: string[] = [];
  const token = (env.ACTION_PROVIDER_TOKEN || "").trim() || undefined;

  const ticketUrl = (env.ACTION_TICKET_ENDPOINT || "").trim();
  if (ticketUrl) {
    registry["ticket_notification"] = new HttpActionProvider({
      tool: "ticket_notification",
      endpointUrl: ticketUrl,
      receiptEndpointUrl: (env.ACTION_TICKET_RECEIPT_ENDPOINT || "").trim() || undefined,
      bearerToken: token
    });
    registered.push("ticket_notification");
  }

  const calendarUrl = (env.ACTION_CALENDAR_ENDPOINT || "").trim();
  if (calendarUrl) {
    registry["calendar_window"] = new HttpActionProvider({
      tool: "calendar_window",
      endpointUrl: calendarUrl,
      receiptEndpointUrl: (env.ACTION_CALENDAR_RECEIPT_ENDPOINT || "").trim() || undefined,
      bearerToken: token
    });
    registered.push("calendar_window");
  }

  return registered;
}
