// backend/src/domains/lifecycle/export-jobs.ts
// Content-addressed tenant data exports (own audit log & evidence packages)
// with Merkle proofs compatible with backend/tools/verify-evidence.ts and
// short-lived signed download tokens bound to (tenantId, objectKey).

import crypto from "node:crypto";
import { canonicalJson, sha256Hex } from "../../platform/canonical";
import { buildMerkleTree } from "../../platform/merkle";
import {
  getObjectStore,
  putVerified,
  readVerified,
  signObjectDownloadToken,
  verifyObjectDownloadToken
} from "../../platform/object-store";
import { AppError } from "../../platform/errors";
import { checkPgHealth, withTenant, withWorker, type Tx } from "../../platform/db/with-tenant";
import { memDb } from "../../platform/db/mem-db";
import { emitJobFailedNotification } from "../notifications";

export const MAX_EXPORT_BUNDLE_BYTES = 10 * 1024 * 1024; // 10 MiB hard ceiling per tenant export artifact

const FORBIDDEN_EXPORT_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: "metric_snapshot", re: /\bmetric_snapshot\b/i },
  { label: "disclosure_ledger", re: /\bdisclosure_ledger\b/i },
  { label: "identity_map", re: /\bidentity_map\b/i },
  { label: "pseudonym token", re: /\bpsn_[a-z0-9_-]{4,}\b/i },
  { label: "subject_ref field", re: /"subject_ref"\s*:/i },
  { label: "below-floor cohort count", re: /\b(?:n\s*=\s*[0-9]|"contributor_count"\s*:\s*[0-9]\b|"contributors"\s*:\s*[0-9]\b)/i }
];

/**
 * Constitutional export boundary scanner: fails closed if any export bundle
 * exceeds MAX_EXPORT_BUNDLE_BYTES or contains forbidden protected-plane tables,
 * pseudonym tokens, or below-floor counts.
 */
export function assertSafeExportBundle(bundleStr: string, maxBytes: number = MAX_EXPORT_BUNDLE_BYTES): void {
  const bytes = Buffer.byteLength(bundleStr, "utf8");
  if (bytes > maxBytes) {
    throw new AppError("VALIDATION", `Tenant export exceeds maximum allowed size (${maxBytes} bytes).`);
  }
  for (const rule of FORBIDDEN_EXPORT_PATTERNS) {
    if (rule.re.test(bundleStr)) {
      throw new AppError(
        "FORBIDDEN",
        `Tenant export refused by constitutional boundary scanner (${rule.label} is prohibited in exports).`
      );
    }
  }
}

export type TenantExportType = "AUDIT_LOG" | "EVIDENCE_PACKAGE";

export interface TenantExportArtifactRecord {
  id: string;
  tenantId: string;
  jobId: string;
  exportType: TenantExportType;
  objectKey: string;
  sha256: string;
  manifestHash: string;
  byteSize: number;
  requestedBy: string;
  state: "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED";
  errorCode: string | null;
  createdAt: string;
  expiresAt: string;
}

const memExports = new Map<string, TenantExportArtifactRecord>();

export function resetMemoryExports(): void {
  memExports.clear();
}

