// backend/src/platform/ssrf.ts
// Completion Plan Section 6 & 9: SSRF protection for outbound HTTP calls (OIDC JWKS/token, alert webhooks, connectors).
import net from "node:net";
import http from "node:http";
import https from "node:https";
import dns from "node:dns/promises";
import { AppConfig, isHardenedEnv, loadConfig } from "./config";
import { AppError } from "./errors";

const ALWAYS_BLOCKED_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "169.254.169.254",
  "100.100.100.200",
  "fd00:ec2::254"
]);

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function expandIpv6Groups(rawIp: string): number[] | null {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0] || "";
  // Handle trailing IPv4 dotted-quad (e.g. ::ffff:169.254.169.254 or 0:0:0:0:0:ffff:127.0.0.1)
  const lastColon = ip.lastIndexOf(":");
  let normalized = ip;
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes(".")) {
    const v4Part = ip.slice(lastColon + 1);
    const octets = v4Part.split(".").map((n) => Number(n));
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    normalized = `${ip.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = normalized.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;
  const groups = [...left, ...Array(Math.max(0, missing)).fill("0"), ...right];
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => parseInt(g, 16));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return nums;
}

function isPrivateOrReservedIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0] || "";
  if (ip === "::" || ip === "::1") return true;
  if (ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("ff")) return true;
  const groups = expandIpv6Groups(ip);
  if (!groups) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [number, number, number, number, number, number, number, number];
  // Unspecified ::/128 and loopback ::1/128
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) {
    return true;
  }
  // Link-local fe80::/10, ULA fc00::/7, Multicast ff00::/8
  if ((g0 & 0xffc0) === 0xfe80) return true;
  if ((g0 & 0xfe00) === 0xfc00) return true;
  if ((g0 & 0xff00) === 0xff00) return true;
  // IPv4-mapped IPv6 ::ffff:0:0/96 (both dotted-quad and hex forms, e.g. ::ffff:a9fe:a9fe)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    const v4 = `${(g6 >> 8) & 0xff}.${g6 & 0xff}.${(g7 >> 8) & 0xff}.${g7 & 0xff}`;
    return isPrivateOrReservedIpv4(v4);
  }
  // NAT64 well-known prefix 64:ff9b::/96 -> embedded IPv4
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    const v4 = `${(g6 >> 8) & 0xff}.${g6 & 0xff}.${(g7 >> 8) & 0xff}.${g7 & 0xff}`;
    return isPrivateOrReservedIpv4(v4);
  }
  return false;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "");
  if (ALWAYS_BLOCKED_HOSTS.has(ip) || ip.startsWith("169.254.")) return true;
  const v = net.isIP(ip);
  if (v === 4) return isPrivateOrReservedIpv4(ip);
  if (v === 6) return isPrivateOrReservedIpv6(ip);
  return true;
}

export interface OutboundUrlCheckOptions {
  cfg?: AppConfig;
  allowLocalInDev?: boolean;
  label?: string;
  /** Optional explicit hostname allow-list (lowercase exact match). When provided, any other host is refused. */
  allowedHosts?: string[];
  /** Custom DNS lookup function (primarily for deterministic unit testing). */
  dnsLookup?: (hostname: string) => Promise<Array<{ address: string }>>;
}

/**
 * Validates an outbound URL before invoking fetch().
 * - Always rejects non-http(s) protocols, embedded credentials, and cloud metadata endpoints.
 * - In hardened environments (staging/production) or when allowLocalInDev=false, requires HTTPS
 *   and refuses loopback, RFC1918 private networks, link-local addresses, and .local/.internal hostnames.
 */
export function assertSafeOutboundUrl(rawUrl: string, opts: OutboundUrlCheckOptions = {}): URL {
  const cfg = opts.cfg ?? loadConfig();
  const label = opts.label || "Outbound URL";
  const allowLocalInDev = opts.allowLocalInDev ?? true;
  const hardened = isHardenedEnv(cfg.appEnv);

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppError("VALIDATION", `${label} is not a valid URL.`);
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new AppError("VALIDATION", `${label} must use http or https protocol.`);
  }

  if (parsed.username || parsed.password) {
    throw new AppError("VALIDATION", `${label} must not contain embedded credentials.`);
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) {
    throw new AppError("VALIDATION", `${label} must specify a hostname.`);
  }

  // Always block cloud metadata endpoints in every environment
  if (ALWAYS_BLOCKED_HOSTS.has(host) || host.startsWith("169.254.")) {
    throw new AppError("FORBIDDEN", `${label} targets a prohibited metadata or link-local address.`);
  }

  const restrictPrivate = hardened || !allowLocalInDev;
  if (restrictPrivate) {
    if (parsed.protocol !== "https:") {
      throw new AppError("FORBIDDEN", `${label} must use HTTPS.`);
    }
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      throw new AppError("FORBIDDEN", `${label} cannot target loopback or internal hostnames.`);
    }
    const ipVersion = net.isIP(host);
    if (ipVersion === 4 && isPrivateOrReservedIpv4(host)) {
      throw new AppError("FORBIDDEN", `${label} cannot target private or reserved IPv4 addresses.`);
    }
    if (ipVersion === 6 && isPrivateOrReservedIpv6(host)) {
      throw new AppError("FORBIDDEN", `${label} cannot target private or reserved IPv6 addresses.`);
    }
  }

  // Enforce explicit destination allow-list when supplied
  if (Array.isArray(opts.allowedHosts) && opts.allowedHosts.length > 0) {
    const normalized = new Set(opts.allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean));
    if (!normalized.has(host)) {
      throw new AppError("FORBIDDEN", `${label} host '${host}' is not on the configured destination allow-list.`);
    }
  }

  return parsed;
}

/**
 * Resolves DNS for an outbound URL hostname and rejects if any returned A/AAAA record
 * points to a cloud metadata, loopback, link-local, or RFC1918 private/reserved address.
 * Guards against DNS rebinding and internal-host aliasing (e.g. 127.0.0.1.nip.io).
 */
export async function assertSafeOutboundDns(parsed: URL, opts: OutboundUrlCheckOptions = {}): Promise<string[]> {
  const cfg = opts.cfg ?? loadConfig();
  const label = opts.label || "Outbound URL";
  const allowLocalInDev = opts.allowLocalInDev ?? true;
  const restrictPrivate = isHardenedEnv(cfg.appEnv) || !allowLocalInDev;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (net.isIP(host) !== 0) {
    if (restrictPrivate && isPrivateOrReservedIp(host)) {
      throw new AppError("FORBIDDEN", `${label} resolves to a private or reserved IP address.`);
    }
    return [host];
  }

  const lookup = opts.dnsLookup ?? ((h: string) => dns.lookup(h, { all: true }));
  let records: Array<{ address: string }>;
  try {
    records = await lookup(host);
  } catch {
    throw new AppError("FORBIDDEN", `${label} hostname could not be resolved safely.`);
  }

  if (!records || records.length === 0) {
    throw new AppError("FORBIDDEN", `${label} hostname resolved to no IP addresses.`);
  }

  const addresses: string[] = [];
  for (const rec of records) {
    const addr = String(rec.address || "").trim();
    if (!addr) continue;
    if (ALWAYS_BLOCKED_HOSTS.has(addr) || addr.startsWith("169.254.")) {
      throw new AppError("FORBIDDEN", `${label} DNS resolution returned a prohibited metadata address.`);
    }
    if (restrictPrivate && isPrivateOrReservedIp(addr)) {
      throw new AppError("FORBIDDEN", `${label} DNS resolution returned a private or reserved IP address.`);
    }
    addresses.push(addr);
  }
  return addresses;
}

export interface PinnedHttpRequestOptions extends OutboundUrlCheckOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
}

export interface PinnedHttpResponse {
  status: number;
  headers: Record<string, string | undefined>;
  text: string;
  pinnedIp: string;
}

/**
 * Executes an outbound HTTP(S) request pinned strictly to a DNS-vetted IP address.
 * Eliminates DNS-rebinding TOCTOU by supplying a custom socket lookup callback that returns
 * the already-vetted IP while preserving the original Host header and TLS SNI servername.
 * Refuses HTTP 3xx redirects and caps response bytes.
 */
export async function safePinnedHttpRequest(
  rawUrl: string,
  opts: PinnedHttpRequestOptions = {}
): Promise<PinnedHttpResponse> {
  const label = opts.label || "Outbound HTTP request";
  const parsed = assertSafeOutboundUrl(rawUrl, opts);
  const vettedIps = await assertSafeOutboundDns(parsed, opts);
  const pinnedIp = vettedIps[0]!;
  const family = net.isIP(pinnedIp) === 6 ? 6 : 4;
  const maxBytes = opts.maxResponseBytes ?? 512 * 1024;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const isHttps = parsed.protocol === "https:";
  const transport = isHttps ? https : http;

  if (opts.signal?.aborted) {
    throw new AppError("UNAVAILABLE", `${label} aborted due to timeout.`);
  }

  return new Promise<PinnedHttpResponse>((resolve, reject) => {
    let settled = false;
    const finishErr = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const finishOk = (resp: PinnedHttpResponse) => {
      if (settled) return;
      settled = true;
      resolve(resp);
    };

    const pinnedLookup: any = (_hostname: string, lookupOpts: any, cb: any) => {
      const callback = typeof lookupOpts === "function" ? lookupOpts : cb;
      if (typeof lookupOpts === "object" && lookupOpts?.all) {
        callback(null, [{ address: pinnedIp, family }]);
      } else {
        callback(null, pinnedIp, family);
      }
    };

    const reqHeaders: Record<string, string> = {
      Host: parsed.host,
      ...(opts.headers ?? {})
    };
    if (opts.body !== undefined && !reqHeaders["Content-Length"] && !reqHeaders["content-length"]) {
      reqHeaders["Content-Length"] = String(Buffer.byteLength(opts.body, "utf8"));
    }

    const reqOptions: https.RequestOptions = {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port ? Number(parsed.port) : isHttps ? 443 : 80,
      path: `${parsed.pathname}${parsed.search}`,
      method: opts.method ?? "GET",
      headers: reqHeaders,
      lookup: pinnedLookup,
      timeout: timeoutMs,
      ...(isHttps ? { servername: parsed.hostname } : {})
    };

    const req = transport.request(reqOptions, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        res.resume();
        finishErr(new AppError("FORBIDDEN", `${label} attempted an HTTP redirect (${status}), which is prohibited.`));
        return;
      }

      const contentLength = res.headers["content-length"];
      if (contentLength) {
        const declared = Number(Array.isArray(contentLength) ? contentLength[0] : contentLength);
        if (Number.isFinite(declared) && declared > maxBytes) {
          res.resume();
          finishErr(new AppError("UNAVAILABLE", `${label} response exceeded maximum allowed size (${maxBytes} bytes).`));
          return;
        }
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      res.on("data", (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          res.destroy();
          finishErr(new AppError("UNAVAILABLE", `${label} response exceeded maximum allowed size (${maxBytes} bytes).`));
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => {
        const flatHeaders: Record<string, string | undefined> = {};
        for (const [k, v] of Object.entries(res.headers)) {
          flatHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : v;
        }
        finishOk({
          status,
          headers: flatHeaders,
          text: Buffer.concat(chunks).toString("utf8"),
          pinnedIp
        });
      });
      res.on("error", (err) => finishErr(err));
    });

    const onAbort = () => {
      req.destroy(new Error("AbortError"));
      finishErr(new AppError("UNAVAILABLE", `${label} aborted due to timeout.`));
    };
    if (opts.signal) {
      opts.signal.addEventListener("abort", onAbort, { once: true });
      req.on("close", () => opts.signal?.removeEventListener("abort", onAbort));
    }

    req.on("timeout", () => {
      req.destroy(new Error("ETIMEDOUT"));
      finishErr(new AppError("UNAVAILABLE", `${label} timed out after ${timeoutMs}ms.`));
    });
    req.on("error", (err) => finishErr(err));

    if (opts.body !== undefined) {
      req.write(opts.body);
    }
    req.end();
  });
}
