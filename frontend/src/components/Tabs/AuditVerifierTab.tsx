// frontend/src/components/Tabs/AuditVerifierTab.tsx
// Browser Offline Evidence Bundle Verifier & Merkle Inclusion Viewer
// Explicitly reminds users: Hashes prove files are unchanged, NOT that claims are true.

import React, { useCallback, useEffect, useState } from "react";
import {
  api,
  ApiError,
  PRESET_TENANTS,
  verifyEvidencePackageServer,
  createTenantExport,
  mintExportDownloadLink,
  downloadSignedExportBundle
} from "../../api/client";
import { StateView } from "../StateView";
import { CorrectionBanner } from "../CorrectionBanner";
import { Badge, PageHeader } from "../ui";
import { formatTenantDate } from "../../utils/datetime";

function fmtVerifierErr(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    return `${err.message} (Request ID: ${err.requestId})`;
  }
  return err instanceof Error ? err.message : fallback;
}

interface AuditVerifierTabProps {
  currentTenant: typeof PRESET_TENANTS[0];
  token: string | null;
}

interface MerkleProofStep {
  sibling: string;
  position: "left" | "right";
}

interface MerkleTreeResult {
  root: string;
  levels: string[][];
}

interface VerificationReport {
  valid: boolean;
  bytesVerifiedCount: number;
  metadataOnly: boolean;
  /** Some, but not all, artifact bytes were present and re-hashed: the rest cannot be proven unchanged. */
  partial: boolean;
  manifestHashExpected: string | null;
  manifestHashActual: string | null;
  manifestMatch: boolean;
  merkleRootExpected: string;
  merkleRootActual: string | null;
  merkleMatch: boolean;
  levels: string[][];
  itemResults: Array<{
    type: string;
    id: string;
    version: number;
    expectedSha256: string;
    computedSha256: string | null;
    status: "VERIFIED" | "MISMATCH" | "NO_BYTES_INLINE";
    proof: MerkleProofStep[];
  }>;
  errors: string[];
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

async function sha256HexBrowser(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await window.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function buildBrowserMerkleTree(itemSha256s: string[]): Promise<MerkleTreeResult> {
  if (itemSha256s.length === 0) {
    const emptyRoot = await sha256HexBrowser("abate.merkle.empty.v1");
    return { root: emptyRoot, levels: [[emptyRoot]] };
  }

  const leaves = await Promise.all(
    itemSha256s.map((sha) => sha256HexBrowser(`abate.merkle.leaf.v1:${sha}`))
  );
  const levels: string[][] = [leaves];

  let current = leaves;
  while (current.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < current.length; i += 2) {
      const left = current[i];
      const right = current[i + 1] ?? current[i];
      next.push(await sha256HexBrowser(`abate.merkle.node.v1:${left}:${right}`));
    }
    levels.push(next);
    current = next;
  }

  return { root: levels[levels.length - 1][0], levels };
}

function computeProofFromLevels(levels: string[][], leafIndex: number): MerkleProofStep[] {
  const proof: MerkleProofStep[] = [];
  let idx = leafIndex;
  for (let lvl = 0; lvl < levels.length - 1; lvl++) {
    const layer = levels[lvl];
    const isRightNode = idx % 2 === 1;
    const siblingIdx = isRightNode ? idx - 1 : idx + 1;
    const sibling = layer[siblingIdx] ?? layer[idx];
    proof.push({ sibling, position: isRightNode ? "left" : "right" });
    idx = Math.floor(idx / 2);
  }
  return proof;
}

async function verifyBundleInBrowser(
  rawText: string,
  opts?: { serverVerifiedItems?: number }
): Promise<VerificationReport> {
  const pkg = JSON.parse(rawText);
  const manifest = pkg?.manifest ? pkg.manifest : pkg;
  const errors: string[] = [];

  if (!manifest || !Array.isArray(manifest.items) || !manifest.manifestHash) {
    throw new Error("Bundle must contain a manifest with 'items' array and 'manifestHash'.");
  }

  const normalized = manifest.items.map((it: any) => ({
    type: String(it.type ?? it.itemType ?? "unknown"),
    id: String(it.id ?? it.itemId ?? "unknown"),
    version: Number(it.version ?? it.itemVersion ?? 1),
    sha256: String(it.sha256 ?? ""),
    objectKey: it.objectKey ? String(it.objectKey) : undefined
  }));

  const tree = await buildBrowserMerkleTree(normalized.map((it: any) => it.sha256));
  const itemResults: VerificationReport["itemResults"] = [];

  for (let i = 0; i < normalized.length; i++) {
    const item = normalized[i];
    const proof = computeProofFromLevels(tree.levels, i);
    let computedSha256: string | null = null;
    let status: "VERIFIED" | "MISMATCH" | "NO_BYTES_INLINE" = "NO_BYTES_INLINE";

    if (pkg.itemsFiles && item.objectKey && pkg.itemsFiles[item.objectKey]) {
      computedSha256 = await sha256HexBrowser(pkg.itemsFiles[item.objectKey]);
      status = computedSha256 === item.sha256 ? "VERIFIED" : "MISMATCH";
    } else if (pkg.artifacts) {
      let artPayload: unknown = undefined;
      if (Array.isArray(pkg.artifacts)) {
        const found = pkg.artifacts.find(
          (a: any) => a && a.type === item.type && a.id === item.id && (a.version === undefined || a.version === item.version)
        );
        artPayload = found ? (found.data !== undefined ? found.data : found) : undefined;
      } else if (pkg.artifacts[`${item.type}:${item.id}`]) {
        artPayload = pkg.artifacts[`${item.type}:${item.id}`];
      }
      if (artPayload !== undefined) {
        computedSha256 = await sha256HexBrowser(canonicalJson(artPayload));
        status = computedSha256 === item.sha256 ? "VERIFIED" : "MISMATCH";
      }
    }

    if (status === "MISMATCH") {
      errors.push(`Artifact SHA-256 mismatch at ${item.type}:${item.id}`);
    }

    itemResults.push({
      type: item.type,
      id: item.id,
      version: item.version,
      expectedSha256: item.sha256,
      computedSha256,
      status,
      proof
    });
  }

  const merkleRootActual = manifest.merkleRoot ? String(manifest.merkleRoot) : null;
  const merkleMatch = merkleRootActual ? merkleRootActual === tree.root : true;
  if (merkleRootActual && !merkleMatch) {
    errors.push(`Merkle root mismatch: expected ${tree.root}, got ${merkleRootActual}`);
  }

  let manifestHashExpected: string | null = null;
  if (pkg.manifest) {
    const base: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(pkg.manifest)) {
      if (k !== "manifestHash" && k !== "merkleProofs") {
        base[k] = v;
      }
    }
    manifestHashExpected = await sha256HexBrowser(canonicalJson(base));
  } else {
    const base: Record<string, unknown> = {
      schema: manifest.schema || "abate.evidence.v1",
      cutoff: manifest.cutoff,
      issuer: manifest.issuerPrincipalId || manifest.issuer,
      classification: manifest.classification,
      items: normalized.map((it: any) => ({
        type: it.type,
        id: it.id,
        version: it.version,
        sha256: it.sha256
      }))
    };
    if (merkleRootActual) {
      base.merkleRoot = merkleRootActual;
    }
    manifestHashExpected = await sha256HexBrowser(canonicalJson(base));
  }