function buildVerifiableBundle(args: {
  exportId: string;
  tenantId: string;
  exportType: TenantExportType;
  issuedAt: string;
  items: Array<{ kind: string; id: string; body: unknown }>;
}): { bundleStr: string; bundleSha256: string; manifestHash: string } {
  const normalizedItems = args.items.length > 0
    ? args.items
    : [{ kind: args.exportType === "AUDIT_LOG" ? "audit_event_summary" : "evidence_summary", id: args.exportId, body: { empty: true, exportType: args.exportType } }];

  const itemsFiles: Record<string, string> = {};
  const manifestItems: Array<{ type: string; id: string; sha256: string; objectKey: string; bytes: number }> = [];
  const leafHashes: string[] = [];

  for (const item of normalizedItems) {
    const serialized = canonicalJson(item.body);
    const hash = sha256Hex(serialized);
    const itemObjectKey = `items/${hash}.json`;
    itemsFiles[itemObjectKey] = serialized;
    leafHashes.push(hash);
    manifestItems.push({
      type: item.kind,
      id: item.id,
      sha256: hash,
      objectKey: itemObjectKey,
      bytes: Buffer.byteLength(serialized, "utf8")
    });
  }

  const tree = buildMerkleTree(leafHashes);

  const manifestWithoutHash = {
    schema: "abate.evidence.v1",
    packageId: args.exportId,
    tenantId: args.tenantId,
    exportType: args.exportType,
    issuedAt: args.issuedAt,
    itemCount: manifestItems.length,
    merkleRoot: tree.root,
    items: manifestItems
  };
  const manifestHash = sha256Hex(canonicalJson(manifestWithoutHash));
  const manifest = {
    ...manifestWithoutHash,
    merkleProofs: tree.leafProofs,
    manifestHash
  };

  const bundleObj = {
    manifest,
    itemsFiles
  };
  const bundleStr = canonicalJson(bundleObj);
  assertSafeExportBundle(bundleStr);
  const bundleSha256 = sha256Hex(bundleStr);
  return { bundleStr, bundleSha256, manifestHash };
}

export async function createTenantExportInTx(
  tx: Tx,
  args: {
    tenantId: string;
    requestedBy: string;
    exportType: TenantExportType;
    packageId?: string;
    ttlDays?: number;
  }
): Promise<TenantExportArtifactRecord> {
  const exportId = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  const issuedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + (args.ttlDays ?? 7) * 86_400_000).toISOString();

  let items: Array<{ kind: string; id: string; body: unknown }> = [];

  if (args.exportType === "AUDIT_LOG") {
    const res = await tx.q(`SELECT * FROM audit_event ORDER BY occurred_at DESC, id DESC LIMIT 1000`);
    items = res.rows.map((r: any) => ({
      kind: "audit_event",
      id: String(r.id),
      body: {
        id: r.id,
        tenant_id: r.tenant_id,
        actor_id: r.actor_id,
        purpose: r.purpose,
        command: r.command,
        resource_type: r.resource_type,
        resource_id: r.resource_id,
        resource_version: r.resource_version,
        result: r.result,
        evidence_refs: r.evidence_refs ?? [],
        occurred_at: r.occurred_at
      }
    }));
  } else {
    const pkgQuery = args.packageId
      ? await tx.q(`SELECT * FROM evidence_package WHERE id = $1 AND tenant_id = $2`, [args.packageId, args.tenantId])
      : await tx.q(`SELECT * FROM evidence_package WHERE tenant_id = $1 ORDER BY issued_at DESC LIMIT 1`, [args.tenantId]);
    if (args.packageId && (!pkgQuery.rowCount || pkgQuery.rowCount === 0)) {
      throw new AppError("NOT_FOUND", "Evidence package not found.");
    }
    if (pkgQuery.rows.length > 0) {
      const pkg = pkgQuery.rows[0];
      const itemRes = await tx.q(`SELECT * FROM evidence_item WHERE package_id = $1`, [pkg.id]);
      items = [
        { kind: "evidence_package", id: String(pkg.id), body: pkg },
        ...itemRes.rows.map((it: any) => ({
          kind: String(it.item_kind || "evidence_item"),
          id: String(it.item_id || it.id),
          body: it
        }))
      ];
    }
  }

  const { bundleStr, bundleSha256, manifestHash } = buildVerifiableBundle({
    exportId,
    tenantId: args.tenantId,
    exportType: args.exportType,
    issuedAt,
    items
  });

  const objectKey = `t/${args.tenantId}/exports/${bundleSha256}.json`;
  const store = getObjectStore();
  await putVerified(store, objectKey, bundleStr, bundleSha256);

  const record: TenantExportArtifactRecord = {
    id: exportId,
    tenantId: args.tenantId,
    jobId,
    exportType: args.exportType,
    objectKey,
    sha256: bundleSha256,
    manifestHash,
    byteSize: Buffer.byteLength(bundleStr, "utf8"),
    requestedBy: args.requestedBy,
    state: "COMPLETED",
    errorCode: null,
    createdAt: issuedAt,
    expiresAt
  };

  if (await checkPgHealth()) {
    await tx.q(
      `INSERT INTO async_job (id, tenant_id, job_type, state, progress, result_summary, error_code)
       VALUES ($1, $2, $3, 'COMPLETED', 100, $4::jsonb, NULL)`,
      [
        jobId,
        args.tenantId,
        `TENANT_EXPORT_${args.exportType}`,
        JSON.stringify({ exportId, sha256: bundleSha256, manifestHash, byteSize: record.byteSize })
      ]
    );
    await tx.q(
      `INSERT INTO tenant_export_artifact (
         id, tenant_id, job_id, export_type, object_key, sha256, manifest_hash,
         byte_size, requested_by, state, error_code, created_at, expires_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'COMPLETED', NULL, $10, $11)`,
      [
        record.id,
        record.tenantId,
        record.jobId,
        record.exportType,
        record.objectKey,
        record.sha256,
        record.manifestHash,
        record.byteSize,
        record.requestedBy,
        record.createdAt,
        record.expiresAt
      ]
    );
  } else {
    memExports.set(record.id, record);
  }

  return record;
}

