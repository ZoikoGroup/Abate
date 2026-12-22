// backend/tools/test-s3-exports.ts
// Exercises S3ObjectStore (SigV4 PUT, GET, LIST, DELETE) and async tenant export + derived-copy
// retention purge against a real S3-compatible endpoint (MinIO in CI via --require-s3, or an
// embedded local HTTP S3 server when MinIO is not reachable locally).

import assert from "node:assert";
import http from "node:http";
import crypto from "node:crypto";
import { GOLDEN_01 } from "../src/fixtures/golden01";
import { seedTwoTenants } from "../src/fixtures/seed";
import { checkPgHealth, withTenant } from "../src/platform/db/with-tenant";
import { resetConfigCache } from "../src/platform/config";
import {
  getObjectStore,
  setObjectStoreForTests,
  S3ObjectStore
} from "../src/platform/object-store";
import {
  enqueueTenantExportInTx,
  executeQueuedTenantExport,
  getTenantExportInTx,
  mintSignedExportDownloadLink,
  purgeExpiredTenantExports,
  readSignedExportBundle,
  resetMemoryExports
} from "../src/domains/lifecycle/export-jobs";
import { verifyEvidenceBundle } from "./verify-evidence";
import { memDb } from "../src/platform/db/mem-db";

const REQUIRE_S3 = process.argv.includes("--require-s3");

function startLocalS3MockServer(): Promise<{ server: http.Server; endpoint: string; objects: Map<string, string> }> {
  const buckets = new Set<string>();
  const objects = new Map<string, string>();

  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization || "";
    if (!auth.startsWith("AWS4-HMAC-SHA256 ")) {
      res.writeHead(403, { "Content-Type": "application/xml" });
      res.end("<Error><Code>AccessDenied</Code></Error>");
      return;
    }

    const url = new URL(req.url || "/", "http://127.0.0.1");
    const segments = url.pathname.replace(/^\/+/, "").split("/").filter(Boolean);
    const bucket = segments[0] ? decodeURIComponent(segments[0]) : "";
    const key = segments.slice(1).map(decodeURIComponent).join("/");

    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      if (!bucket) {
        res.writeHead(400);
        res.end();
        return;
      }

      if (!key) {
        if (req.method === "HEAD") {
          res.writeHead(buckets.has(bucket) ? 200 : 404);
          res.end();
          return;
        }
        if (req.method === "PUT") {
          buckets.add(bucket);
          res.writeHead(200);
          res.end();
          return;
        }
        if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
          const prefix = url.searchParams.get("prefix") || "";
          const matching = [...objects.keys()]
            .filter((full) => full.startsWith(`${bucket}/`) && full.slice(bucket.length + 1).startsWith(prefix))
            .map((full) => full.slice(bucket.length + 1))
            .sort();
          const contents = matching.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("");
          res.writeHead(200, { "Content-Type": "application/xml" });
          res.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`);
          return;
        }
      }

      const fullKey = `${bucket}/${key}`;
      if (req.method === "PUT") {
        buckets.add(bucket);
        objects.set(fullKey, body);
        res.writeHead(200);
        res.end();
        return;
      }
      if (req.method === "GET") {
        const val = objects.get(fullKey);
        if (val === undefined) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(val);
        return;
      }
      if (req.method === "DELETE") {
        objects.delete(fullKey);
        res.writeHead(204);
        res.end();
        return;
      }

      res.writeHead(405);
      res.end();
    });
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Unexpected server address"));
        return;
      }
      resolve({ server, endpoint: `http://127.0.0.1:${addr.port}`, objects });
    });
  });
}

