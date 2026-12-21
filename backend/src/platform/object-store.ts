// backend/src/platform/object-store.ts
// Content-addressed object storage for evidence bytes.
// memory mode: process-local Map (local and test). s3 mode: any S3-compatible endpoint (MinIO, AWS S3)
// using AWS Signature V4 over Node's built-in fetch, so no SDK dependency is required.

import crypto from "node:crypto";
import { AppConfig, loadConfig } from "./config";
import { AppError } from "./errors";

export interface ObjectStore {
  readonly mode: "memory" | "s3";
  put(key: string, body: string): Promise<void>;
  get(key: string): Promise<string | null>;
  del?(key: string): Promise<void>;
  list?(prefix: string): Promise<string[]>;
  health(): Promise<{ ok: boolean; detail: string }>;
  getBucketVersioning?(): Promise<"Enabled" | "Suspended" | "Disabled" | "Memory">;
}

/** Process-local backing map for memory mode. */
export const memoryObjectStore = new Map<string, string>();

class MemoryObjectStore implements ObjectStore {
  readonly mode = "memory" as const;

  async put(key: string, body: string): Promise<void> {
    memoryObjectStore.set(key, body);
  }

  async get(key: string): Promise<string | null> {
    return memoryObjectStore.get(key) ?? null;
  }

  async del(key: string): Promise<void> {
    memoryObjectStore.delete(key);
  }

  async list(prefix: string): Promise<string[]> {
    const out: string[] = [];
    for (const k of memoryObjectStore.keys()) {
      if (k.startsWith(prefix)) out.push(k);
    }
    return out.sort();
  }

  async health(): Promise<{ ok: boolean; detail: string }> {
    return { ok: true, detail: "memory object store" };
  }

  async getBucketVersioning(): Promise<"Memory"> {
    return "Memory";
  }
}

// ---------------------------------------------------------------------------
// AWS Signature Version 4
// ---------------------------------------------------------------------------

export interface SigV4Input {
  method: string;
  canonicalPath: string;
  canonicalQuery: string;
  /** Lowercase header names; every header supplied here is signed. */
  headers: Record<string, string>;
  payloadHash: string;
  accessKey: string;
  secretKey: string;
  region: string;
  service: string;
  /** Basic ISO 8601 timestamp, for example 20150830T123600Z */
  amzDate: string;
}