/**
 * Queues a tenant data export as an asynchronous background job (QUEUED -> RUNNING -> COMPLETED/FAILED).
 * Processed by the worker loop (processPendingTenantExports) or immediate background execution.
 */
export async function enqueueTenantExportInTx(
  tx: Tx,
  args: {
    tenantId: string;
    requestedBy: string;
    exportType: TenantExportType;
    packageId?: string;
    ttlDays?: number;
  }
): Promise<TenantExportArtifactRecord> {
  const exportId = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  const issuedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + (args.ttlDays ?? 7) * 86_400_000).toISOString();

  const record: TenantExportArtifactRecord = {
    id: exportId,
    tenantId: args.tenantId,
    jobId,
    exportType: args.exportType,
    objectKey: args.packageId ? `pending:pkg:${args.packageId}` : "pending",
    sha256: "",
    manifestHash: "",
    byteSize: 0,
    requestedBy: args.requestedBy,
    state: "QUEUED",
    errorCode: null,
    createdAt: issuedAt,
    expiresAt
  };

  if (await checkPgHealth()) {
    await tx.q(
      `INSERT INTO async_job (id, tenant_id, job_type, state, progress, result_summary, error_code)
       VALUES ($1, $2, $3, 'QUEUED', 0, $4::jsonb, NULL)`,
      [
        jobId,
        args.tenantId,
        `TENANT_EXPORT_${args.exportType}`,
        JSON.stringify({ exportId, packageId: args.packageId ?? null })
      ]
    );
    await tx.q(
      `INSERT INTO tenant_export_artifact (
         id, tenant_id, job_id, export_type, object_key, sha256, manifest_hash,
         byte_size, requested_by, state, error_code, created_at, expires_at
       )
       VALUES ($1, $2, $3, $4, $5, '', '', 0, $6, 'QUEUED', NULL, $7, $8)`,
      [
        record.id,
        record.tenantId,
        record.jobId,
        record.exportType,
        record.objectKey,
        record.requestedBy,
        record.createdAt,
        record.expiresAt
      ]
    );
  } else {
    memExports.set(record.id, record);
  }

  return record;
}

/**
 * Executes a single QUEUED tenant export artifact inside a tenant-scoped transaction,
 * transitioning QUEUED -> RUNNING -> COMPLETED (or FAILED + JOB_FAILED notification).
 */