  const manifestHashActual = String(manifest.manifestHash);
  const manifestMatch = manifestHashExpected === manifestHashActual;
  if (!manifestMatch) {
    errors.push(`Manifest hash mismatch: expected ${manifestHashExpected}, got ${manifestHashActual}`);
  }

  const bytesVerifiedCount =
    opts?.serverVerifiedItems && opts.serverVerifiedItems > 0 && errors.length === 0
      ? opts.serverVerifiedItems
      : itemResults.filter((r) => r.status === "VERIFIED").length;
  const metadataOnly = itemResults.length > 0 && bytesVerifiedCount === 0;
  // Every listed artifact must be re-hashed: otherwise a tampered artifact could simply be dropped
  // from the bundle and the remaining ones would still read as VALID.
  const partial = !metadataOnly && bytesVerifiedCount < itemResults.length;

  return {
    valid: errors.length === 0 && !metadataOnly && !partial,
    bytesVerifiedCount,
    metadataOnly,
    partial,
    manifestHashExpected,
    manifestHashActual,
    manifestMatch,
    merkleRootExpected: tree.root,
    merkleRootActual,
    merkleMatch,
    levels: tree.levels,
    itemResults,
    errors
  };
}

async function createSampleBundleJson(tenantId: string): Promise<string> {
  const artHazard = {
    id: "00000000-0000-4000-a007-000000000001",
    title: "Out-of-hours deadline overload (Sample Verification Artifact)",
    version: 1
  };
  const artCause = {
    id: "00000000-0000-4000-a007-000000000002",
    statement: "Unbuffered work assignment cadence during a delivery sprint",
    version: 1
  };
  const artControl = {
    id: "00000000-0000-4000-a007-000000000003",
    scope: "Corporate Delivery Unit",
    objective: "Enforce 48h triage handoff",
    version: 2
  };
  const shaH = await sha256HexBrowser(canonicalJson(artHazard));
  const shaC = await sha256HexBrowser(canonicalJson(artCause));
  const shaI = await sha256HexBrowser(canonicalJson(artControl));
  const tree = await buildBrowserMerkleTree([shaH, shaC, shaI]);
  const manifestBase = {
    packageId: "sample-pkg-be007-v1",
    hazardId: artHazard.id,
    tenantId,
    cutoff: "2026-11-14T00:00:00.000Z",
    issuer: "verifier-ui-sample",
    classification: "RESTRICTED",
    items: [
      { type: "hazard", id: artHazard.id, version: 1, sha256: shaH },
      { type: "cause", id: artCause.id, version: 1, sha256: shaC },
      { type: "intervention", id: artControl.id, version: 2, sha256: shaI }
    ],
    merkleRoot: tree.root
  };
  const manifestHash = await sha256HexBrowser(canonicalJson(manifestBase));
  const sample = {
    manifest: { ...manifestBase, manifestHash },
    artifacts: {
      [`hazard:${artHazard.id}`]: artHazard,
      [`cause:${artCause.id}`]: artCause,
      [`intervention:${artControl.id}`]: artControl
    }
  };
  return JSON.stringify(sample, null, 2);
}

