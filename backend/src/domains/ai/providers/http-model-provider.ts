// backend/src/domains/ai/providers/http-model-provider.ts
// Additive region-pinned, SSRF-guarded HTTP ModelProvider adapter (Completion Plan §6 / G-30).
// Keeps DeterministicMockProvider intact as default in local/test; enabled explicitly via env when
// Legal & Product approve a model provider and region.

import { AppError } from "../../../platform/errors";
import { assertSafeOutboundDns, assertSafeOutboundUrl, safePinnedHttpRequest } from "../../../platform/ssrf";
import type { ModelMessage, ModelProvider } from "../gateway";

export const DEFAULT_MAX_MODEL_RESPONSE_BYTES = 512 * 1024; // 512 KiB

export interface HttpModelProviderConfig {
  name: string;
  region: string;
  endpointUrl: string;
  apiKey: string;
  maxResponseBytes?: number;
  dnsLookup?: (hostname: string) => Promise<Array<{ address: string }>>;
  fetchImpl?: typeof fetch;
}

/**
 * Region-pinned HTTP model provider compatible with OpenAI/Vertex/gateway chat-completion JSON contracts.
 * Enforces SSRF & DNS-rebinding protection, no redirects, bounded response size, strict AbortSignal timeout,
 * bounded max_tokens, and zero raw-prompt logging.
 */
export class HttpModelProvider implements ModelProvider {
  public readonly name: string;
  public readonly region: string;
  private readonly endpointUrl: string;
  private readonly apiKey: string;
  private readonly maxResponseBytes: number;
  private readonly dnsLookup?: (hostname: string) => Promise<Array<{ address: string }>>;
  private readonly fetchImpl: typeof fetch;
  private readonly usesDefaultFetch: boolean;

  constructor(config: HttpModelProviderConfig) {
    this.name = config.name;
    this.region = config.region;
    this.endpointUrl = config.endpointUrl;
    this.apiKey = config.apiKey;
    this.maxResponseBytes = config.maxResponseBytes ?? DEFAULT_MAX_MODEL_RESPONSE_BYTES;
    this.dnsLookup = config.dnsLookup;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.usesDefaultFetch = !config.fetchImpl;
  }

  async generate(req: {
    model: string;
    system: string;
    messages: ModelMessage[];
    schema?: any;
    maxOutputTokens: number;
    signal: AbortSignal;
  }): Promise<{ text: string; usage: { tokensIn: number; tokensOut: number; costMinor: number } }> {
    if (req.signal.aborted) {
      throw new AppError("UNAVAILABLE", "Model request aborted due to timeout.");
    }

    // Enforce SSRF, HTTPS, and DNS-rebinding policy before outbound call
    const label = `AI model provider endpoint (${this.name})`;
    const safeUrl = assertSafeOutboundUrl(this.endpointUrl, {
      label,
      allowLocalInDev: true
    });
    if (this.usesDefaultFetch || this.dnsLookup) {
      await assertSafeOutboundDns(safeUrl, {
        label,
        allowLocalInDev: true,
        dnsLookup: this.dnsLookup
      });
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Abate-Provider-Region": this.region
    };
    if (this.apiKey) {
      headers["Authorization"] = `Bearer ${this.apiKey}`;
    }

    const payload = {
      model: req.model,
      max_tokens: req.maxOutputTokens,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: req.system },
        ...req.messages
      ]
    };

    let status = 0;
    let rawText = "";
    if (this.usesDefaultFetch) {
      try {
        const pinned = await safePinnedHttpRequest(this.endpointUrl, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
          label,
          allowLocalInDev: true,
          maxResponseBytes: this.maxResponseBytes,
          dnsLookup: this.dnsLookup,
          signal: req.signal
        });
        status = pinned.status;
        rawText = pinned.text;
      } catch (err: any) {
        if (err instanceof AppError) throw err;
        if (req.signal.aborted || err?.name === "AbortError") {
          throw new AppError("UNAVAILABLE", "Model request aborted due to timeout.");
        }
        throw new AppError("UNAVAILABLE", `Model provider ${this.name} is unreachable; continue with the manual workflow.`);
      }
      if (status < 200 || status >= 300) {
        throw new AppError("UNAVAILABLE", `Model provider ${this.name} returned HTTP ${status}; continue with the manual workflow.`);
      }
    } else {
      let res: Response;
      try {
        res = await this.fetchImpl(safeUrl.toString(), {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
          // A redirect would carry the evidence to a host outside the approved region
          redirect: "error",
          signal: req.signal
        });
      } catch (err: any) {
        if (req.signal.aborted || err?.name === "AbortError") {
          throw new AppError("UNAVAILABLE", "Model request aborted due to timeout.");
        }
        throw new AppError("UNAVAILABLE", `Model provider ${this.name} is unreachable; continue with the manual workflow.`);
      }

      if (res.status >= 300 && res.status < 400) {
        throw new AppError("FORBIDDEN", `${label} attempted an HTTP redirect (${res.status}), which is prohibited.`);
      }

      if (!res.ok) {
        throw new AppError("UNAVAILABLE", `Model provider ${this.name} returned HTTP ${res.status}; continue with the manual workflow.`);
      }

      const contentLength = res.headers?.get?.("content-length");
      if (contentLength) {
        const declared = Number(contentLength);
        if (Number.isFinite(declared) && declared > this.maxResponseBytes) {
          throw new AppError("UNAVAILABLE", `Model provider ${this.name} response exceeded maximum allowed size.`);
        }
      }

      rawText = typeof res.text === "function" ? await res.text() : JSON.stringify((await res.json()) ?? {});
      if (Buffer.byteLength(rawText, "utf8") > this.maxResponseBytes) {
        throw new AppError("UNAVAILABLE", `Model provider ${this.name} response exceeded maximum allowed size.`);
      }
    }

    let data: any;
    try {
      data = JSON.parse(rawText);
    } catch {
      throw new AppError("UNAVAILABLE", `Model provider ${this.name} returned non-JSON payload.`);
    }

    const text =
      typeof data?.text === "string"
        ? data.text
        : typeof data?.choices?.[0]?.message?.content === "string"
          ? data.choices[0].message.content
          : "";

    if (!text) {
      throw new AppError("UNAVAILABLE", `Model provider ${this.name} returned an empty response.`);
    }

    const tokensIn = Number(data?.usage?.tokensIn ?? data?.usage?.prompt_tokens ?? 0);
    const tokensOut = Number(data?.usage?.tokensOut ?? data?.usage?.completion_tokens ?? 0);
    const costMinor = Number(data?.usage?.costMinor ?? Math.max(1, Math.ceil((tokensIn + tokensOut) / 200)));

    return {
      text,
      usage: { tokensIn, tokensOut, costMinor }
    };
  }
}