export async function executeQueuedTenantExport(
  tenantId: string,
  exportId: string
): Promise<TenantExportArtifactRecord | null> {
  const pkgPrefix = "pending:pkg:";
  if (!(await checkPgHealth())) {
    const rec = memExports.get(exportId);
    if (!rec || rec.tenantId !== tenantId || rec.state !== "QUEUED") return null;
    rec.state = "RUNNING";
    try {
      const packageId = rec.objectKey.startsWith(pkgPrefix) ? rec.objectKey.slice(pkgPrefix.length) : undefined;
      const completed = await withTenant(tenantId, async (tx) => {
        let items: Array<{ kind: string; id: string; body: unknown }> = [];
        if (rec.exportType === "AUDIT_LOG") {
          const res = await tx.q(`SELECT * FROM audit_event ORDER BY occurred_at DESC, id DESC LIMIT 1000`);
          items = res.rows.map((r: any) => ({
            kind: "audit_event",
            id: String(r.id),
            body: {
              id: r.id,
              tenant_id: r.tenant_id,
              actor_id: r.actor_id,
              purpose: r.purpose,
              command: r.command,
              resource_type: r.resource_type,
              resource_id: r.resource_id,
              resource_version: r.resource_version,
              result: r.result,
              evidence_refs: r.evidence_refs ?? [],
              occurred_at: r.occurred_at
            }
          }));
        } else {
          const pkgQuery = packageId
            ? await tx.q(`SELECT * FROM evidence_package WHERE id = $1 AND tenant_id = $2`, [packageId, tenantId])
            : await tx.q(`SELECT * FROM evidence_package WHERE tenant_id = $1 ORDER BY issued_at DESC LIMIT 1`, [tenantId]);
          if (packageId && (!pkgQuery.rowCount || pkgQuery.rowCount === 0)) {
            throw new AppError("NOT_FOUND", "Evidence package not found.");
          }
          if (pkgQuery.rows.length > 0) {
            const pkg = pkgQuery.rows[0];
            const itemRes = await tx.q(`SELECT * FROM evidence_item WHERE package_id = $1`, [pkg.id]);
            items = [
              { kind: "evidence_package", id: String(pkg.id), body: pkg },
              ...itemRes.rows.map((it: any) => ({
                kind: String(it.item_kind || "evidence_item"),
                id: String(it.item_id || it.id),
                body: it
              }))
            ];
          }
        }
        const { bundleStr, bundleSha256, manifestHash } = buildVerifiableBundle({
          exportId: rec.id,
          tenantId,
          exportType: rec.exportType,
          issuedAt: rec.createdAt,
          items
        });
        const objectKey = `t/${tenantId}/exports/${bundleSha256}.json`;
        await putVerified(getObjectStore(), objectKey, bundleStr, bundleSha256);
        rec.objectKey = objectKey;
        rec.sha256 = bundleSha256;
        rec.manifestHash = manifestHash;
        rec.byteSize = Buffer.byteLength(bundleStr, "utf8");
        rec.state = "COMPLETED";
        rec.errorCode = null;
        return rec;
      });
      return completed;
    } catch (err: any) {
      rec.state = "FAILED";
      rec.errorCode = err instanceof AppError ? err.code : "EXPORT_FAILED";
      await emitJobFailedNotification({
        tenantId,
        recipientPrincipalId: rec.requestedBy,
        jobId: rec.jobId,
        jobType: `TENANT_EXPORT_${rec.exportType}`,
        errorCode: rec.errorCode
      });
      return rec;
    }
  }

  return await withTenant(tenantId, async (tx) => {
    const found = await tx.q(
      `UPDATE tenant_export_artifact
       SET state = 'RUNNING'
       WHERE id = $1 AND tenant_id = $2 AND state = 'QUEUED'
       RETURNING *`,
      [exportId, tenantId]
    );
    if (!found.rowCount || found.rowCount === 0) return null;
    const row = found.rows[0];
    const packageId = String(row.object_key || "").startsWith(pkgPrefix)
      ? String(row.object_key).slice(pkgPrefix.length)
      : undefined;
    try {
      let items: Array<{ kind: string; id: string; body: unknown }> = [];
      if (row.export_type === "AUDIT_LOG") {
        const res = await tx.q(`SELECT * FROM audit_event ORDER BY occurred_at DESC, id DESC LIMIT 1000`);
        items = res.rows.map((r: any) => ({
          kind: "audit_event",
          id: String(r.id),
          body: {
            id: r.id,
            tenant_id: r.tenant_id,
            actor_id: r.actor_id,
            purpose: r.purpose,
            command: r.command,
            resource_type: r.resource_type,
            resource_id: r.resource_id,
            resource_version: r.resource_version,
            result: r.result,
            evidence_refs: r.evidence_refs ?? [],
            occurred_at: r.occurred_at
          }
        }));
      } else {
        const pkgQuery = packageId
          ? await tx.q(`SELECT * FROM evidence_package WHERE id = $1 AND tenant_id = $2`, [packageId, tenantId])
          : await tx.q(`SELECT * FROM evidence_package WHERE tenant_id = $1 ORDER BY issued_at DESC LIMIT 1`, [tenantId]);
        if (packageId && (!pkgQuery.rowCount || pkgQuery.rowCount === 0)) {
          throw new AppError("NOT_FOUND", "Evidence package not found.");
        }
        if (pkgQuery.rows.length > 0) {
          const pkg = pkgQuery.rows[0];
          const itemRes = await tx.q(`SELECT * FROM evidence_item WHERE package_id = $1`, [pkg.id]);
          items = [
            { kind: "evidence_package", id: String(pkg.id), body: pkg },
            ...itemRes.rows.map((it: any) => ({
              kind: String(it.item_kind || "evidence_item"),
              id: String(it.item_id || it.id),
              body: it
            }))
          ];
        }
      }
      const { bundleStr, bundleSha256, manifestHash } = buildVerifiableBundle({
        exportId: String(row.id),
        tenantId,
        exportType: row.export_type as TenantExportType,
        issuedAt: String(row.created_at),
        items
      });
      const objectKey = `t/${tenantId}/exports/${bundleSha256}.json`;
      const byteSize = Buffer.byteLength(bundleStr, "utf8");
      await putVerified(getObjectStore(), objectKey, bundleStr, bundleSha256);
      await tx.q(
        `UPDATE tenant_export_artifact
         SET object_key = $3, sha256 = $4, manifest_hash = $5, byte_size = $6, state = 'COMPLETED', error_code = NULL
         WHERE id = $1 AND tenant_id = $2`,
        [row.id, tenantId, objectKey, bundleSha256, manifestHash, byteSize]
      );
      if (row.job_id) {
        await tx.q(
          `UPDATE async_job
           SET state = 'COMPLETED', progress = 100, result_summary = $2::jsonb, error_code = NULL, updated_at = now()
           WHERE id = $1`,
          [row.job_id, JSON.stringify({ exportId: row.id, sha256: bundleSha256, manifestHash, byteSize })]
        );
      }
      return {
        id: String(row.id),
        tenantId,
        jobId: String(row.job_id || ""),
        exportType: row.export_type as TenantExportType,
        objectKey,
        sha256: bundleSha256,
        manifestHash,
        byteSize,
        requestedBy: String(row.requested_by),
        state: "COMPLETED",
        errorCode: null,
        createdAt: String(row.created_at),
        expiresAt: String(row.expires_at)
      };
    } catch (err: any) {
      const errorCode = err instanceof AppError ? err.code : "EXPORT_FAILED";
      await tx.q(
        `UPDATE tenant_export_artifact SET state = 'FAILED', error_code = $3 WHERE id = $1 AND tenant_id = $2`,
        [row.id, tenantId, errorCode]
      );
      if (row.job_id) {
        await tx.q(
          `UPDATE async_job SET state = 'FAILED', error_code = $2, updated_at = now() WHERE id = $1`,
          [row.job_id, errorCode]
        );
      }
      void emitJobFailedNotification({
        tenantId,
        recipientPrincipalId: String(row.requested_by),
        jobId: String(row.job_id || row.id),
        jobType: `TENANT_EXPORT_${row.export_type}`,
        errorCode
      });
      return {
        id: String(row.id),
        tenantId,
        jobId: String(row.job_id || ""),
        exportType: row.export_type as TenantExportType,
        objectKey: String(row.object_key || ""),
        sha256: "",
        manifestHash: "",
        byteSize: 0,
        requestedBy: String(row.requested_by),
        state: "FAILED",
        errorCode,
        createdAt: String(row.created_at),
        expiresAt: String(row.expires_at)
      };
    }
  });
}

