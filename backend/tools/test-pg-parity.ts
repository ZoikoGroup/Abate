// backend/tools/test-pg-parity.ts
// Completion Plan Wave 0 T-02 / G-01 & Section 5.10:
// Exercises live PostgreSQL runtime role isolation, forced RLS, immutability triggers,
// Plane B guard trigger, connection state transitions, tenant_sector_setting, and memDb parity.

import assert from "node:assert";
import crypto from "node:crypto";
import {
  appPool,
  migratorPool,
  workerPool,
  protectedComputePool,
  releaseCompilerPool,
  performancePool,
  opsPool,
  platformAdminPool,
  publicIntakePool,
  withTenant,
  withProtectedCompute,
  withReleaseCompiler,
  withPerformance,
  withOps,
  withPlatformAdmin,
  withWorker,
  resetPgHealthCache
} from "../src/platform/db/with-tenant";
import { GOLDEN_01 } from "../src/fixtures/golden01";
import { seedTwoTenants } from "../src/fixtures/seed";
import { loadConfig } from "../src/platform/config";
import { reconcileLiveRestoredPostgres } from "./reconcile-after-restore";
import type { ObjectStore } from "../src/platform/object-store";
import { resolveTenantSectorProfile, setTenantSectorSetting } from "../src/domains/lifecycle/sector";
import { createOrganization } from "../src/domains/tenant/commands";
import { resolveActor } from "../src/domains/tenant/auth";
import { compileRelease } from "../src/domains/privacy";
import { runAiUseCase, getMonthlySpendMinor } from "../src/domains/ai";
import { EventBus, prunePublishedOutbox } from "../src/worker/outbox-publisher";
import { drainBatch } from "../src/worker/daemon";

const requireLive = process.argv.includes("--require-live");
let passed = 0;

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`  \x1b[32m✔\x1b[0m ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  \x1b[31m✖\x1b[0m ${name}: ${err?.message || err}`);
    process.exit(1);
  }
}

async function isPgUp(): Promise<boolean> {
  if (!migratorPool) return false;
  try {
    const c = await migratorPool.connect();
    await c.query("SELECT 1");
    c.release();
    return true;
  } catch {
    return false;
  }
}