async function main() {
  console.log("\x1b[36m=== Abate S3-Mode Tenant Export & Retention Purge Suite ===\x1b[0m\n");

  let mockHandle: { server: http.Server; endpoint: string; objects: Map<string, string> } | null = null;
  const prevEnv = {
    OBJECT_STORE_MODE: process.env.OBJECT_STORE_MODE,
    OBJECT_STORE_ENDPOINT: process.env.OBJECT_STORE_ENDPOINT,
    OBJECT_STORE_BUCKET: process.env.OBJECT_STORE_BUCKET,
    OBJECT_STORE_REGION: process.env.OBJECT_STORE_REGION,
    OBJECT_STORE_ACCESS_KEY: process.env.OBJECT_STORE_ACCESS_KEY,
    OBJECT_STORE_SECRET_KEY: process.env.OBJECT_STORE_SECRET_KEY
  };

  try {
    const endpoint = process.env.OBJECT_STORE_ENDPOINT || "http://127.0.0.1:9000";
    const accessKey = process.env.OBJECT_STORE_ACCESS_KEY || "minioadmin";
    const secretKey = process.env.OBJECT_STORE_SECRET_KEY || "minioadmin_dev_only";
    const bucket = process.env.OBJECT_STORE_BUCKET || `abate-ci-exports-${Date.now().toString(36)}`;
    const region = process.env.OBJECT_STORE_REGION || "us-east-1";

    let liveMinio = false;
    try {
      const probe = new S3ObjectStore({
        objectStoreEndpoint: endpoint,
        objectStoreBucket: bucket,
        objectStoreRegion: region,
        objectStoreAccessKey: accessKey,
        objectStoreSecretKey: secretKey
      });
      const h = await probe.health();
      liveMinio = h.ok;
    } catch {
      liveMinio = false;
    }

    if (!liveMinio) {
      if (REQUIRE_S3) {
        throw new Error(`--require-s3 set, but S3/MinIO endpoint ${endpoint} is unreachable.`);
      }
      mockHandle = await startLocalS3MockServer();
      process.env.OBJECT_STORE_ENDPOINT = mockHandle.endpoint;
      console.log(`  \x1b[33m[info]\x1b[0m Live MinIO not reachable locally; exercising real S3ObjectStore SigV4 HTTP against embedded S3 server (${mockHandle.endpoint})`);
    } else {
      process.env.OBJECT_STORE_ENDPOINT = endpoint;
      console.log(`  \x1b[32m[live]\x1b[0m Connected to live S3/MinIO endpoint (${endpoint}, bucket=${bucket})`);
    }

    process.env.OBJECT_STORE_MODE = "s3";
    process.env.OBJECT_STORE_BUCKET = bucket;
    process.env.OBJECT_STORE_REGION = region;
    process.env.OBJECT_STORE_ACCESS_KEY = accessKey;
    process.env.OBJECT_STORE_SECRET_KEY = secretKey;
    resetConfigCache();
    setObjectStoreForTests(null);
    resetMemoryExports();

    const store = getObjectStore();
    assert.strictEqual(store.mode, "s3", "Object store must operate in s3 mode");

    // 1. Direct S3ObjectStore SigV4 round-trip: PUT -> GET -> LIST -> DELETE -> GET(null)
    const probeKey = `t/probe/s3-roundtrip-${crypto.randomUUID()}.json`;
    await store.put(probeKey, JSON.stringify({ ok: true }));
    assert.strictEqual(await store.get(probeKey), JSON.stringify({ ok: true }));
    const listed = await store.list!("t/probe/");
    assert.ok(listed.includes(probeKey), "S3 list() must return uploaded object key");
    await store.del!(probeKey);
    assert.strictEqual(await store.get(probeKey), null, "S3 del() must remove object bytes");
    console.log("  \x1b[32m✔\x1b[0m S3ObjectStore SigV4 PUT / GET / LIST / DELETE verified");

    // 2. Async Tenant Export writes verifiable bundle to S3 under t/<tenantId>/exports/
    const pgLive = await checkPgHealth();
    await seedTwoTenants({ persistToPostgres: pgLive });
    const tenantA = GOLDEN_01.tenantA.id;
    let principalA = "00000000-0000-4000-a001-000000000001";
    if (pgLive) {
      principalA = await withTenant(tenantA, async (tx) => {
        const p = await tx.q("SELECT id FROM principal WHERE tenant_id = $1 ORDER BY id ASC LIMIT 1", [tenantA]);
        return String(p.rows[0].id);
      });
    }

    const queued = await withTenant(tenantA, async (tx) =>
      enqueueTenantExportInTx(tx, {
        tenantId: tenantA,
        requestedBy: principalA,
        exportType: "AUDIT_LOG"
      })
    );
    const completed = await executeQueuedTenantExport(tenantA, queued.id);
    if (!completed) {
      throw new Error("Expected queued tenant export to complete, got null");
    }
    assert.strictEqual(completed.state, "COMPLETED");
    assert.ok(completed.objectKey.startsWith(`t/${tenantA}/exports/`), "S3 object key must be tenant-prefixed");

    const rawS3Bytes = await store.get(completed.objectKey);
    assert.ok(rawS3Bytes && rawS3Bytes.length > 0, "Completed export bytes must exist in S3");

    const signed = mintSignedExportDownloadLink(completed, 300);
    const verifiedBytes = await readSignedExportBundle(completed, tenantA, signed.token);
    const verification = verifyEvidenceBundle(JSON.parse(verifiedBytes.toString("utf8")));
    assert.strictEqual(verification.valid, true, `S3 export bundle failed Merkle verification: ${verification.errors.join("; ")}`);
    console.log(`  \x1b[32m✔\x1b[0m Async tenant export persisted to S3 (${completed.objectKey}) and verified via signed link`);

    // 3. Derived-copy retention purge respects active legal hold, then purges S3 bytes + metadata
    const futureAfterExpiry = new Date(Date.parse(completed.expiresAt) + 3600_000);
    const holdId = crypto.randomUUID();
    if (pgLive) {
      await withTenant(tenantA, async (tx) => {
        await tx.q(
          `INSERT INTO legal_hold (id, tenant_id, data_category, matter_ref, reason, placed_by, scope_connection_id, placed_at, released_at)
           VALUES ($1, $2, 'WORK_FACT', 'S3-PURGE-HOLD', 'Verify legal hold blocks S3 export purge', $3, NULL, now(), NULL)`,
          [holdId, tenantA, principalA]
        );
      });
    } else {
      memDb.legalHolds.set(holdId, {
        id: holdId,
        tenant_id: tenantA,
        scope_connection_id: null,
        released_at: null
      });
    }

    const heldResult = await purgeExpiredTenantExports(tenantA, futureAfterExpiry);
    assert.strictEqual(heldResult.purged, 0, "Active tenant-wide legal hold must block S3 export purge");
    assert.ok(heldResult.held >= 1, "Held export must be counted in held total");
    assert.ok((await store.get(completed.objectKey)) !== null, "S3 export bytes must remain intact under legal hold");

    if (pgLive) {
      await withTenant(tenantA, async (tx) => {
        await tx.q(
          "UPDATE legal_hold SET released_at = now(), released_by = $3, release_reason = 'S3 purge test release' WHERE tenant_id = $1 AND id = $2",
          [tenantA, holdId, principalA]
        );
      });
    } else {
      memDb.legalHolds.delete(holdId);
    }

    const purgedResult = await purgeExpiredTenantExports(tenantA, futureAfterExpiry);
    assert.ok(purgedResult.purged >= 1, "Expired export must purge once legal hold is released");
    assert.strictEqual(await store.get(completed.objectKey), null, "S3 export object bytes must be deleted on retention purge");
    const afterPurgeMeta = await withTenant(tenantA, async (tx) => getTenantExportInTx(tx, tenantA, completed.id));
    assert.strictEqual(afterPurgeMeta, null, "Purged export metadata row must be deleted");
    console.log("  \x1b[32m✔\x1b[0m Derived-copy S3 retention purge respects legal holds and deletes S3 object bytes + metadata");

    console.log(`\n\x1b[32m[SUCCESS] S3-mode export & purge suite passed (liveMinio=${liveMinio}, pgLive=${pgLive}).\x1b[0m`);
  } finally {
    if (mockHandle) {
      await new Promise<void>((resolve) => mockHandle!.server.close(() => resolve()));
    }
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetConfigCache();
    setObjectStoreForTests(null);
  }
}

main().catch((err) => {
  console.error("\x1b[31m[FAILED]\x1b[0m", err);
  process.exit(1);
});