/**
 * Worker pass: drains up to `limit` QUEUED tenant exports.
 */
export async function processPendingTenantExports(limit = 10): Promise<{ processed: number; failed: number }> {
  let processed = 0;
  let failed = 0;
  if (!(await checkPgHealth())) {
    const queued = Array.from(memExports.values())
      .filter((r) => r.state === "QUEUED")
      .slice(0, limit);
    for (const q of queued) {
      const res = await executeQueuedTenantExport(q.tenantId, q.id);
      if (res?.state === "COMPLETED") processed++;
      else if (res?.state === "FAILED") failed++;
    }
    return { processed, failed };
  }

  const pending = await withWorker(async (tx) => {
    const res = await tx.q(
      `SELECT id, tenant_id FROM tenant_export_artifact WHERE state = 'QUEUED' ORDER BY created_at ASC LIMIT $1`,
      [limit]
    );
    return res.rows as Array<{ id: string; tenant_id: string }>;
  });
  for (const row of pending) {
    const res = await executeQueuedTenantExport(String(row.tenant_id), String(row.id));
    if (res?.state === "COMPLETED") processed++;
    else if (res?.state === "FAILED") failed++;
  }
  return { processed, failed };
}

/**
 * Source-identity digest for a purged export artifact. Namespaced so it can never collide with
 * work-fact record_key_digest values used to refuse re-ingestion of purged records.
 */