async function main() {
  console.log("\x1b[36m=== Abate Live PostgreSQL Role, Trigger & Parity Suite (test-pg-parity) ===\x1b[0m\n");

  const pgUp = await isPgUp();
  if (!pgUp) {
    if (requireLive) {
      console.error("\x1b[31m[PG-PARITY FAILED]\x1b[0m --require-live specified, but PostgreSQL is offline.");
      process.exit(1);
    }
    console.log("\x1b[33m[INFO] PostgreSQL not reachable locally; skipping live PG parity checks (passes in CI with --require-live).\x1b[0m\n");
    process.exit(0);
  }

  process.env.ABATE_REQUIRE_PG = "1";
  resetPgHealthCache();
  await seedTwoTenants({ clock: new Date(loadConfig().fixedClock), persistToPostgres: true });

  const tenantA = GOLDEN_01.tenantA.id;
  const tenantB = GOLDEN_01.tenantB.id;

  await check("Role Separation: abate_app cannot query protected tables (metric_snapshot, disclosure_ledger, identity_map)", async () => {
    const client = await appPool!.connect();
    try {
      for (const tbl of ["metric_snapshot", "disclosure_ledger", "identity_map"]) {
        await assert.rejects(
          () => client.query(`SELECT count(*) FROM ${tbl}`),
          /permission denied/i,
          `abate_app must not have SELECT on ${tbl}`
        );
      }
    } finally {
      client.release();
    }
  });

  await check("Role Separation: abate_worker cannot read business or identity tables", async () => {
    const client = await workerPool!.connect();
    try {
      for (const tbl of ["work_fact_revision", "organization", "identity_map", "metric_snapshot", "disclosure_ledger"]) {
        await assert.rejects(
          () => client.query(`SELECT count(*) FROM ${tbl}`),
          /permission denied/i,
          `abate_worker must not read ${tbl}`
        );
      }
    } finally {
      client.release();
    }
  });

  await check("Role Separation: abate_protected_compute, abate_release_compiler, abate_performance, abate_ops least-privilege boundaries", async () => {
    const pc = await protectedComputePool!.connect();
    try {
      await pc.query("BEGIN");
      await pc.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
      await pc.query("SELECT count(*) FROM work_fact_revision");
      await pc.query("ROLLBACK");
      await assert.rejects(() => pc.query("SELECT count(*) FROM identity_map"), /permission denied/i);
      await assert.rejects(() => pc.query("SELECT count(*) FROM disclosure_ledger"), /permission denied/i);
    } finally {
      pc.release();
    }

    const rc = await releaseCompilerPool!.connect();
    try {
      await rc.query("BEGIN");
      await rc.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
      await rc.query("SELECT count(*) FROM metric_snapshot");
      await rc.query("ROLLBACK");
      await assert.rejects(() => rc.query("SELECT count(*) FROM work_fact_revision"), /permission denied/i);
      await assert.rejects(() => rc.query("SELECT count(*) FROM identity_map"), /permission denied/i);
    } finally {
      rc.release();
    }

    const ops = await opsPool!.connect();
    try {
      await ops.query("SELECT count(*) FROM ai_kill_switch");
      await assert.rejects(() => ops.query("SELECT count(*) FROM work_fact_revision"), /permission denied/i);
    } finally {
      ops.release();
    }

    const pi = await publicIntakePool!.connect();
    try {
      for (const tbl of ["access_request", "email_verification_token", "demo_request", "tenant", "work_fact_revision"]) {
        await assert.rejects(() => pi.query(`SELECT count(*) FROM ${tbl}`), /permission denied/i);
      }
      await assert.rejects(() => pi.query(`DELETE FROM access_request`), /permission denied/i);
      await assert.rejects(() => pi.query(`UPDATE access_request SET status = 'APPROVED'`), /permission denied/i);

      // Live-PG proof: plain INSERT without RETURNING/ON CONFLICT succeeds as abate_public_intake on both intake routes,
      // whereas INSERT ... RETURNING fails closed with permission denied (42501).
      const piSuffix = crypto.randomUUID().slice(0, 8);
      const demoId = crypto.randomUUID();
      const arId = crypto.randomUUID();
      const tokId = crypto.randomUUID();
      await pi.query(
        `INSERT INTO demo_request (id, email, full_name, organization_name, region, area_of_interest, consent_given, no_employee_data_confirmed)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [demoId, `pi-demo-${piSuffix}@example.org`, "Intake Probe", "Probe Org", "eu-west-2", "RISK_ASSURANCE", true, true]
      );
      await pi.query(
        `INSERT INTO access_request (
           id, full_name, work_email, work_email_hash, organisation_name, job_title,
           size_band, sector_interest, country, region_interest, message,
           consent_privacy, consent_contact, no_employee_data_confirmed, idempotency_key, retain_until
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, now() + interval '90 days')`,
        [
          arId,
          "Intake Probe",
          `pi-ar-${piSuffix}@example.org`,
          `hash-${piSuffix}`,
          "Probe Org",
          "Lead",
          "50-249",
          "GENERIC",
          "United Kingdom",
          "eu-west-2",
          null,
          true,
          true,
          true,
          `pi-idem-${piSuffix}`
        ]
      );
      await pi.query(
        `INSERT INTO email_verification_token (id, access_request_id, token_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '30 minutes')`,
        [tokId, arId, `tokhash-${piSuffix}`]
      );
      await assert.rejects(
        () =>
          pi.query(
            `INSERT INTO demo_request (id, email, full_name, organization_name, region, area_of_interest, consent_given, no_employee_data_confirmed)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
            [crypto.randomUUID(), `pi-ret-${piSuffix}@example.org`, "Returning Probe", "Probe Org", "eu-west-2", "RISK_ASSURANCE", true, true]
          ),
        /permission denied/i
      );
    } finally {
      pi.release();
    }
  });

  await check("Pool Reuse A -> B (max=1 simulation) leaves zero tenant residue", async () => {
    await withTenant(tenantA, async (tx) => {
      await tx.q("SELECT id FROM organization");
    });
    const client = await appPool!.connect();
    try {
      // Missing context after pool reuse returns 0 rows
      const noCtx = await client.query("SELECT id FROM organization");
      assert.strictEqual(noCtx.rowCount, 0);
    } finally {
      client.release();
    }
  });

  await check("Immutability Triggers: audit_event_immutable and metric_definition_immutable_guard refuse mutations", async () => {
    const mClient = await migratorPool!.connect();
    try {
      // Ensure at least one audit_event and one APPROVED metric_definition row exist so FOR EACH ROW triggers fire
      await mClient.query("BEGIN");
      await mClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
      await mClient.query(
        `INSERT INTO audit_event (tenant_id, command, result) VALUES ($1, 'pg.parity.probe', 'SUCCESS')`,
        [tenantA]
      );
      await mClient.query(
        `INSERT INTO metric_definition (metric_id, version, tenant_id, definition, definition_hash, status)
         VALUES ('BOUNDARY_INTRUSION_SHARE', 1, NULL, '{"formula":"outside/total"}'::jsonb, 'sha256-seed-v1', 'APPROVED')
         ON CONFLICT (metric_id, version) DO NOTHING`
      );
      await mClient.query("COMMIT");

      await assert.rejects(
        async () => {
          await mClient.query("BEGIN");
          try {
            await mClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
            await mClient.query("UPDATE audit_event SET command = 'tampered' WHERE id = (SELECT id FROM audit_event LIMIT 1)");
            await mClient.query("COMMIT");
          } catch (err) {
            await mClient.query("ROLLBACK").catch(() => {});
            throw err;
          }
        },
        /append-only/i
      );
      await assert.rejects(
        () => mClient.query("UPDATE metric_definition SET definition_hash = 'tampered' WHERE status = 'APPROVED'"),
        /immutable/i
      );
    } finally {
      mClient.release();
    }
  });

  await check("Plane B Guard Trigger: write_plane = 'B' cannot mutate Plane A hazard.disposition", async () => {
    await assert.rejects(
      async () => {
        await withPerformance(tenantA, async (tx) => {
          await tx.q("UPDATE hazard SET disposition = 'VERIFIED_CLOSURE' WHERE tenant_id = $1", [tenantA]);
        });
      },
      /plane A|permission denied/i
    );
    await assert.rejects(
      async () => {
        await withTenant(
          tenantA,
          async (tx) => {
            await tx.q("UPDATE hazard SET disposition = 'VERIFIED_CLOSURE' WHERE tenant_id = $1", [tenantA]);
          },
          { writePlane: "B" }
        );
      },
      /plane A/i
    );
  });

  await check("tenant_sector_setting Forced RLS + Cross-Role Helpers (withProtectedCompute / withReleaseCompiler)", async () => {
    await withTenant(tenantA, async (tx) => {
      await setTenantSectorSetting(tx, { tenantId: tenantA, sectorKey: "LEGAL", packKey: "legal-uk-sra" });
      const prof = await resolveTenantSectorProfile(tx, tenantA);
      assert.strictEqual(prof.sectorKey, "LEGAL");
    });

    await withTenant(tenantB, async (tx) => {
      // Tenant B cannot see Tenant A's setting and stays GENERIC unless explicitly set
      const raw = await tx.q("SELECT * FROM tenant_sector_setting WHERE tenant_id = $1", [tenantA]);
      assert.strictEqual(raw.rowCount, 0);
    });

    const snapCount = await withProtectedCompute(tenantA, async (tx) => {
      const r = await tx.q("SELECT count(*)::int AS c FROM metric_snapshot");
      return r.rows[0].c;
    });
    assert.ok(snapCount >= 0);

    const decCount = await withReleaseCompiler(tenantA, async (tx) => {
      const r = await tx.q("SELECT count(*)::int AS c FROM privacy_decision");
      return r.rows[0].c;
    });
    assert.ok(decCount >= 0);
  });

  await check("Connection States on Live PG: SUSPENDED -> RESUMED -> DISCONNECTED (terminal)", async () => {
    const connId = crypto.randomUUID();
    await withTenant(tenantA, async (tx) => {
      await tx.q(
        `INSERT INTO connection (id, tenant_id, source, contract_id, state, expected_cadence_seconds)
         VALUES ($1, $2, 'ZoikoTime', $3, 'ACTIVE', 3600)`,
        [connId, tenantA, "00000000-0000-4000-a005-000000000001"]
      );
      await tx.q(`UPDATE connection SET state = 'SUSPENDED' WHERE id = $1`, [connId]);
      await tx.q(`UPDATE connection SET state = 'RESUMED' WHERE id = $1`, [connId]);
      const res = await tx.q(`UPDATE connection SET state = 'DISCONNECTED' WHERE id = $1 RETURNING state`, [connId]);
      assert.strictEqual(res.rows[0].state, "DISCONNECTED");
    });
  });

  await check("Cross-Tenant FK Insert refused by composite foreign key constraint on live PG", async () => {
    const foreignOrgId = "00000000-0000-4000-b001-000000000001";
    await assert.rejects(
      async () => {
        await withTenant(tenantA, async (tx) => {
          await tx.q(
            `INSERT INTO organization (id, tenant_id, parent_id, name) VALUES ($1, $2, $3, $4)`,
            [crypto.randomUUID(), tenantA, foreignOrgId, "Cross-Tenant FK Attempt"]
          );
        });
      },
      /foreign key/i
    );
  });

  await check("Idempotency Concurrency: two simultaneous same-key requests produce exactly one organization row", async () => {
    const actor = await resolveActor(tenantA, "auth0|user-tenant-a-risk-owner");
    const sharedKey = `pg-conc-idem-${crypto.randomUUID()}`;
    const orgName = `Concurrent PG Org ${sharedKey.slice(0, 8)}`;
    const [r1, r2] = await Promise.all([
      createOrganization({
        who: { tenantId: tenantA, subject: "auth0|user-tenant-a-risk-owner", purpose: "WORKPLACE_RISK_ASSESSMENT", role: "RISK_OWNER" },
        actor,
        body: { name: orgName },
        idempotencyKey: sharedKey
      }),
      createOrganization({
        who: { tenantId: tenantA, subject: "auth0|user-tenant-a-risk-owner", purpose: "WORKPLACE_RISK_ASSESSMENT", role: "RISK_OWNER" },
        actor,
        body: { name: orgName },
        idempotencyKey: sharedKey
      })
    ]);
    assert.strictEqual(r1.body.id, r2.body.id, "Concurrent idempotent calls must return the same resource ID");
    await withTenant(tenantA, async (tx) => {
      const cnt = await tx.q(`SELECT count(*)::int AS c FROM organization WHERE name = $1`, [orgName]);
      assert.strictEqual(cnt.rows[0].c, 1);
    });
  });

  await check("Disclosure Lock Concurrency on live PG: two overlapping cohorts never both release", async () => {
    const baseMembers = Array.from({ length: 10 }, (_, i) => `pg-conc-m-${i}`);
    const overlapMembers = [...baseMembers.slice(0, 9), "pg-conc-m-extra"];
    const tag = crypto.randomUUID().slice(0, 8);
    const [relA, relB] = await Promise.all([
      compileRelease(
        tenantA,
        {
          metricId: "BOUNDARY_INTRUSION_SHARE",
          metricVersion: 1,
          cohortRef: `cohort:pg-conc-a-${tag}`,
          periodStart: "2026-01-01T00:00:00.000Z",
          periodEnd: "2026-02-01T00:00:00.000Z",
          releaseClass: "CLASS_B"
        },
        baseMembers
      ),
      compileRelease(
        tenantA,
        {
          metricId: "BOUNDARY_INTRUSION_SHARE",
          metricVersion: 1,
          cohortRef: `cohort:pg-conc-b-${tag}`,
          periodStart: "2026-01-01T00:00:00.000Z",
          periodEnd: "2026-02-01T00:00:00.000Z",
          releaseClass: "CLASS_B"
        },
        overlapMembers
      )
    ]);
    const releasedCount = [relA, relB].filter((r) => r.status === "RELEASED").length;
    assert.strictEqual(releasedCount, 1, `Exactly 1 overlapping cohort may release, got ${releasedCount}`);
  });

  await check("AI Quota Atomicity on live PG (G-16): concurrent calls cannot exceed monthly cap", async () => {
    const actor = await resolveActor(tenantA, "auth0|user-tenant-a-risk-owner");
    const spentBefore = await withTenant(tenantA, (tx) => getMonthlySpendMinor(tx, "explain_release"));
    const existingRes = await migratorPool!.query(
      `SELECT monthly_budget_minor FROM ai_use_case WHERE key = 'explain_release' AND version = 1`
    );
    const hadRow = existingRes.rowCount && existingRes.rowCount > 0;
    const origBudget = hadRow ? Number(existingRes.rows[0].monthly_budget_minor) : 100000;
    const tightCap = spentBefore + 12; // Room for at most 1 call (each run reserves 10, costs 3)

    if (hadRow) {
      await migratorPool!.query(
        `UPDATE ai_use_case SET monthly_budget_minor = $1 WHERE key = 'explain_release' AND version = 1`,
        [tightCap]
      );
    } else {
      await migratorPool!.query(
        `INSERT INTO ai_use_case (key, version, purpose, allowed_inputs, output_schema_ref, prompt_version, model_ref, provider_region, max_steps, max_input_tokens, max_output_tokens, timeout_ms, monthly_budget_minor, enabled, eval_thresholds)
         VALUES ('explain_release', 1, 'Explain release', '["RELEASE","KNOWLEDGE"]'::jsonb, 'schema:ai_proposal_v1', 'explain_release_v1', 'zoiko-mock-v1', 'eu-west-2', 1, 2048, 1024, 8000, $1, true, '{}'::jsonb)`,
        [tightCap]
      );
    }

    try {
      const results = await Promise.allSettled(
        Array.from({ length: 4 }, (_, i) =>
          withTenant(tenantA, (tx) =>
            runAiUseCase(tx, actor, "explain_release", {
              contextRefs: [{ type: "RELEASE", id: "00000000-0000-4000-a003-000000000001" }],
              question: `Concurrent quota probe ${i}`
            })
          )
        )
      );
      const fulfilled = results.filter((r) => r.status === "fulfilled").length;
      const rateLimited = results.filter(
        (r) => r.status === "rejected" && (r.reason?.code === "RATE_LIMITED" || /budget|limit|quota/i.test(String(r.reason?.message || "")))
      ).length;
      assert.strictEqual(fulfilled, 1, `Exactly 1 concurrent call may pass tight budget cap, got ${fulfilled}`);
      assert.strictEqual(rateLimited, 3, `Remaining 3 concurrent calls must fail with RATE_LIMITED, got ${rateLimited}`);
    } finally {
      if (hadRow) {
        await migratorPool!.query(
          `UPDATE ai_use_case SET monthly_budget_minor = $1 WHERE key = 'explain_release' AND version = 1`,
          [origBudget]
        );
      } else {
        await migratorPool!.query(
          `DELETE FROM ai_use_case WHERE key = 'explain_release' AND version = 1`
        );
      }
    }
  });

  await check("Live PG Worker Outbox SKIP LOCKED + Crash Recovery Deduplication (T-02 / G-01)", async () => {
    // Pre-drain any pending outbox events left by earlier parity checks (e.g. createOrganization)
    await drainBatch({ bus: new EventBus(), consumerName: `pg-pre-drain-${crypto.randomUUID().slice(0, 8)}`, batchSize: 100 });

    const bus = new EventBus();
    const consumer = `pg-worker-parity-${crypto.randomUUID().slice(0, 8)}`;
    const evId = crypto.randomUUID();
    const aggId = crypto.randomUUID();
    const handledTargetEvents: string[] = [];
    bus.subscribe(consumer, "*", async (env) => {
      if (env.eventId === evId) {
        handledTargetEvents.push(env.eventId);
      }
    });

    await withTenant(tenantA, async (tx) => {
      await tx.q(
        `INSERT INTO outbox_event (id, tenant_id, aggregate, aggregate_id, aggregate_version, event_type, schema_version, purpose, refs)
         VALUES ($1, $2, 'organization', $3, 1, 'ORG_PARITY_TEST', 'v1.0', 'PARITY', $4::jsonb)`,
        [evId, tenantA, aggId, JSON.stringify([{ id: aggId }])]
      );
    });

    // Attempt 1 crashes after publish (before markPublished) -> inbox_event already recorded
    let crashed = false;
    try {
      await drainBatch({ bus, consumerName: consumer, simulateCrashAfterPublish: true });
    } catch (err: any) {
      if (err?.message === "SIMULATED_WORKER_CRASH_AFTER_PUBLISH") crashed = true;
    }
    assert.strictEqual(crashed, true, "Simulated crash must abort batch before markPublished");
    assert.strictEqual(handledTargetEvents.length, 1, "First delivery must invoke consumer exactly once for target event");

    // Attempt 2 recovers & marks published; inbox_event prevents duplicate effect for evId
    await drainBatch({ bus, consumerName: consumer, simulateCrashAfterPublish: false });
    assert.strictEqual(handledTargetEvents.length, 1, "Consumer inbox_event on live PG must deduplicate redelivered event");
  });

  await check("Migration 0087: async_job forced RLS, ops_active_tenants view, and abate_performance read policies on live PG", async () => {
    const jobId = crypto.randomUUID();
    await withTenant(tenantA, async (tx) => {
      await tx.q(
        `INSERT INTO async_job (id, tenant_id, job_type, state, progress, result_summary, error_code)
         VALUES ($1, $2, 'METRIC_RECALCULATION', 'COMPLETED', 100, $3::jsonb, NULL)`,
        [jobId, tenantA, JSON.stringify({ count: 1 })]
      );
    });

    await withTenant(tenantB, async (tx) => {
      const foreign = await tx.q(`SELECT id FROM async_job WHERE id = $1`, [jobId]);
      assert.strictEqual(foreign.rowCount, 0, "Tenant B must see 0 rows for Tenant A async_job");
    });

    const activeTenants = await withOps(async (tx) => {
      const r = await tx.q(`SELECT id, state FROM ops_active_tenants`);
      return r.rows;
    });
    assert.ok(activeTenants.some((t: any) => t.id === tenantA), "ops_active_tenants must list Tenant A for abate_ops");

    const perfReadable = await withPerformance(tenantA, async (tx) => {
      const defs = await tx.q(`SELECT count(*)::int AS c FROM outcome_definition`);
      const rels = await tx.q(`SELECT count(*)::int AS c FROM privacy_release`);
      return { defs: defs.rows[0].c, rels: rels.rows[0].c };
    });
    assert.ok(perfReadable.defs >= 0 && perfReadable.rels >= 0, "abate_performance must read outcome_definition and tenant-scoped privacy_release");
  });

  await check("Migration 0089: abate_worker can prune aged PUBLISHED outbox rows while RLS blocks deleting PENDING rows", async () => {
    const agedPubId = crypto.randomUUID();
    const pendingId = crypto.randomUUID();
    const aggId = crypto.randomUUID();
    const tenDaysAgo = new Date(Date.now() - 10 * 86400 * 1000).toISOString();

    await withTenant(tenantA, async (tx) => {
      await tx.q(
        `INSERT INTO outbox_event (id, tenant_id, aggregate, aggregate_id, aggregate_version, event_type, schema_version, purpose, refs)
         VALUES ($1, $2, 'hazard', $3, 1, 'HAZARD_CREATED', 'v1.0', 'WORKPLACE_RISK_ASSESSMENT', '[]'::jsonb),
                ($4, $2, 'hazard', $3, 2, 'HAZARD_CREATED', 'v1.0', 'WORKPLACE_RISK_ASSESSMENT', '[]'::jsonb)`,
        [agedPubId, tenantA, aggId, pendingId]
      );
    });
    await withWorker(async (tx) => {
      await tx.q(`UPDATE outbox_event SET state = 'PUBLISHED', published_at = $1 WHERE id = $2`, [tenDaysAgo, agedPubId]);
    });

    const pruneRes = await prunePublishedOutbox(168, 500);
    assert.ok(pruneRes.prunedCount >= 1, "prunePublishedOutbox must delete aged PUBLISHED row on live PG");

    await withWorker(async (tx) => {
      const pubLeft = await tx.q(`SELECT id FROM outbox_event WHERE id = $1`, [agedPubId]);
      assert.strictEqual(pubLeft.rowCount, 0, "Aged PUBLISHED row must be deleted");

      // Direct DELETE of PENDING row must affect 0 rows due to worker_prune_published RLS USING clause
      const delPending = await tx.q(`DELETE FROM outbox_event WHERE id = $1 RETURNING id`, [pendingId]);
      assert.strictEqual(delPending.rowCount, 0, "abate_worker RLS must block deleting PENDING outbox rows");

      const stillPending = await tx.q(`SELECT id FROM outbox_event WHERE id = $1`, [pendingId]);
      assert.strictEqual(stillPending.rowCount, 1, "PENDING outbox row must remain intact");
    });

    const cleanupClient = await migratorPool!.connect();
    try {
      await cleanupClient.query("BEGIN");
      await cleanupClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
      await cleanupClient.query(`DELETE FROM outbox_event WHERE id = $1`, [pendingId]);
      await cleanupClient.query("COMMIT");
    } finally {
      cleanupClient.release();
    }
  });

  await check("Section 5.5 Timeouts: transaction-local statement_timeout and lock_timeout are enforced on live PG", async () => {
    const tenantTimeouts = await withTenant(tenantA, async (tx) => {
      const st = await tx.q(`SHOW statement_timeout`);
      const lt = await tx.q(`SHOW lock_timeout`);
      return {
        statementTimeout: st.rows[0]?.statement_timeout,
        lockTimeout: lt.rows[0]?.lock_timeout
      };
    });
    assert.strictEqual(tenantTimeouts.statementTimeout, "30s", "withTenant must set SET LOCAL statement_timeout = 30000ms");
    assert.strictEqual(tenantTimeouts.lockTimeout, "10s", "withTenant must set SET LOCAL lock_timeout = 10000ms");

    const workerTimeouts = await withWorker(async (tx) => {
      const st = await tx.q(`SHOW statement_timeout`);
      const lt = await tx.q(`SHOW lock_timeout`);
      return {
        statementTimeout: st.rows[0]?.statement_timeout,
        lockTimeout: lt.rows[0]?.lock_timeout
      };
    });
    assert.strictEqual(workerTimeouts.statementTimeout, "10s", "withWorker must set SET LOCAL statement_timeout = 10000ms");
    assert.strictEqual(workerTimeouts.lockTimeout, "5s", "withWorker must set SET LOCAL lock_timeout = 5000ms");

    // Verify PostgreSQL actually cancels a runaway query under SET LOCAL statement_timeout
    await assert.rejects(
      async () => {
        await withTenant(tenantA, async (tx) => {
          await tx.q(`SET LOCAL statement_timeout = '50ms'`);
          await tx.q(`SELECT pg_sleep(0.3)`);
        });
      },
      /statement timeout/i,
      "PostgreSQL must abort query exceeding SET LOCAL statement_timeout"
    );
  });

  await check("Migration 0091/0092/0094: narrow ops views, dedicated abate_platform_admin role, de-escalated abate_ops, and four-eyes DB guard", async () => {
    // (c) Verify abate_migrator has no read policy on tenant or connection and sees 0 rows directly
    const migratorClient = await migratorPool!.connect();
    try {
      const policies = await migratorClient.query(
        `SELECT tablename, policyname FROM pg_policies
         WHERE schemaname = 'public' AND tablename IN ('tenant', 'connection')
           AND 'abate_migrator' = ANY(roles) AND cmd IN ('SELECT', 'ALL')`
      );
      assert.strictEqual(policies.rowCount, 0, "abate_migrator must have zero SELECT policies on tenant or connection");

      const tenantRows = await migratorClient.query(`SELECT id FROM tenant`);
      assert.strictEqual(tenantRows.rowCount, 0, "abate_migrator direct SELECT on tenant must yield 0 rows under FORCE RLS");
      const connRows = await migratorClient.query(`SELECT id FROM connection`);
      assert.strictEqual(connRows.rowCount, 0, "abate_migrator direct SELECT on connection must yield 0 rows under FORCE RLS");
    } finally {
      migratorClient.release();
    }

    // (a) & (b) Verify abate_ops can read ONLY narrow operational columns/views (0094 revoked 0092 admin writes from abate_ops)
    await withOps(async (tx) => {
      const t = await tx.q(`SELECT id, region, state FROM tenant LIMIT 1`);
      assert.ok(t.rows.length >= 1, "abate_ops must read granted columns (id, region, state) on tenant");
      await tx.q(`SELECT id, source, state, last_success_at, expected_cadence_seconds FROM connection LIMIT 1`);
      const activeView = await tx.q(`SELECT id, region, state FROM ops_active_tenants`);
      assert.ok(activeView.rows.some((r: any) => r.id === tenantA), "ops_active_tenants must return Tenant A for abate_ops");
      await tx.q(`SELECT id, source, state, last_success_at, expected_cadence_seconds FROM ops_connector_health`);
    });

    // Run each negative permission probe in its own transaction so a PostgreSQL error does not abort subsequent queries (25P02)
    for (const [sql, msg] of [
      ["SELECT name FROM tenant LIMIT 1", "abate_ops must be denied reading non-granted column tenant.name after 0094"],
      ["SELECT count(*) FROM principal", "abate_ops must be denied reading principal after 0094"],
      ["SELECT count(*) FROM effective_membership", "abate_ops must be denied reading effective_membership after 0094"],
      ["SELECT count(*) FROM organization", "abate_ops must be denied reading organization after 0094"],
      ["SELECT count(*) FROM feature_flag", "abate_ops must be denied reading feature_flag after 0094"],
      ["SELECT tenant_id FROM connection LIMIT 1", "abate_ops must be denied reading non-granted column connection.tenant_id"],
      ["SELECT contract_id FROM connection LIMIT 1", "abate_ops must be denied reading non-granted column connection.contract_id"],
      ["SELECT count(*) FROM work_fact_revision", "abate_ops must be denied access to business table work_fact_revision"]
    ] as const) {
      await assert.rejects(() => withOps((tx) => tx.q(sql)), /permission denied/i, msg);
    }

    // Verify dedicated abate_platform_admin role: allowed metadata reads + zero tenant business/protected table access + append-only audit + four-eyes constraint
    assert.ok(platformAdminPool, "platformAdminPool must be initialized");
    await withPlatformAdmin(async (tx) => {
      const meta = await tx.q(`SELECT id, name, region, jurisdiction_config_ref, state, version, created_at FROM tenant LIMIT 1`);
      assert.ok(meta.rows.length >= 1, "abate_platform_admin must read column-limited tenant metadata");
      const activeView = await tx.q(`SELECT id, region, state FROM ops_active_tenants`);
      assert.ok(activeView.rows.some((r: any) => r.id === tenantA), "abate_platform_admin must read ops_active_tenants");
      await tx.q(`SELECT id, source, state, last_success_at, expected_cadence_seconds FROM ops_connector_health`);
    });

    for (const tbl of [
      "work_fact_revision",
      "metric_snapshot",
      "disclosure_ledger",
      "identity_map",
      "privacy_release",
      "released_artifact",
      "hazard",
      "intervention",
      "approval",
      "evaluation",
      "audit_event",
      "ai_run",
      "action_attempt",
      "tenant_invitation"
    ]) {
      await assert.rejects(
        () => withPlatformAdmin((tx) => tx.q(`SELECT count(*) FROM ${tbl}`)),
        /permission denied/i,
        `abate_platform_admin must be denied access to ${tbl}`
      );
    }

    await assert.rejects(
      () => withPlatformAdmin((tx) => tx.q(`SELECT tenant_id FROM connection LIMIT 1`)),
      /permission denied/i,
      "abate_platform_admin must be denied non-granted connection.tenant_id"
    );
    await assert.rejects(
      () => withPlatformAdmin((tx) => tx.q(`DELETE FROM platform_audit_event`)),
      /permission denied|append-only/i,
      "abate_platform_admin must be denied DELETE on platform_audit_event"
    );
    await assert.rejects(
      () => withOps((tx) => tx.q(`SELECT count(*) FROM platform_audit_event`)),
      /permission denied/i,
      "abate_ops must be denied reading or inserting into platform_audit_event after 0094"
    );

    const selfApprovalId = crypto.randomUUID();
    await withPlatformAdmin(async (tx) => {
      await tx.q(
        `INSERT INTO admin_approval_request (id, action_type, target_type, target_id, payload, reason, requested_by, status, expires_at)
         VALUES ($1, 'tenant.suspend', 'tenant', $2, '{}'::jsonb, 'Four-eyes DB constraint verification', 'admin-1@zoikoabate.dev', 'PENDING', now() + interval '1 hour')`,
        [selfApprovalId, tenantA]
      );
    });
    await assert.rejects(
      () =>
        withPlatformAdmin((tx) =>
          tx.q(
            `UPDATE admin_approval_request SET status = 'APPROVED', approved_by = 'ADMIN-1@zoikoabate.dev' WHERE id = $1`,
            [selfApprovalId]
          )
        ),
      /chk_four_eyes_distinct_approver|check constraint/i,
      "DB check constraint must refuse case-insensitive four-eyes self-approval"
    );

    // (a), (b), (d) Verify abate_worker can read ONLY (id, region, state) on tenant & ops_active_tenants, and fails on tenant.name, connection, and business tables
    await withWorker(async (tx) => {
      const t = await tx.q(`SELECT id, region, state FROM tenant LIMIT 1`);
      assert.ok(t.rows.length >= 1, "abate_worker must read granted columns (id, region, state) on tenant");
      const activeView = await tx.q(`SELECT id, region, state FROM ops_active_tenants`);
      assert.ok(activeView.rows.some((r: any) => r.id === tenantA), "ops_active_tenants must return Tenant A for abate_worker");
    });

    await assert.rejects(
      () => withWorker((tx) => tx.q(`SELECT name FROM tenant LIMIT 1`)),
      /permission denied/i,
      "abate_worker must be denied reading non-granted column tenant.name"
    );
    await assert.rejects(
      () => withWorker((tx) => tx.q(`SELECT jurisdiction_config_ref FROM tenant LIMIT 1`)),
      /permission denied/i,
      "abate_worker must be denied reading non-granted column tenant.jurisdiction_config_ref"
    );
    await assert.rejects(
      () => withWorker((tx) => tx.q(`SELECT id FROM connection LIMIT 1`)),
      /permission denied/i,
      "abate_worker must have zero access to connection"
    );
    await assert.rejects(
      () => withWorker((tx) => tx.q(`SELECT id FROM ops_connector_health LIMIT 1`)),
      /permission denied/i,
      "abate_worker must be denied access to ops_connector_health"
    );
  });

  // -------------------------------------------------------------------------
  // 18. Live PG Restore Reconciliation (G-20 / G-22):
  //     Automatic tenant discovery under FORCE RLS, stale PROCESSING outbox lease reset,
  //     UNKNOWN_OUTCOME action reconciliation, policy_pack hash check, and object-store integrity + tamper refusal.
  // -------------------------------------------------------------------------
  await check("Live PG Restore Reconciliation (G-20/G-22): resets stale outbox leases, reconciles UNKNOWN_OUTCOME, verifies packs & object hashes, fails closed on tamper", async () => {
    const staleOutboxId = crypto.randomUUID();
    const actionId = crypto.randomUUID();
    const effectKey = `parity-restore-effect-${crypto.randomUUID().slice(0, 8)}`;
    const pkgId = crypto.randomUUID();
    const itemId = crypto.randomUUID();
    const itemKey = `t/${tenantA}/evidence-items/${itemId}.json`;
    const itemPayload = JSON.stringify({ kind: "PARITY_ITEM", id: itemId });
    const itemHash = crypto.createHash("sha256").update(itemPayload, "utf8").digest("hex");
    const manifestKey = `t/${tenantA}/evidence-manifests/${pkgId}.json`;
    const manifestPayload = JSON.stringify({ packageId: pkgId, items: [{ sha256: itemHash }] });
    const manifestHash = crypto.createHash("sha256").update(manifestPayload, "utf8").digest("hex");

    const storeMap = new Map<string, string>([
      [manifestKey, manifestPayload],
      [itemKey, itemPayload]
    ]);
    const testStore: ObjectStore = {
      mode: "s3",
      async put(k, b) {
        storeMap.set(k, b);
      },
      async get(k) {
        return storeMap.get(k) ?? null;
      },
      async list(prefix) {
        return [...storeMap.keys()].filter((k) => k.startsWith(prefix));
      },
      async health() {
        return { ok: true, detail: "parity-test-store" };
      }
    };

    try {
      await withTenant(tenantA, async (tx) => {
        await tx.q(
          `INSERT INTO outbox_event (id, tenant_id, aggregate, aggregate_id, aggregate_version, event_type, schema_version, purpose, refs, state, next_retry_at)
           VALUES ($1, $2, 'organization', $3, 1, 'restore.parity.stale', 'v1.0', 'WORKPLACE_RISK_ASSESSMENT', '[]'::jsonb, 'PROCESSING', now() + interval '10 minutes')`,
          [staleOutboxId, tenantA, crypto.randomUUID()]
        );
        await tx.q(
          `INSERT INTO action_attempt (id, tenant_id, tool, target, param_hash, resource_version, approval_ref, effect_key, state)
           VALUES ($1, $2, 'ticket_notification', 'ops-queue', 'sha256-param', 1, $3, $4, 'UNKNOWN_OUTCOME')`,
          [actionId, tenantA, crypto.randomUUID(), effectKey]
        );
        await tx.q(
          `INSERT INTO evidence_package (id, tenant_id, scope, cutoff, issuer_principal_id, classification, manifest_hash, state)
           VALUES ($1, $2, '{}'::jsonb, now(), '00000000-0000-4000-a002-000000000001', 'RESTRICTED', $3, 'ISSUED')`,
          [pkgId, tenantA, manifestHash]
        );
        await tx.q(
          `INSERT INTO evidence_item (package_id, item_type, item_id, item_version, sha256, object_key)
           VALUES ($1, 'HAZARD', $2, 1, $3, $4)`,
          [pkgId, itemId, itemHash, itemKey]
        );
      });

      const clean = await reconcileLiveRestoredPostgres(migratorPool!, {
        providerReceipts: new Map([[effectKey, { status: "DELIVERED" }]]),
        objectStore: testStore,
        verifyObjectStore: true
      });
      assert.strictEqual(clean.passed, true, `Expected clean live reconciliation to pass: ${JSON.stringify(clean)}`);
      assert.ok(clean.tenantsReconciled >= 2, `Expected >= 2 tenants discovered under FORCE RLS, got ${clean.tenantsReconciled}`);
      assert.ok(clean.outboxStaleLeasesReset >= 1, "Expected stale PROCESSING outbox row to be reset");
      assert.ok(clean.unknownOutcomeReconciled >= 1, "Expected UNKNOWN_OUTCOME action to be reconciled");
      assert.ok(clean.policyPacksVerified >= 1, "Expected policy_pack hashes to be verified");
      assert.ok(clean.evidenceObjectsVerified >= 2, "Expected both evidence manifest and item hashes to be verified");

      // Verify state transitions persisted in PostgreSQL
      await withTenant(tenantA, async (tx) => {
        const ob = await tx.q(`SELECT state FROM outbox_event WHERE id = $1`, [staleOutboxId]);
        assert.strictEqual(ob.rows[0]?.state, "PENDING");
        const aa = await tx.q(`SELECT state FROM action_attempt WHERE id = $1`, [actionId]);
        assert.strictEqual(aa.rows[0]?.state, "SUCCEEDED");
      });

      // Negative test: tamper stored object bytes -> reconciliation MUST fail closed
      storeMap.set(itemKey, JSON.stringify({ kind: "PARITY_ITEM", id: itemId, tampered: true }));
      const tampered = await reconcileLiveRestoredPostgres(migratorPool!, {
        objectStore: testStore,
        verifyObjectStore: true
      });
      assert.strictEqual(tampered.passed, false, "Tampered object-store evidence must fail reconciliation");
      assert.ok(tampered.evidenceObjectFailures.length >= 1, "Expected integrity failure recorded for tampered item");
    } finally {
      const migClient = await migratorPool!.connect();
      try {
        await migClient.query("BEGIN");
        await migClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
        await migClient.query(`DELETE FROM evidence_package WHERE id = $1`, [pkgId]);
        await migClient.query(`DELETE FROM action_attempt WHERE id = $1`, [actionId]);
        await migClient.query(`DELETE FROM outbox_event WHERE id = $1`, [staleOutboxId]);
        await migClient.query("COMMIT");
      } catch {
        await migClient.query("ROLLBACK").catch(() => {});
      } finally {
        migClient.release();
      }
    }
  });

  await check("Migrations 0100/0101/0107: notification & tenant_export_artifact FORCE RLS + abate_worker token_and_session_cleanup least-privilege", async () => {
    const { runTokenAndSessionCleanup } = await import("../src/worker/scheduler.js");

    // 1. abate_platform_admin cannot query notification or tenant_export_artifact (zero tenant business data)
    const pa = await platformAdminPool!.connect();
    try {
      for (const tbl of ["notification", "tenant_export_artifact"]) {
        await assert.rejects(
          () => pa.query(`SELECT count(*) FROM ${tbl}`),
          /permission denied/i,
          `abate_platform_admin must not read ${tbl}`
        );
      }
    } finally {
      pa.release();
    }

    // 2. abate_worker cannot read sensitive columns (subject, token_hash) on auth_session / email_verification_token (0107)
    const wk = await workerPool!.connect();
    try {
      await assert.rejects(
        () => wk.query("SELECT subject FROM auth_session LIMIT 1"),
        /permission denied/i,
        "abate_worker must not read auth_session.subject"
      );
      await assert.rejects(
        () => wk.query("SELECT token_hash FROM email_verification_token LIMIT 1"),
        /permission denied/i,
        "abate_worker must not read email_verification_token.token_hash"
      );
    } finally {
      wk.release();
    }

    // 3. notification FORCE RLS isolates Tenant A from Tenant B
    const notifId = crypto.randomUUID();
    const principalA = await withTenant(tenantA, async (tx) => {
      const pRes = await tx.q("SELECT id FROM principal WHERE tenant_id = $1 ORDER BY id ASC LIMIT 1", [tenantA]);
      assert.ok(pRes.rows.length > 0, "Expected seeded principal for tenantA");
      const pid = String(pRes.rows[0].id);
      await tx.q(
        `INSERT INTO notification (id, tenant_id, recipient_principal_id, event_type, severity, title, body)
         VALUES ($1, $2, $3, 'APPROVAL_REQUESTED', 'INFO', 'Parity check', 'Control parity check')`,
        [notifId, tenantA, pid]
      );
      return pid;
    });
    const seenByB = await withTenant(tenantB, async (tx) => {
      const res = await tx.q("SELECT id FROM notification WHERE id = $1", [notifId]);
      return res.rows.length;
    });
    assert.strictEqual(seenByB, 0, "Tenant B must see 0 rows of Tenant A notifications under FORCE RLS");

    // 4. token_and_session_cleanup prunes expired auth_session while preserving active sessions
    const expiredSessId = crypto.randomUUID();
    const activeSessId = crypto.randomUUID();
    await withTenant(tenantA, async (tx) => {
      await tx.q(
        `INSERT INTO auth_session (id, tenant_id, principal_id, subject, role, auth_method, idle_expires_at, absolute_expires_at)
         VALUES ($1, $2, $3, 'parity-expired', 'VIEWER', 'dev', now() - interval '48 hours', now() - interval '48 hours'),
                ($4, $2, $3, 'parity-active', 'VIEWER', 'dev', now() + interval '24 hours', now() + interval '48 hours')`,
        [expiredSessId, tenantA, principalA, activeSessId]
      );
    });
    const cleaned = await runTokenAndSessionCleanup();
    assert.ok(cleaned.prunedSessions >= 1, "Expected expired session to be pruned by abate_worker");
    await withTenant(tenantA, async (tx) => {
      const expRow = await tx.q("SELECT id FROM auth_session WHERE id = $1", [expiredSessId]);
      const actRow = await tx.q("SELECT id FROM auth_session WHERE id = $1", [activeSessId]);
      assert.strictEqual(expRow.rows.length, 0, "Expired session must be deleted");
      assert.strictEqual(actRow.rows.length, 1, "Active session must remain invisible to worker prune");
      await tx.q("UPDATE auth_session SET revoked_at = now(), revoked_reason = 'PARITY_CLEANUP' WHERE id = $1", [activeSessId]);
    });
  });

  await check("Notification fan-out: an unknown recipient does not block delivery to valid role holders", async () => {
    const { notifyTenantRoles } = await import("../src/domains/notifications/index.js");
    const sent = await notifyTenantRoles({
      tenantId: tenantA,
      roles: ["RISK_OWNER"],
      fallbackPrincipalIds: [crypto.randomUUID()], // no such principal: violates the recipient foreign key
      eventType: "APPROVAL_REQUESTED",
      title: "Control approval requested",
      body: "A control awaits review."
    });
    assert.ok(sent >= 1, "Valid RISK_OWNER must still be notified");
  });

  await check("Worker liveness: the API reads it from scheduled_job, not from its own idle process", async () => {
    const { readLiveWorkerMetrics } = await import("../src/worker/live-metrics.js");
    const setLastRun = (sql: string) => withWorker((tx) => tx.q(`UPDATE scheduled_job SET last_run_at = ${sql}`));

    await setLastRun("now()");
    const alive = await readLiveWorkerMetrics(true);
    assert.strictEqual(alive.state, "RUNNING");
    assert.ok(alive.heartbeatAt, "Heartbeat must come from the last completed job");

    await setLastRun("now() - interval '1 day'");
    assert.strictEqual((await readLiveWorkerMetrics(true)).state, "STOPPED", "A silent worker must show as stopped");
  });

  console.log(`\n\x1b[32m✔ Live PostgreSQL Parity & Role Isolation Suite PASSED (${passed} checks).\x1b[0m\n`);
  process.exit(0);
}

main().catch((err) => {
  console.error("\x1b[31m[PG-PARITY ERROR]\x1b[0m", err);
  process.exit(1);
});