function hmac(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Of(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function signV4(input: SigV4Input): string {
  const date = input.amzDate.slice(0, 8);
  const names = Object.keys(input.headers).map((n) => n.toLowerCase()).sort();
  const canonicalHeaders = names
    .map((n) => `${n}:${String(input.headers[n]).trim().replace(/\s+/g, " ")}\n`)
    .join("");
  const signedHeaders = names.join(";");

  const canonicalRequest = [
    input.method.toUpperCase(),
    input.canonicalPath,
    input.canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    input.payloadHash
  ].join("\n");

  const scope = `${date}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", input.amzDate, scope, sha256Of(canonicalRequest)].join("\n");

  const kDate = hmac(`AWS4${input.secretKey}`, date);
  const kRegion = hmac(kDate, input.region);
  const kService = hmac(kRegion, input.service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  return `AWS4-HMAC-SHA256 Credential=${input.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

function toAmzDate(now: Date): string {
  return now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

// ---------------------------------------------------------------------------
// S3-compatible store (path-style addressing, which MinIO requires)
// ---------------------------------------------------------------------------

export type S3Settings = Pick<
  AppConfig,
  "objectStoreEndpoint" | "objectStoreBucket" | "objectStoreRegion" | "objectStoreAccessKey" | "objectStoreSecretKey"
> & {
  objectStoreSse?: string;
  objectStoreKmsKeyId?: string;
};

const REQUEST_TIMEOUT_MS = 10000;

export class S3ObjectStore implements ObjectStore {
  readonly mode = "s3" as const;
  private bucketReady: Promise<void> | null = null;
  private readonly host: string;
  private readonly basePath: string;
  private readonly origin: string;

  constructor(
    private readonly settings: S3Settings,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly clock: () => Date = () => new Date()
  ) {
    const url = new URL(settings.objectStoreEndpoint);
    this.host = url.host;
    this.origin = `${url.protocol}//${url.host}`;
    this.basePath = url.pathname.replace(/\/+$/, "");
  }

  private pathFor(key: string | null): string {
    const bucket = encodeRfc3986(this.settings.objectStoreBucket);
    if (key === null) {
      return `${this.basePath}/${bucket}`;
    }
    const encodedKey = key.split("/").map(encodeRfc3986).join("/");
    return `${this.basePath}/${bucket}/${encodedKey}`;
  }

  private async request(
    method: string,
    key: string | null,
    body?: string,
    query?: Record<string, string>,
    extraHeaders?: Record<string, string>
  ): Promise<Response> {
    const path = this.pathFor(key);
    const canonicalQuery = query
      ? Object.keys(query)
          .sort()
          .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(query[k] ?? "")}`)
          .join("&")
      : "";
    const payload = body ?? "";
    const payloadHash = sha256Of(Buffer.from(payload, "utf8"));
    const amzDate = toAmzDate(this.clock());

    const headers: Record<string, string> = {
      host: this.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate
    };
    const sendHeaders: Record<string, string> = {
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate
    };
    if (extraHeaders) {
      for (const [k, v] of Object.entries(extraHeaders)) {
        const lower = k.toLowerCase();
        headers[lower] = v;
        sendHeaders[lower] = v;
      }
    }

    const authorization = signV4({
      method,
      canonicalPath: path,
      canonicalQuery,
      headers,
      payloadHash,
      accessKey: this.settings.objectStoreAccessKey,
      secretKey: this.settings.objectStoreSecretKey,
      region: this.settings.objectStoreRegion,
      service: "s3",
      amzDate
    });
    sendHeaders.authorization = authorization;

    const url = canonicalQuery ? `${this.origin}${path}?${canonicalQuery}` : `${this.origin}${path}`;
    try {
      return await this.fetchImpl(url, {
        method,
        headers: sendHeaders,
        body: body === undefined ? undefined : body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
    } catch {
      // Never echo transport errors: they can carry endpoint details
      throw new AppError("UNAVAILABLE", "Object store is unreachable.");
    }
  }

  private ensureBucket(): Promise<void> {
    if (!this.bucketReady) {
      this.bucketReady = (async () => {
        const head = await this.request("HEAD", null);
        if (head.ok) return;
        if (head.status !== 404) {
          throw new AppError("UNAVAILABLE", `Object store bucket check failed (${head.status}).`);
        }
        const created = await this.request("PUT", null, "");
        // 409 means another instance created it first, which is fine
        if (!created.ok && created.status !== 409) {
          throw new AppError("UNAVAILABLE", `Object store bucket creation failed (${created.status}).`);
        }
      })().catch((err) => {
        this.bucketReady = null;
        throw err;
      });
    }
    return this.bucketReady;
  }

  async put(key: string, body: string): Promise<void> {
    await this.ensureBucket();
    const sseHeaders: Record<string, string> = {};
    if (this.settings.objectStoreSse) {
      sseHeaders["x-amz-server-side-encryption"] = this.settings.objectStoreSse;
      if (this.settings.objectStoreSse === "aws:kms" && this.settings.objectStoreKmsKeyId) {
        sseHeaders["x-amz-server-side-encryption-aws-kms-key-id"] = this.settings.objectStoreKmsKeyId;
      }
    }
    const res = await this.request("PUT", key, body, undefined, Object.keys(sseHeaders).length ? sseHeaders : undefined);
    if (!res.ok) {
      throw new AppError("UNAVAILABLE", `Object store write failed (${res.status}).`);
    }
  }

  async del(key: string): Promise<void> {
    await this.ensureBucket();
    const res = await this.request("DELETE", key);
    if (!res.ok && res.status !== 404) {
      throw new AppError("UNAVAILABLE", `Object store delete failed (${res.status}).`);
    }
  }

  async getBucketVersioning(): Promise<"Enabled" | "Suspended" | "Disabled"> {
    await this.ensureBucket();
    const res = await this.request("GET", null, undefined, { versioning: "" });
    if (!res.ok) {
      throw new AppError("UNAVAILABLE", `Object store versioning check failed (${res.status}).`);
    }
    const xml = await res.text();
    if (/<Status>\s*Enabled\s*<\/Status>/i.test(xml)) return "Enabled";
    if (/<Status>\s*Suspended\s*<\/Status>/i.test(xml)) return "Suspended";
    return "Disabled";
  }

  async get(key: string): Promise<string | null> {
    await this.ensureBucket();
    const res = await this.request("GET", key);
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new AppError("UNAVAILABLE", `Object store read failed (${res.status}).`);
    }
    return res.text();
  }

  async list(prefix: string): Promise<string[]> {
    await this.ensureBucket();
    const keys: string[] = [];
    let continuationToken: string | undefined;
    for (let page = 0; page < 50; page++) {
      const query: Record<string, string> = { "list-type": "2", prefix };
      if (continuationToken) query["continuation-token"] = continuationToken;
      const res = await this.request("GET", null, undefined, query);
      if (res.status === 404) return [];
      if (!res.ok) {
        throw new AppError("UNAVAILABLE", `Object store list failed (${res.status}).`);
      }
      const xml = await res.text();
      for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) {
        const decoded = m[1]
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, "\"")
          .replace(/&apos;/g, "'");
        keys.push(decoded);
      }
      const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
      const nextMatch = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/);
      if (!truncated || !nextMatch) break;
      continuationToken = nextMatch[1];
    }
    return keys.sort();
  }

  // Probes the bucket on every call. ensureBucket() remembers its first success, so reusing it here
  // would keep reporting "reachable" after the store goes down and the S3 alert would never fire.
  async health(): Promise<{ ok: boolean; detail: string }> {
    try {
      const head = await this.request("HEAD", null);
      if (head.ok) {
        return { ok: true, detail: `s3 bucket ${this.settings.objectStoreBucket} reachable` };
      }
      if (head.status === 404) {
        // Bucket missing (never created, or removed): forget any earlier success and create it again
        this.bucketReady = null;
        await this.ensureBucket();
        return { ok: true, detail: `s3 bucket ${this.settings.objectStoreBucket} reachable` };
      }
      return { ok: false, detail: `Object store bucket check failed (${head.status}).` };
    } catch (err: any) {
      return { ok: false, detail: err?.message || "object store unavailable" };
    }
  }
}

// ---------------------------------------------------------------------------
// Selection and integrity helpers
// ---------------------------------------------------------------------------

let override: ObjectStore | null = null;
let cachedS3: { signature: string; store: ObjectStore } | null = null;
const memoryStore = new MemoryObjectStore();

/** Test hook: force a specific store (pass null to restore selection by config). */
export function setObjectStoreForTests(store: ObjectStore | null): void {
  override = store;
}

export function getObjectStore(cfg: AppConfig = loadConfig()): ObjectStore {
  if (override) return override;
  if (cfg.objectStoreMode !== "s3") return memoryStore;

  const signature = [
    cfg.objectStoreEndpoint,
    cfg.objectStoreBucket,
    cfg.objectStoreRegion,
    cfg.objectStoreAccessKey,
    cfg.objectStoreSse,
    cfg.objectStoreKmsKeyId
  ].join("|");
  if (!cachedS3 || cachedS3.signature !== signature) {
    cachedS3 = { signature, store: new S3ObjectStore(cfg) };
  }
  return cachedS3.store;
}

/**
 * Writes content-addressed bytes and, for durable stores, reads them straight back to prove
 * the stored bytes hash to the expected digest before the caller records the key.
 */
export async function putVerified(store: ObjectStore, key: string, bytes: string, expectedSha256: string): Promise<void> {
  await store.put(key, bytes);
  if (store.mode === "memory") return;
  await readVerified(store, key, expectedSha256);
}

/** Reads an object and refuses it unless it hashes to the digest recorded in the manifest. */
export async function readVerified(store: ObjectStore, key: string, expectedSha256: string): Promise<string> {
  const bytes = await store.get(key);
  if (bytes === null) {
    throw new AppError("CONFLICT", "Stored evidence object is missing.");
  }
  if (sha256Of(Buffer.from(bytes, "utf8")) !== expectedSha256) {
    throw new AppError("CONFLICT", "Stored evidence object failed integrity verification.");
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// Phase 1 §2.7: Tenant-Scoped Cache Keys & Short-Lived Signed Object Links
// ---------------------------------------------------------------------------

/** Constructs a strictly tenant-namespaced cache key (`t:{tenantId}:{scope}:{key}`). */
export function tenantCacheKey(tenantId: string, scope: string, key: string): string {
  if (!tenantId || !scope || !key) {
    throw new AppError("VALIDATION", "Tenant cache key requires tenantId, scope, and key.");
  }
  return `t:${tenantId}:${scope}:${key}`;
}

/** Mints a short-lived HMAC-SHA256 signed download token bound to (tenantId, objectKey, expiresAt). */
export function signObjectDownloadToken(
  tenantId: string,
  objectKey: string,
  ttlSeconds = 300,
  cfg: AppConfig = loadConfig()
): { token: string; expiresAt: string } {
  const safeTtl = Math.max(30, Math.min(3600, ttlSeconds));
  const exp = Math.floor(Date.now() / 1000) + safeTtl;
  const payload = Buffer.from(JSON.stringify({ t: tenantId, k: objectKey, exp }), "utf8").toString("base64url");
  const secret = process.env.OBJECT_SIGNING_SECRET || cfg.objectStoreSecretKey || "abate-local-object-signing-key";
  const sig = crypto.createHmac("sha256", secret).update(payload, "utf8").digest("base64url");
  return {
    token: `${payload}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString()
  };
}

/** Verifies a signed object download token and asserts tenant + key binding and expiry. */
export function verifyObjectDownloadToken(
  token: string,
  expectedTenantId: string,
  expectedObjectKey: string,
  cfg: AppConfig = loadConfig()
): boolean {
  const parts = String(token || "").split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const secret = process.env.OBJECT_SIGNING_SECRET || cfg.objectStoreSecretKey || "abate-local-object-signing-key";
  const expectedSig = crypto.createHmac("sha256", secret).update(payload, "utf8").digest("base64url");
  if (sig.length !== expectedSig.length) return false;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) return false;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { t?: string; k?: string; exp?: number };
    if (claims.t !== expectedTenantId || claims.k !== expectedObjectKey) return false;
    if (!claims.exp || claims.exp <= Math.floor(Date.now() / 1000)) return false;
    return true;
  } catch {
    return false;
  }
}
