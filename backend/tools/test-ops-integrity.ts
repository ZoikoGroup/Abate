// backend/tools/test-ops-integrity.ts
// Operations and recovery: alerts fire for real reports, a release is only ready on evidence that exists and has
// not been edited, and a restored database ends up without the data that was deleted. Needs live PostgreSQL,
// because it restores deleted rows and forces overlapping requests with a lock.

import assert from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Client, Pool } from "pg";

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`  \x1b[32m✔\x1b[0m ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  \x1b[31m✖\x1b[0m ${name}: ${err?.message || err}`);
    failed++;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BACKEND = path.resolve(__dirname, "..");
const REPO = path.resolve(BACKEND, "..");

/** Serves the given files as they are told to look: a string replaces a file, null removes it. */
async function withFiles<T>(files: Record<string, string | null>, during: () => Promise<T>): Promise<T> {
  const real = { exists: fs.existsSync, read: fs.readFileSync, stat: fs.statSync, readAsync: fs.promises.readFile };
  const hit = (p: any) => {
    const norm = String(p).replace(/\\/g, "/");
    return Object.keys(files).find((suffix) => norm.endsWith(suffix));
  };
  const gone = () => Object.assign(new Error("ENOENT"), { code: "ENOENT" });
  (fs as any).existsSync = (p: any) => (hit(p) ? files[hit(p)!] !== null : real.exists(p));
  (fs as any).readFileSync = (p: any, o: any) => {
    const k = hit(p);
    if (!k) return real.read(p, o);
    if (files[k] === null) throw gone();
    return files[k];
  };
  (fs as any).statSync = (p: any, o: any) => {
    const k = hit(p);
    if (!k) return real.stat(p, o);
    if (files[k] === null) throw gone();
    return { mtimeMs: Math.random() };
  };
  (fs.promises as any).readFile = async (p: any, o: any) => (hit(p) ? (fs as any).readFileSync(p, o) : real.readAsync(p, o));
  try {
    return await during();
  } finally {
    Object.assign(fs, { existsSync: real.exists, readFileSync: real.read, statSync: real.stat });
    (fs.promises as any).readFile = real.readAsync;
  }
}