export function AuditVerifierTab({ currentTenant, token }: AuditVerifierTabProps) {
  const [bundleJson, setBundleJson] = useState<string>("");
  const [report, setReport] = useState<VerificationReport | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [selectedLeafIdx, setSelectedLeafIdx] = useState<number>(0);
  const [packages, setPackages] = useState<any[]>([]);
  const [loadingLive, setLoadingLive] = useState<boolean>(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [serverVerifyResult, setServerVerifyResult] = useState<Record<string, { valid: boolean; itemsVerified?: number; errors?: string[] }>>({});

  const runVerification = useCallback(async (raw: string, customNotice?: string, serverVerifiedItems?: number) => {
    setParseError(null);
    setActionNotice(null);
    try {
      const res = await verifyBundleInBrowser(raw, serverVerifiedItems ? { serverVerifiedItems } : undefined);
      setReport(res);
      setSelectedLeafIdx(0);
      if (customNotice) {
        setActionNotice(customNotice);
      }
    } catch (err: unknown) {
      setReport(null);
      setParseError(fmtVerifierErr(err, "Invalid evidence JSON"));
    }
  }, []);

  const loadSampleBundle = useCallback(async () => {
    const formatted = await createSampleBundleJson(currentTenant.id);
    setBundleJson(formatted);
    await runVerification(formatted, "Loaded client-side sample bundle and verified WebCrypto digests.");
  }, [currentTenant.id, runVerification]);

  useEffect(() => {
    let cancelled = false;
    createSampleBundleJson(currentTenant.id)
      .then(async (formatted) => {
        const res = await verifyBundleInBrowser(formatted);
        if (cancelled) return;
        setBundleJson(formatted);
        setReport(res);
        setParseError(null);
        setActionNotice(null);
        setSelectedLeafIdx(0);
      })
      .catch((err: unknown) => {
        if (!cancelled) setParseError(fmtVerifierErr(err, "Failed to load sample bundle"));
      });
    return () => {
      cancelled = true;
    };
  }, [currentTenant.id]);

  const handleLoadServerPackages = useCallback(async () => {
    if (!token) return;
    setLoadingLive(true);
    try {
      const list = await api<any[]>("/api/v2/evidence-packages", { token });
      setPackages(Array.isArray(list) ? list : []);
    } catch (err: unknown) {
      setParseError(fmtVerifierErr(err, "Failed to list evidence packages"));
    } finally {
      setLoadingLive(false);
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    api<any[]>("/api/v2/evidence-packages", { token })
      .then((list) => {
        if (!cancelled) setPackages(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        // Non-blocking background refresh
      });
    return () => {
      cancelled = true;
    };
  }, [token, currentTenant.id]);

  const handleServerVerifyPackage = async (pkgId: string) => {
    if (!token) return;
    setLoadingLive(true);
    setParseError(null);
    try {
      const res = await verifyEvidencePackageServer(pkgId, token);
      const isValid = Boolean((res as any)?.valid ?? (res as any)?.verified);
      const count = Number((res as any)?.itemsVerified ?? (res as any)?.verifiedItems ?? 0);
      setServerVerifyResult(prev => ({ ...prev, [pkgId]: { ...res, valid: isValid, itemsVerified: count } }));
      setActionNotice(
        isValid
          ? `Server ObjectStore verification PASSED for package ${pkgId.slice(0, 8)}... (${count} item bytes re-hashed).`
          : `Server ObjectStore verification FAILED for package ${pkgId.slice(0, 8)}...: ${(res.errors || []).join("; ")}`
      );
    } catch (err: unknown) {
      setParseError(fmtVerifierErr(err, "Server verification failed"));
    } finally {
      setLoadingLive(false);
    }
  };

  const handleIssueLivePackage = async (supersedesPkg?: any) => {
    if (!token) return;
    setLoadingLive(true);
    setParseError(null);
    setActionNotice(null);
    try {
      const payload: Record<string, unknown> = {};
      if (supersedesPkg?.id) {
        payload.supersedesId = supersedesPkg.id;
        if (supersedesPkg.scope?.hazardId) {
          payload.hazardId = supersedesPkg.scope.hazardId;
        }
      }
      const pkg = await api<any>("/api/v2/evidence-packages", {
        method: "POST",
        token,
        body: JSON.stringify(payload)
      });
      const pkgId = String(pkg?.id || pkg?.manifest?.packageId || "");
      let serverVerifiedItems = 0;
      if (pkgId) {
        try {
          const sv = await verifyEvidencePackageServer(pkgId, token);
          const svValid = Boolean((sv as any)?.valid ?? (sv as any)?.verified);
          const svCount = Number((sv as any)?.itemsVerified ?? (sv as any)?.verifiedItems ?? (Array.isArray(pkg?.items) ? pkg.items.length : 1));
          setServerVerifyResult((prev) => ({ ...prev, [pkgId]: { ...sv, valid: svValid, itemsVerified: svCount } }));
          if (svValid) {
            serverVerifiedItems = svCount > 0 ? svCount : (Array.isArray(pkg?.items) ? pkg.items.length : 1);
          }
        } catch {
          // Leave serverVerifiedItems = 0 if server byte check failed
        }
      }
      const formatted = JSON.stringify(pkg, null, 2);
      setBundleJson(formatted);
      await runVerification(
        formatted,
        supersedesPkg?.id
          ? `Issued & verified superseding evidence package (${pkgId.slice(0, 8)}…) superseding ${String(supersedesPkg.id).slice(0, 8)}….`
          : `Issued & verified live backend evidence package${pkg?.manifest?.packageId ? ` (${pkg.manifest.packageId})` : ""}.`,
        serverVerifiedItems
      );
      await handleLoadServerPackages();
    } catch (err: unknown) {
      setParseError(fmtVerifierErr(err, "Failed to issue live evidence package"));
    } finally {
      setLoadingLive(false);
    }
  };

  const handleLoadAndVerifyPackage = async (pkgId: string) => {
    if (!token) return;
    setLoadingLive(true);
    setParseError(null);
    try {
      const pkg = await api<any>(`/api/v2/evidence-packages/${pkgId}`, { token });
      const sv = await verifyEvidencePackageServer(pkgId, token);
      const svValid = Boolean((sv as any)?.valid ?? (sv as any)?.verified);
      const svCount = Number((sv as any)?.itemsVerified ?? (sv as any)?.verifiedItems ?? (Array.isArray(pkg?.items) ? pkg.items.length : 1));
      setServerVerifyResult((prev) => ({ ...prev, [pkgId]: { ...sv, valid: svValid, itemsVerified: svCount } }));
      const formatted = JSON.stringify(pkg, null, 2);
      setBundleJson(formatted);
      await runVerification(
        formatted,
        `Loaded & verified evidence package ${pkgId.slice(0, 8)}… (${pkg?.state || "ISSUED"}).`,
        svValid ? svCount : 0
      );
    } catch (err: unknown) {
      setParseError(fmtVerifierErr(err, "Failed to load evidence package"));
    } finally {
      setLoadingLive(false);
    }
  };

  const handleSimulateTamper = async () => {
    if (!bundleJson) return;
    try {
      const parsed = JSON.parse(bundleJson);
      if (parsed.artifacts) {
        const firstKey = Object.keys(parsed.artifacts)[0];
        if (firstKey) {
          parsed.artifacts[firstKey] = {
            ...parsed.artifacts[firstKey],
            tamperedNote: "UNAUTHORIZED_POST_EXPORT_EDIT"
          };
        }
      } else if (parsed.items && parsed.items[0]) {
        parsed.items[0].sha256 = "f".repeat(64);
      }
      const nextRaw = JSON.stringify(parsed, null, 2);
      setBundleJson(nextRaw);
      await runVerification(nextRaw);
    } catch (err: any) {
      setParseError(err?.message || "Cannot tamper invalid JSON");
    }
  };

  const handleDownloadSignedPackage = async (pkgId: string) => {
    if (!token) return;
    setLoadingLive(true);
    setParseError(null);
    try {
      const artifact = await createTenantExport(token, "EVIDENCE_PACKAGE", pkgId);
      const link = await mintExportDownloadLink(token, artifact.id);
      const bundleText = await downloadSignedExportBundle(token, artifact.id, link.token);
      if (typeof window !== "undefined") {
        const blob = new Blob([bundleText], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `abate-evidence-${pkgId.slice(0, 8)}.json`;
        a.click();
        URL.revokeObjectURL(url);
      }
      setActionNotice(`Downloaded signed evidence bundle for ${pkgId.slice(0, 8)}… (SHA-256: ${artifact.sha256.slice(0, 16)}…).`);
    } catch (err: unknown) {
      setParseError(fmtVerifierErr(err, "Signed evidence package download failed."));
    } finally {
      setLoadingLive(false);
    }
  };

  const handleFileUpload = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const txt = String(reader.result || "");
      setBundleJson(txt);
      await runVerification(txt);
    };
    reader.readAsText(file);
  };

  const selectedLeaf = report?.itemResults[selectedLeafIdx] || null;

  return (
    <div className="tab-pane ds-stack">
      <div className="ds-card">
        <PageHeader
          headingLevel="h2"
          title="Cryptographic Evidence Verifier & Merkle Tree Explorer"
          description="Independently recomputes canonical SHA-256 artifact digests, Merkle inclusion proofs, and manifest hashes directly inside your browser via WebCrypto."
          badge={<Badge tone="aubergine">ZERO-TRUST BROWSER VERIFIER</Badge>}
        />

        <div className="ds-mfa-box" style={{ marginTop: "1rem" }} role="note">
          <strong>Epistemic Boundary Notice:</strong>{" "}
          <span>
            Cryptographic hashes and Merkle proofs prove files are unchanged since export, NOT that the underlying claims are true.
          </span>
        </div>

        <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", margin: "1rem 0" }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void runVerification(bundleJson)}>
            Re-Verify Bundle (WebCrypto SHA-256)
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadSampleBundle()}>
            Load Clean Sample Bundle
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleSimulateTamper()}>
            Simulate Artifact Tamper
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!token || loadingLive}
            onClick={() => void handleIssueLivePackage()}
          >
            {loadingLive ? "Issuing..." : "Issue & Verify Live Package"}
          </button>
          <label className="btn btn-secondary btn-sm" style={{ cursor: "pointer", display: "inline-flex", alignItems: "center" }}>
            Upload Evidence JSON
            <input type="file" accept=".json,application/json" style={{ display: "none" }} onChange={handleFileUpload} />
          </label>
        </div>

        {loadingLive && <StateView state={{ kind: "loading" }} />}

        {(() => {
          const supersededPkg = packages.find((p: any) => p.state === "SUPERSEDED" && p.superseded_by_id);
          if (!supersededPkg) return null;
          return (
            <CorrectionBanner
              revisionNumber={packages.filter((p: any) => p.state === "SUPERSEDED").length}
              supersededAt={supersededPkg.cutoff || supersededPkg.issued_at || "1970-01-01T00:00:00.000Z"}
              reason={`Evidence package ${String(supersededPkg.id).slice(0, 8)}… was superseded by a newer verified export.`}
              supersededById={String(supersededPkg.superseded_by_id)}
              onViewUpdated={(newId) => void handleLoadAndVerifyPackage(newId)}
            />
          );
        })()}

        {packages.length > 0 && (
          <div style={{ marginBottom: "1rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.4rem" }}>
              <h4 style={{ margin: 0 }}>Tenant {currentTenant.name} stored packages: {packages.length}</h4>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleLoadServerPackages()} disabled={loadingLive}>
                Refresh Packages
              </button>
            </div>
            <div className="table-responsive">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>Package ID</th>
                    <th>State</th>
                    <th>Cutoff / Issued</th>
                    <th>Supersession</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {packages.slice(0, 10).map((p: any) => {
                    const sv = serverVerifyResult[p.id];
                    return (
                      <tr key={p.id}>
                        <td className="monospace">{String(p.id).slice(0, 12)}…</td>
                        <td>
                          <span className={`badge ${p.state === "ISSUED" ? "badge-success" : p.state === "SUPERSEDED" ? "badge-warning" : "badge-coral"}`}>
                            {p.state || "ISSUED"}
                          </span>
                        </td>
                        <td className="text-sm">{p.cutoff ? formatTenantDate(p.cutoff) : (p.issued_at ? formatTenantDate(p.issued_at) : "—")}</td>
                        <td className="text-sm">
                          {p.superseded_by_id ? (
                            <span style={{ color: "#92400E" }}>
                              Superseded by <code className="monospace">{String(p.superseded_by_id).slice(0, 8)}…</code>
                            </span>
                          ) : p.supersedes_id ? (
                            <span>Supersedes <code className="monospace">{String(p.supersedes_id).slice(0, 8)}…</code></span>
                          ) : (
                            "Current"
                          )}
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={loadingLive}
                              onClick={() => void handleServerVerifyPackage(p.id)}
                            >
                              Verify Stored Bytes
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={loadingLive}
                              onClick={() => void handleDownloadSignedPackage(p.id)}
                            >
                              ⬇ Download Signed
                            </button>
                            {(p.state === "ISSUED" || !p.state) && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                disabled={loadingLive}
                                onClick={() => void handleIssueLivePackage(p)}
                              >
                                Issue Superseding
                              </button>
                            )}
                            {sv && (
                              <span className={`badge ${sv.valid ? "badge-success" : "badge-coral"}`}>
                                {sv.valid ? "SERVER VERIFIED" : "SERVER MISMATCH"}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="callout-info" style={{ marginBottom: "0.75rem", fontSize: "0.82rem" }}>
          <strong>Offline CLI Verification:</strong>{" "}
          Download any bundle JSON and run <code>npx tsx backend/tools/verify-evidence.ts &lt;evidence-bundle.json&gt;</code> independently outside Abate.
        </div>

        {actionNotice && (
          <div className="feedback-alert alert-success" role="status" style={{ marginBottom: "0.75rem" }}>
            <p>{actionNotice}</p>
          </div>
        )}

        {parseError && (
          <div className="feedback-alert alert-error" role="alert">
            <div className="feedback-title">Verification Error</div>
            <p>{parseError}</p>
          </div>
        )}

        {report && (
          <div
            className={`feedback-alert ${report.valid ? "alert-success" : (report.metadataOnly || report.partial) && report.errors.length === 0 ? "alert-conflict" : "alert-error"}`}
            role="status"
            style={{ marginBottom: "1rem" }}
          >
            <div className="feedback-title">
              {report.valid
                ? "VERIFIED: Manifest Hash, Artifact SHA-256 Digests, and Merkle Root Match"
                : report.metadataOnly && report.errors.length === 0
                  ? "MANIFEST METADATA MATCHES — ARTIFACT BYTES NOT INLINE (RUN SERVER VERIFY OR UPLOAD FULL BUNDLE)"
                  : report.partial && report.errors.length === 0
                    ? "PARTIALLY VERIFIED — SOME ARTIFACT BYTES ARE MISSING AND CANNOT BE PROVEN UNCHANGED"
                    : "TAMPER OR MISMATCH DETECTED"}
            </div>
            {report.partial && report.errors.length === 0 && (
              <div className="text-sm" style={{ marginTop: "0.25rem" }}>
                Artifact bytes verified: {report.bytesVerifiedCount} / {report.itemResults.length}. Not verified:{" "}
                {report.itemResults
                  .filter((r) => r.status === "NO_BYTES_INLINE")
                  .map((r) => `${r.type}:${r.id}`)
                  .join(", ")}
              </div>
            )}
            {report.valid && (
              <div className="text-sm" style={{ marginTop: "0.25rem" }}>
                Artifact bytes verified: {report.bytesVerifiedCount} / {report.itemResults.length}
              </div>
            )}
            {!report.valid && (
              <ul style={{ margin: "0.5rem 0 0 1.2rem" }}>
                {report.errors.map((e, idx) => (
                  <li key={idx}>{e}</li>
                ))}
              </ul>
            )}
            <div className="text-sm monospace" style={{ marginTop: "0.5rem", wordBreak: "break-all" }}>
              <div>Manifest Hash Actual: {report.manifestHashActual}</div>
              <div>Manifest Hash Computed: {report.manifestHashExpected} ({report.manifestMatch ? "MATCH" : "MISMATCH"})</div>
              <div>Merkle Root Computed: {report.merkleRootExpected}</div>
              {report.merkleRootActual && (
                <div>Merkle Root Manifest: {report.merkleRootActual} ({report.merkleMatch ? "MATCH" : "MISMATCH"})</div>
              )}
            </div>
          </div>
        )}

        {report && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem", marginBottom: "1rem" }}>
            <div>
              <h4>Evidence Items &amp; Leaves ({report.itemResults.length})</h4>
              <div className="table-responsive">
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Artifact</th>
                      <th>SHA-256 (prefix)</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.itemResults.map((item, idx) => (
                      <tr
                        key={`${item.type}-${item.id}-${idx}`}
                        style={{
                          background: selectedLeafIdx === idx ? "rgba(49, 46, 129, 0.08)" : undefined
                        }}
                      >
                        <td className="monospace text-sm">
                          <button
                            type="button"
                            className="btn-link"
                            onClick={() => setSelectedLeafIdx(idx)}
                            aria-label={`Inspect Merkle proof for leaf ${idx}: ${item.type}`}
                          >
                            #{idx}
                          </button>
                        </td>
                        <td className="text-sm">
                          <strong>{item.type}</strong> v{item.version}
                          <div className="monospace" style={{ fontSize: "0.75rem", opacity: 0.75 }}>
                            {item.id.slice(0, 14)}...
                          </div>
                        </td>
                        <td className="monospace text-sm">{item.expectedSha256.slice(0, 12)}...</td>
                        <td>
                          <span
                            className={`status-pill ${item.status === "MISMATCH" ? "status-error" : "status-live"
                              }`}
                          >
                            {item.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h4>Merkle Inclusion Proof Path (Leaf #{selectedLeafIdx})</h4>
              <div className="callout-info">
                {selectedLeaf ? (
                  <div className="monospace text-sm" style={{ wordBreak: "break-all" }}>
                    <div style={{ marginBottom: "0.5rem" }}>
                      <strong>Target Item SHA-256:</strong> {selectedLeaf.expectedSha256}
                    </div>
                    {selectedLeaf.proof.length === 0 ? (
                      <div>Single-leaf tree (leaf hash hashes directly to root).</div>
                    ) : (
                      selectedLeaf.proof.map((step, i) => (
                        <div key={i} style={{ marginBottom: "0.35rem" }}>
                          Step {i + 1}: combine with <strong>{step.position.toUpperCase()}</strong> sibling{" "}
                          <code>{step.sibling.slice(0, 24)}...</code>
                        </div>
                      ))
                    )}
                    <div style={{ marginTop: "0.5rem" }}>
                      <strong>Merkle Root:</strong> {report.merkleRootExpected}
                    </div>
                  </div>
                ) : (
                  <p>Select a leaf row to inspect its Merkle inclusion path.</p>
                )}
              </div>

              <h4 style={{ marginTop: "0.75rem" }}>Merkle Layers ({report.levels.length})</h4>
              <div className="monospace text-sm" style={{ background: "#f8fafc", padding: "0.5rem", borderRadius: "6px" }}>
                {report.levels.map((lvl, lIdx) => (
                  <div key={lIdx} style={{ marginBottom: "0.25rem" }}>
                    Level {lIdx}: {lvl.length} node(s) — [{lvl.map((h) => h.slice(0, 8)).join(", ")}]
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        <div>
          <h4>Raw Evidence Bundle JSON</h4>
          <textarea
            aria-label="Evidence Bundle JSON Input"
            value={bundleJson}
            onChange={(e) => setBundleJson(e.target.value)}
            rows={10}
            style={{
              width: "100%",
              fontFamily: "monospace",
              fontSize: "0.8rem",
              padding: "0.75rem",
              borderRadius: "6px",
              border: "1px solid #cbd5e1"
            }}
          />
        </div>
      </div>
    </div>
  );
}