function exportRecordKeyDigest(artifactId: string): string {
  return sha256Hex(`TENANT_EXPORT:${artifactId}`);
}

/**
 * Propagates deletion/retention to derived tenant export copies:
 * - Honors active tenant-wide legal holds (held exports are NOT purged).
 * - Writes a content-free cryptographic tombstone (SHA-256 digest only) before deletion.
 * - Deletes the object-store bytes and removes the expired tenant_export_artifact row.
 */
export async function purgeExpiredTenantExports(
  tenantId: string,
  now: Date = new Date()
): Promise<{ purged: number; held: number }> {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const store = getObjectStore();

  if (!(await checkPgHealth())) {
    let hasTenantHold = false;
    for (const h of memDb.legalHolds.values()) {
      if (h.tenant_id === tenantId && !h.released_at && !h.scope_connection_id) {
        hasTenantHold = true;
        break;
      }
    }
    const expired = Array.from(memExports.values()).filter(
      (r) => r.tenantId === tenantId && Date.parse(r.expiresAt) <= nowMs
    );
    if (expired.length === 0) return { purged: 0, held: 0 };
    if (hasTenantHold) return { purged: 0, held: expired.length };

    let purged = 0;
    const runId = crypto.randomUUID();
    for (const art of expired) {
      const tombId = crypto.randomUUID();
      memDb.deletionTombstones.set(tombId, {
        id: tombId,
        tenant_id: tenantId,
        run_id: runId,
        data_category: "TENANT_EXPORT",
        record_ref: art.id,
        record_digest: art.sha256 || sha256Hex(art.id),
        record_key_digest: exportRecordKeyDigest(art.id),
        deleted_at: nowIso,
        verified_at: nowIso
      });
      if (art.objectKey && !art.objectKey.startsWith("pending") && store.del) {
        await store.del(art.objectKey);
      }
      memExports.delete(art.id);
      purged++;
    }
    return { purged, held: 0 };
  }

  return await withTenant(tenantId, async (tx) => {
    const holdsRes = await tx.q(
      `SELECT id FROM legal_hold WHERE tenant_id = $1 AND released_at IS NULL AND scope_connection_id IS NULL LIMIT 1`,
      [tenantId]
    );
    const expRes = await tx.q(
      `SELECT id, object_key, sha256 FROM tenant_export_artifact WHERE tenant_id = $1 AND expires_at <= $2`,
      [tenantId, nowIso]
    );
    if (expRes.rows.length === 0) return { purged: 0, held: 0 };
    if (holdsRes.rows.length > 0) return { purged: 0, held: expRes.rows.length };

    let purged = 0;
    // One purge pass = one run; deletion_tombstone.run_id / record_ref / record_key_digest are NOT NULL.
    const runId = crypto.randomUUID();
    for (const row of expRes.rows) {
      const artifactId = String(row.id);
      const digest = String(row.sha256 || sha256Hex(artifactId));
      await tx.q(
        `INSERT INTO deletion_tombstone (id, tenant_id, run_id, data_category, record_ref, record_digest, record_key_digest, deleted_at, verified_at)
         VALUES ($1, $2, $3, 'TENANT_EXPORT', $4, $5, $6, $7, $7)
         ON CONFLICT DO NOTHING`,
        [crypto.randomUUID(), tenantId, runId, artifactId, digest, exportRecordKeyDigest(artifactId), nowIso]
      );
      const objectKey = String(row.object_key || "");
      if (objectKey && !objectKey.startsWith("pending") && store.del) {
        await store.del(objectKey);
      }
      await tx.q(`DELETE FROM tenant_export_artifact WHERE id = $1 AND tenant_id = $2`, [row.id, tenantId]);
      purged++;
    }
    return { purged, held: 0 };
  });
}