async function main() {
  console.log("\x1b[36m=== Abate Operations and Recovery Integrity Suite (live PostgreSQL) ===\x1b[0m\n");

  const { app } = await import("../src/index.js");
  const { loadConfig } = await import("../src/platform/config.js");
  const { checkPgHealth, withTenant, withWorker } = await import("../src/platform/db/with-tenant.js");
  const { seedTwoTenants } = await import("../src/fixtures/seed.js");
  const { GOLDEN_01 } = await import("../src/fixtures/golden01.js");
  const { createDevToken } = await import("../src/domains/tenant/auth.js");
  const { buildSloReport } = await import("../src/platform/slo.js");
  const { evaluateOperationalAlerts } = await import("../src/platform/monitoring.js");
  const { recordFailure } = await import("../src/worker/outbox-publisher.js");
  const { runDueScheduledJobs } = await import("../src/worker/scheduler.js");
  const { runScheduledRetentionPass } = await import("../src/worker/retention-executor.js");
  const { getObjectStore, memoryObjectStore } = await import("../src/platform/object-store.js");
  const { reconcileLiveRestoredPostgres } = await import("./reconcile-after-restore.js");

  if (!(await checkPgHealth())) {
    console.error("This suite needs a live PostgreSQL. Start it and run again.");
    process.exit(1);
  }
  const cfg = loadConfig();
  await seedTwoTenants({ clock: new Date(cfg.fixedClock), persistToPostgres: true });

  const server = app.listen(0);
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tenantA = GOLDEN_01.tenantA.id;
  const subject = "auth0|user-tenant-a-risk-owner";
  const token = createDevToken({ tenantId: tenantA, subject, role: "RISK_OWNER" });
  const admin = createDevToken({ tenantId: tenantA, subject, role: "EMPLOYER_ADMIN" });
  const run = crypto.randomUUID().slice(0, 8);

  async function call(method: string, url: string, body?: unknown, as = token) {
    const res = await fetch(`${origin}${url}`, {
      method,
      headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID(), Authorization: `Bearer ${as}` },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* metrics are plain text */ }
    return { status: res.status, body: json, text };
  }
  async function done(method: string, url: string, body?: unknown, as = token) {
    const res = await call(method, url, body, as);
    assert.ok(res.status < 300, `${method} ${url} -> ${res.status} ${res.text}`);
    return res.body;
  }
  const support = (await done("POST", "/api/v2/auth/support-token", { operator: "suite.operator" })).token as string;

  async function asMigrator<T>(fn: (c: Client) => Promise<T>): Promise<T> {
    const c = new Client({ connectionString: cfg.databaseUrlMigrator });
    await c.connect();
    try {
      return await fn(c);
    } finally {
      await c.end();
    }
  }

  // ---- Alerts ----

  const quietWorker = { state: "RUNNING", queueDepth: 0, queueLagMs: 0, totalProcessed: 0, totalFailures: 0, totalDeadLetters: 0 };
  const liveDeps = { databaseOk: true, databaseRequired: true, objectStoreOk: true, objectStoreMode: "s3" };
  const firing = (report: { alerts: Array<{ id: string; state: string }> }) => report.alerts.filter((a) => a.state === "FIRING").map((a) => a.id);

  await check("A breached availability or latency target raises its alert", async () => {
    const records = Array.from({ length: 100 }, (_, i) => ({
      requestId: String(i), at: new Date().toISOString(), method: "GET", route: "/api/v2/hazards", routeClass: "READ" as const,
      status: i < 20 ? 500 : 200, durationMs: 5000, errorCode: null, errorFingerprint: null
    }));
    const ids = firing(evaluateOperationalAlerts({ cfg, sloReport: buildSloReport(records), workerMetrics: quietWorker, deps: liveDeps }));
    assert.ok(ids.includes("AbateAvailabilitySloBreach"), `availability: firing = ${ids}`);
    assert.ok(ids.includes("AbateRouteLatencySloBreach"), `latency: firing = ${ids}`);
  });

  await check("A stopped worker raises an alert, even with an empty queue", async () => {
    const ids = firing(evaluateOperationalAlerts({
      cfg, sloReport: buildSloReport([]), workerMetrics: { ...quietWorker, state: "STOPPED" }, deps: liveDeps
    }));
    assert.ok(ids.includes("AbateWorkerStopped"), `firing = ${ids}`);
  });

  await check("A failing scheduled job raises an alert and shows in the metrics", async () => {
    const due = () => asMigrator((c) => c.query("UPDATE scheduled_job SET next_run_at = now(), lease_expires_at = NULL WHERE job_key = 'rate_limit_prune'"));
    const tick = (handler: () => Promise<Record<string, number>>) =>
      runDueScheduledJobs({ workerId: "suite", jobKeys: ["rate_limit_prune"], handlers: { rate_limit_prune: handler } });
    await due();
    const [result] = (await tick(async () => { throw new Error("boom"); })).executed;
    assert.strictEqual(result?.status, "FAILED");
    try {
      const alerts = await done("GET", "/api/v2/ops/alerts", undefined, support);
      assert.ok(firing(alerts).includes("AbateScheduledJobFailed"), `firing = ${firing(alerts)}`);
      const metrics = (await call("GET", "/metrics", undefined, support)).text;
      assert.match(metrics, /^abate_scheduled_jobs_failed 1$/m);
    } finally {
      await due();
      await tick(async () => ({}));
    }
  });

  // ---- Dead letters ----

  async function deadLetter(): Promise<string> {
    await done("POST", "/api/v2/support/diagnostic-receipts");
    const event = (await withWorker((tx) => tx.q(
      "UPDATE outbox_event SET state = 'PROCESSING' WHERE id = (SELECT id FROM outbox_event WHERE state = 'PENDING' LIMIT 1) RETURNING *"
    ))).rows[0];
    await recordFailure(event, new Error("suite"), 1);
    return (await withWorker((tx) => tx.q("SELECT id FROM dead_letter_event WHERE outbox_id = $1 AND replayed_at IS NULL", [event.id]))).rows[0].id;
  }
  const replay = (id: string) => call("POST", `/api/v2/ops/dead-letters/${id}/replay`, { reason: "Suite replay" }, support);

  await check("Two replays of one dead letter at once give one replay", async () => {
    const id = await deadLetter();
    let both!: Promise<Array<{ status: number }>>;
    await asMigrator(async (c) => {
      await c.query("BEGIN");
      await c.query("LOCK TABLE outbox_event IN EXCLUSIVE MODE");
      both = Promise.all([replay(id), replay(id)]);
      await sleep(1500);
      await c.query("COMMIT");
    });
    assert.deepStrictEqual((await both).map((r) => r.status).sort(), [200, 409]);
  });

  await check("An event that dead-letters again can be replayed by its outbox id", async () => {
    const id = await deadLetter();
    const outboxId = (await withWorker((tx) => tx.q("SELECT outbox_id FROM dead_letter_event WHERE id = $1", [id]))).rows[0].outbox_id;
    assert.strictEqual((await replay(outboxId)).status, 200);
    const again = (await withWorker((tx) => tx.q("UPDATE outbox_event SET state = 'PROCESSING' WHERE id = $1 RETURNING *", [outboxId]))).rows[0];
    await recordFailure(again, new Error("suite"), 1);
    assert.strictEqual((await replay(outboxId)).status, 200);
  });

  await check("A replay is written to the platform audit log", async () => {
    const id = await deadLetter();
    assert.strictEqual((await replay(id)).status, 200);
    const rows = (await asMigrator(async (c) => {
      const admin = new Client({ connectionString: process.env.DATABASE_URL_PLATFORM_ADMIN });
      await admin.connect();
      try {
        return await admin.query("SELECT action FROM platform_audit_event WHERE target_id = $1", [id]);
      } finally {
        await admin.end();
      }
    })).rows;
    assert.deepStrictEqual(rows.map((r: any) => r.action), ["ops.dead_letter.replay"]);
  });

  // ---- Release evidence ----

  const dossierFile = "release-dossier.json";
  const realDossier = () => JSON.parse(fs.readFileSync(path.join(REPO, "evidence", dossierFile), "utf8"));
  const readiness = () => done("GET", "/api/v2/ops/release-readiness", undefined, support);
  const gate = (body: any, name: string) => body.gates.find((g: any) => g.name === name).status;

  /** A fully ratified release, which each check then spoils in one way. */
  async function ratifiedFiles(): Promise<Record<string, string | null>> {
    const { computeDossierHash } = await import("./dossier-signoff.js");
    const { status: _s, signOff: _o, decision: _d, ...evidence } = realDossier();
    const dossierHash = computeDossierHash(evidence);
    const signoff = {
      status: "RATIFIED", decision: "GO", commitSha: evidence.commitSha, dossierHash,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString()
    };
    const measured = { evidenceClassification: "FIXED_ENV_MEASURED", pilotScaleVerified: true, allPassed: true, passed: true };
    return {
      [`evidence/${dossierFile}`]: JSON.stringify({ ...evidence, status: "RATIFIED", signOff: signoff }),
      "dossier-signoff.json": JSON.stringify(signoff),
      "slo-benchmark-report.json": JSON.stringify(measured),
      "pg-restore-measurement.json": JSON.stringify(measured),
      "explain-plans-report.json": JSON.stringify(measured),
      "kill-switch-drill-report.json": JSON.stringify(measured),
      "incident-exercise-report.json": JSON.stringify(measured),
      "external-challenge-report.json": JSON.stringify({
        schema: "abate.external-challenge-report.v1", status: "COMPLETED", reviewer: { independentOfBuildTeam: true }, summary: { p0Open: 0, p1Open: 0 }
      }),
      "slo-manifest.v1.yaml": "status: MEASURED",
      "open-signoffs.md": "All signed."
    };
  }

  await check("A missing sign-off register does not count as nothing left to sign", async () => {
    const files = await ratifiedFiles();
    assert.strictEqual((await withFiles(files, readiness)).decision, "RATIFIED", "the fully signed release is ratified");
    const body = await withFiles({ ...files, "open-signoffs.md": null }, readiness);
    assert.notStrictEqual(body.decision, "RATIFIED");
    assert.notStrictEqual(gate(body, "Authorization Gate"), "PASSED");
  });

  await check("A release dossier edited after it was built is not trusted", async () => {
    const files = await ratifiedFiles();
    const edited = JSON.parse(files[`evidence/${dossierFile}`]!);
    edited.totalChecksPassed += 1000;
    const body = await withFiles({ ...files, [`evidence/${dossierFile}`]: JSON.stringify(edited) }, readiness);
    assert.notStrictEqual(body.decision, "RATIFIED");
    assert.notStrictEqual(gate(body, "Correctness Gate"), "PASSED");
  });

  await check("A release dossier edited after it was built cannot be signed", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "abate-sign-"));
    try {
      for (const file of ["tools/sign-dossier.ts", "tools/dossier-signoff.ts", "src/platform/canonical.ts", "src/platform/dossier.ts"]) {
        fs.mkdirSync(path.dirname(path.join(tmp, "backend", file)), { recursive: true });
        fs.copyFileSync(path.join(BACKEND, file), path.join(tmp, "backend", file));
      }
      fs.mkdirSync(path.join(tmp, "evidence"));
      const dossier = realDossier();
      dossier.totalChecksPassed += 1000;
      fs.writeFileSync(path.join(tmp, "evidence", dossierFile), JSON.stringify(dossier));
      const res = spawnSync(process.execPath, [
        require.resolve("tsx/cli"), path.join(tmp, "backend/tools/sign-dossier.ts"),
        "--signer=Suite Signer", "--decision=NO_GO", "--scope=suite"
      ], { cwd: tmp, encoding: "utf8" });
      assert.notStrictEqual(res.status, 0, res.stdout);
      assert.ok(!fs.existsSync(path.join(tmp, "evidence/dossier-signoff.json")), "no sign-off was written");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await check("A missing release dossier is not reported as ready with no defects", async () => {
    const res = await withFiles({ [dossierFile]: null }, () => call("GET", "/api/v2/release/dossier"));
    assert.ok(res.status === 404 || (res.body.status !== "READY FOR REVIEW" && res.body.defects?.P0 !== 0), `${res.status} ${res.text}`);
  });

  // ---- Retention and recovery ----

  await check("The retention sweep reaches the other tenants when one fails", async () => {
    await done("POST", "/api/v2/retention/classes", { dataCategory: "WORK_FACT", retentionDays: 730, basis: "Suite retention basis" });
    const summary = await runScheduledRetentionPass({ tenantIds: ["not-a-tenant", tenantA] });
    assert.strictEqual(summary.runsExecuted, 1);
  });

  const contracts = await done("GET", "/api/v2/source-contracts");
  const contractId = contracts.find((c: any) => c.source === "ZoikoTime" && c.status === "ACTIVE").id;
  const connectionId = (await done("POST", "/api/v2/connections", { source: "ZoikoTime", contractId })).id;
  async function load(label: string) {
    const res = await call("POST", "/api/v2/connectors/zoikotime/batches", {
      connectionId,
      batchId: crypto.randomUUID(),
      items: [{ recordId: `${run}-${label}`, revision: 1, subjectRef: `${run}-${label}`, kind: "WORK", workTz: "UTC", startUtc: "2026-01-09T09:00:00Z", endUtc: "2026-01-09T17:00:00Z" }]
    }, admin);
    assert.strictEqual(res.body.accepted, 1, `load failed: ${res.status} ${res.text}`);
  }
  const erase = (label: string) => done("POST", "/api/v2/lifecycle/rights-requests", { subjectRef: `${run}-${label}` });

  /** The person's rows as a backup holds them, and putting them back the way a restore would. */
  const tables = ["work_fact_revision", "identity_map"] as const;
  const column = { work_fact_revision: "source_record_id", identity_map: "source_subject_ref" } as const;
  async function inTenant<T>(c: Client, fn: () => Promise<T>): Promise<T> {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
    const out = await fn();
    await c.query("COMMIT");
    return out;
  }
  const rowsOf = (label: string) => asMigrator((c) => inTenant(c, async () => {
    const out: Record<string, any[]> = {};
    for (const t of tables) out[t] = (await c.query(`SELECT * FROM ${t} WHERE ${column[t]} = $1`, [`${run}-${label}`])).rows;
    return out;
  }));
  const restore = (rows: Record<string, any[]>) => asMigrator((c) => inTenant(c, async () => {
    for (const t of tables) {
      await c.query(`INSERT INTO ${t} SELECT * FROM json_populate_recordset(NULL::${t}, $1) ON CONFLICT DO NOTHING`, [JSON.stringify(rows[t])]);
    }
  }));
  const reconcile = async (store = getObjectStore(cfg)) => {
    const pool = new Pool({ connectionString: cfg.databaseUrlMigrator });
    try {
      return await reconcileLiveRestoredPostgres(pool, { tenantIds: [tenantA], objectStore: store, verifyObjectStore: false });
    } finally {
      await pool.end();
    }
  };

  await check("After a restore, erased work and the employee ID link are removed again", async () => {
    await load("restore");
    const backup = await rowsOf("restore");
    assert.deepStrictEqual([backup.work_fact_revision.length, backup.identity_map.length], [1, 1]);
    await erase("restore");
    await restore(backup);
    await reconcile();
    const after = await rowsOf("restore");
    assert.deepStrictEqual([after.work_fact_revision.length, after.identity_map.length], [0, 0]);
  });

  await check("A deletion whose recovery log cannot be written is reported", async () => {
    await load("nolog");
    const realSet = memoryObjectStore.set.bind(memoryObjectStore);
    const realError = console.error;
    const errors: string[] = [];
    memoryObjectStore.set = (k: string, v: string) => {
      if (k.startsWith("tombstones/") || k.startsWith("erasures/")) throw new Error("store offline");
      return realSet(k, v);
    };
    console.error = (...args: unknown[]) => { errors.push(args.join(" ")); };
    try {
      await erase("nolog");
    } finally {
      memoryObjectStore.set = realSet;
      console.error = realError;
    }
    assert.ok(errors.some((e) => /log/i.test(e)), `logged: ${JSON.stringify(errors)}`);
  });

  await check("Recovery fails when the deletion logs cannot be read", async () => {
    const unreadable = { ...getObjectStore(cfg), mode: "memory" as const, list: async () => { throw new Error("store offline"); } };
    const summary = await reconcile(unreadable as any);
    assert.strictEqual(summary.passed, false);
  });

  await check("The restore command without --live says it touched no database", async () => {
    // The rehearsal rewrites its tracked report; put it back
    const report = path.join(REPO, "evidence/restore-rehearsal-report.json");
    const before = fs.readFileSync(report);
    let out: string;
    try {
      out = execFileSync(process.execPath, [require.resolve("tsx/cli"), path.join(BACKEND, "tools/reconcile-after-restore.ts")], {
        cwd: BACKEND, encoding: "utf8"
      });
    } finally {
      fs.writeFileSync(report, before);
    }
    assert.match(out, /no database/i);
    const runbook = fs.readFileSync(path.join(REPO, "ops/runbooks.md"), "utf8");
    assert.match(runbook, /reconcile-after-restore\.ts --live/);
  });

  server.close();
  console.log(`\n${passed} passed, ${failed} failed.`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("Suite crashed:", err);
  process.exit(1);
});
