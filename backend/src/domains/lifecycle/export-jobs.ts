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
import { checkPgHealth, type Tx } from "../../platform/db/with-tenant";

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
  await putVerified(store, objectKey, bundleStr, "application/json");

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