export async function listTenantExportsInTx(
  tx: Tx,
  tenantId: string,
  exportType?: TenantExportType
): Promise<TenantExportArtifactRecord[]> {
  if (!(await checkPgHealth())) {
    return Array.from(memExports.values())
      .filter((r) => r.tenantId === tenantId && (!exportType || r.exportType === exportType))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }

  const res = exportType
    ? await tx.q(
        `SELECT * FROM tenant_export_artifact WHERE tenant_id = $1 AND export_type = $2 ORDER BY created_at DESC, id DESC LIMIT 200`,
        [tenantId, exportType]
      )
    : await tx.q(
        `SELECT * FROM tenant_export_artifact WHERE tenant_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200`,
        [tenantId]
      );

  return res.rows.map((r: any) => ({
    id: r.id,
    tenantId: r.tenant_id,
    jobId: r.job_id,
    exportType: r.export_type,
    objectKey: r.object_key,
    sha256: r.sha256,
    manifestHash: r.manifest_hash,
    byteSize: Number(r.byte_size),
    requestedBy: r.requested_by,
    state: r.state,
    errorCode: r.error_code ?? null,
    createdAt: r.created_at,
    expiresAt: r.expires_at
  }));
}

export async function getTenantExportInTx(
  tx: Tx,
  tenantId: string,
  exportId: string
): Promise<TenantExportArtifactRecord | null> {
  if (!(await checkPgHealth())) {
    const rec = memExports.get(exportId);
    if (!rec || rec.tenantId !== tenantId) return null;
    return rec;
  }

  const res = await tx.q(
    `SELECT * FROM tenant_export_artifact WHERE id = $1 AND tenant_id = $2`,
    [exportId, tenantId]
  );
  if (!res.rowCount || res.rowCount === 0) return null;
  const r = res.rows[0];
  return {
    id: r.id,
    tenantId: r.tenant_id,
    jobId: r.job_id,
    exportType: r.export_type,
    objectKey: r.object_key,
    sha256: r.sha256,
    manifestHash: r.manifest_hash,
    byteSize: Number(r.byte_size),
    requestedBy: r.requested_by,
    state: r.state,
    errorCode: r.error_code ?? null,
    createdAt: r.created_at,
    expiresAt: r.expires_at
  };
}

export function mintSignedExportDownloadLink(
  artifact: TenantExportArtifactRecord,
  ttlSeconds = 300
): { exportId: string; downloadUrl: string; token: string; expiresAt: string; sha256: string; manifestHash: string } {
  const { token, expiresAt } = signObjectDownloadToken(artifact.tenantId, artifact.objectKey, ttlSeconds);
  return {
    exportId: artifact.id,
    downloadUrl: `/api/v2/exports/${artifact.id}/download?token=${encodeURIComponent(token)}`,
    token,
    expiresAt,
    sha256: artifact.sha256,
    manifestHash: artifact.manifestHash
  };
}

export async function readSignedExportBundle(
  artifact: TenantExportArtifactRecord,
  callerTenantId: string,
  token: string
): Promise<Buffer> {
  if (artifact.tenantId !== callerTenantId) {
    throw new AppError("FORBIDDEN", "Signed export link is not valid for this tenant.");
  }
  if (!verifyObjectDownloadToken(token, callerTenantId, artifact.objectKey)) {
    throw new AppError("FORBIDDEN", "Signed export link is invalid or expired.");
  }
  const store = getObjectStore();
  const content = await readVerified(store, artifact.objectKey, artifact.sha256);
  return Buffer.from(content, "utf8");
}
