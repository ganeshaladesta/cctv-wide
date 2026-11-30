import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { NextRequest } from "next/server";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";

const safeTestEnv = enableSafeLocalTestMode("outbound-async-callback");

const { getProtestStore } = await import("../src/lib/protest-store.ts");
const {
  enqueueOutboundSync,
  claimPendingOutboundJob,
  processOutboundJob,
  getOutboundJobById,
  applyOutboundCallbackResult,
  resetStaleOutboundJobLocks
} = await import("../src/lib/unras-outbound-queue.ts");
const { POST: callbackPost } = await import("../src/app/api/integrations/unras/outbound-callback/route.ts");

function startMockServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test("1 & 2. HTTP 202 acceptance does NOT mark success; valid callback finalizes job and derives status_sumber", async () => {
  const store = getProtestStore();
  store.clearOutboundJobsLocal();

  const suffix = Date.now().toString().slice(-6);
  const protest = store.createProtestLocal({
    id_kejadian: `KEJ-202-${suffix}`,
    kode_unras: `UNR-202-${suffix}`,
    tanggal: "2026-11-30",
    lokasi: "Monas",
    isu_tuntutan: "Async 202 Callback Test",
    status: "completed",
    status_sumber: "Belum Berlangsung",
    urgency: "high"
  });

  let capturedHeaders = null;
  const { server, url } = await startMockServer((req, res) => {
    capturedHeaders = req.headers;
    res.writeHead(202, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ accepted: true }));
  });

  const prevUrl = process.env.POWER_AUTOMATE_OUTBOUND_URL;
  process.env.POWER_AUTOMATE_OUTBOUND_URL = url;

  try {
    const enq = await enqueueOutboundSync(protest, { origin: "scc", route: "test-202" });
    assert.equal(enq.queued, true);
    const job = await claimPendingOutboundJob("test-worker-202");
    assert.ok(job);

    const procRes = await processOutboundJob(job);
    assert.equal(procRes.success, true);
    assert.equal(procRes.status, "accepted");
    assert.equal(procRes.http_status, 202);
    assert.equal(capturedHeaders["x-protest-id"], protest.id, "X-Protest-Id header must match job.protest_id");
    assert.equal(capturedHeaders["x-job-id"], job.id, "X-Job-Id header must match job.id");
    assert.equal(capturedHeaders["x-sync-key"], protest.kode_unras, "X-Sync-Key header must match kode_unras");
    assert.ok(capturedHeaders["x-correlation-id"], "X-Correlation-Id header must be present");

    const midJob = await getOutboundJobById(job.id);
    assert.equal(midJob.status, "processing", "HTTP 202 must keep job in processing");
    assert.ok(midJob.accepted_at, "HTTP 202 must record accepted_at");
    assert.equal(midJob.processed_at, null);

    const midProtest = store.getProtestByIdLocal(protest.id);
    assert.equal(midProtest.outbound_sync_status, "pending", "HTTP 202 must NOT mark outbound_sync_status as success");
    assert.equal(midProtest.status_sumber, "Belum Berlangsung", "HTTP 202 must NOT update status_sumber prematurely");

    // Now send valid callback
    const cbRes = await applyOutboundCallbackResult({
      job_id: job.id,
      protest_id: protest.id,
      kode_unras: protest.kode_unras,
      result: "success"
    });
    assert.equal(cbRes.ok, true);
    assert.equal(cbRes.job_status, "success");
    assert.equal(cbRes.status_sumber, "Selesai");

    const finalJob = await getOutboundJobById(job.id);
    assert.equal(finalJob.status, "success");
    assert.ok(finalJob.callback_received_at);
    assert.equal(finalJob.callback_result, "success");

    const finalProtest = store.getProtestByIdLocal(protest.id);
    assert.equal(finalProtest.outbound_sync_status, "success");
    assert.equal(finalProtest.status_sumber, "Selesai");

    // 4. Duplicate callback idempotency
    const dupRes = await applyOutboundCallbackResult({
      job_id: job.id,
      protest_id: protest.id,
      kode_unras: protest.kode_unras,
      result: "success"
    });
    assert.equal(dupRes.ok, true);
    assert.equal(dupRes.idempotent, true);
  } finally {
    server.close();
    if (prevUrl === undefined) delete process.env.POWER_AUTOMATE_OUTBOUND_URL;
    else process.env.POWER_AUTOMATE_OUTBOUND_URL = prevUrl;
    store.softDeleteProtest(protest.id);
  }
});

test("3 & 6. Callback API rejects invalid auth (401) and unknown job (404), and accepts valid secret", async () => {
  const prevSecret = process.env.UNRAS_OUTBOUND_CALLBACK_SECRET;
  process.env.UNRAS_OUTBOUND_CALLBACK_SECRET = "super-secret-callback-key";

  try {
    const unauthReq = new NextRequest("http://localhost/api/integrations/unras/outbound-callback", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer wrong-secret" },
      body: JSON.stringify({ job_id: "missing-job", protest_id: "p-1", result: "success" })
    });
    const unauthRes = await callbackPost(unauthReq);
    assert.equal(unauthRes.status, 401);

    const unknownReq = new NextRequest("http://localhost/api/integrations/unras/outbound-callback", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-callback-secret": "super-secret-callback-key" },
      body: JSON.stringify({ job_id: "nonexistent-job-999", protest_id: "p-1", result: "success" })
    });
    const unknownRes = await callbackPost(unknownReq);
    assert.equal(unknownRes.status, 404);
  } finally {
    if (prevSecret === undefined) delete process.env.UNRAS_OUTBOUND_CALLBACK_SECRET;
    else process.env.UNRAS_OUTBOUND_CALLBACK_SECRET = prevSecret;
  }
});

test("5 & 9. Stale/older job callback is ignored and cannot overwrite newer status_sumber", async () => {
  const store = getProtestStore();
  store.clearOutboundJobsLocal();
  const suffix = Date.now().toString().slice(-6);

  const protest = store.createProtestLocal({
    id_kejadian: `KEJ-ORD-${suffix}`,
    kode_unras: `UNR-ORD-${suffix}`,
    tanggal: "2026-11-30",
    lokasi: "DPR RI",
    isu_tuntutan: "Ordering Test",
    status: "scheduled",
    status_sumber: "Belum Berlangsung",
    urgency: "medium"
  });

  try {
    const enq1 = await enqueueOutboundSync(protest, { origin: "scc", route: "job1" });
    const job1 = enq1.job;
    store.updateOutboundJobLocal(job1.id, { status: "processing", accepted_at: new Date().toISOString() });

    // Newer edit changes status to completed and enqueues job2
    const updated = store.updateProtestLocal(protest.id, { status: "completed" });
    const enq2 = await enqueueOutboundSync(updated, { origin: "scc", route: "job2" });
    const job2 = enq2.job;
    store.updateOutboundJobLocal(job2.id, { status: "processing", accepted_at: new Date().toISOString() });

    // Job2 finishes first -> status_sumber becomes 'Selesai'
    const res2 = await applyOutboundCallbackResult({
      job_id: job2.id,
      protest_id: protest.id,
      result: "success"
    });
    assert.equal(res2.status_sumber, "Selesai");

    // Late callback for Job1 (SCHEDULED -> Belum Berlangsung) arrives
    const res1 = await applyOutboundCallbackResult({
      job_id: job1.id,
      protest_id: protest.id,
      result: "success"
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.stale_ignored, true);

    const finalProtest = store.getProtestByIdLocal(protest.id);
    assert.equal(finalProtest.status_sumber, "Selesai", "Older job callback must NEVER overwrite newer status_sumber");
    assert.equal(finalProtest.outbound_sync_status, "success");
  } finally {
    store.softDeleteProtest(protest.id);
  }
});

test("7 & 8. Excel failure callback marks failed; callback timeout (>5m) marks failed without auto-retry", async () => {
  const store = getProtestStore();
  store.clearOutboundJobsLocal();
  const suffix = Date.now().toString().slice(-6);

  const protest = store.createProtestLocal({
    id_kejadian: `KEJ-FAIL-${suffix}`,
    kode_unras: `UNR-FAIL-${suffix}`,
    tanggal: "2026-11-30",
    lokasi: "Bundaran HI",
    isu_tuntutan: "Failure & Timeout Test",
    status: "ongoing",
    status_sumber: "Belum Berlangsung",
    urgency: "high"
  });

  try {
    const enq1 = await enqueueOutboundSync(protest, { origin: "scc", route: "fail-cb" });
    store.updateOutboundJobLocal(enq1.job.id, { status: "processing", accepted_at: new Date().toISOString() });

    const failRes = await applyOutboundCallbackResult({
      job_id: enq1.job.id,
      protest_id: protest.id,
      result: "not_found",
      error: "Row missing in Table3"
    });
    assert.equal(failRes.ok, true);
    assert.equal(failRes.job_status, "failed");

    const pAfterFail = store.getProtestByIdLocal(protest.id);
    assert.equal(pAfterFail.outbound_sync_status, "failed");
    assert.equal(pAfterFail.status_sumber, "Belum Berlangsung");

    // Callback timeout recovery
    const enq2 = await enqueueOutboundSync(protest, { origin: "scc", route: "timeout-cb" });
    const oldTs = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    store.updateOutboundJobLocal(enq2.job.id, {
      status: "processing",
      accepted_at: oldTs,
      locked_at: oldTs
    });

    const resetCount = await resetStaleOutboundJobLocks(5 * 60 * 1000);
    assert.ok(resetCount >= 1);
    const timedOutJob = await getOutboundJobById(enq2.job.id);
    assert.equal(timedOutJob.status, "failed", "Accepted 202 job that timed out waiting for callback must become failed (never auto-retried)");
  } finally {
    store.softDeleteProtest(protest.id);
  }
});

test("10. Upstream HTTP 504 response halts automatic retry as ambiguous timeout", async () => {
  const store = getProtestStore();
  store.clearOutboundJobsLocal();
  const suffix = Date.now().toString().slice(-6);

  const protest = store.createProtestLocal({
    id_kejadian: `KEJ-504-${suffix}`,
    kode_unras: `UNR-504-${suffix}`,
    tanggal: "2026-11-30",
    lokasi: "Istana Merdeka",
    isu_tuntutan: "HTTP 504 Guard Test",
    status: "ongoing",
    urgency: "high"
  });

  const { server, url } = await startMockServer((req, res) => {
    res.writeHead(504, { "Content-Type": "text/plain" });
    res.end("Gateway Timeout");
  });

  const prevUrl = process.env.POWER_AUTOMATE_OUTBOUND_URL;
  process.env.POWER_AUTOMATE_OUTBOUND_URL = url;

  try {
    await enqueueOutboundSync(protest, { origin: "scc", route: "test-504" });
    const job = await claimPendingOutboundJob("test-worker-504");
    const procRes = await processOutboundJob(job);
    assert.equal(procRes.success, false);
    assert.equal(procRes.http_status, 504);

    const afterJob = await getOutboundJobById(job.id);
    assert.equal(afterJob.status, "failed", "HTTP 504 must mark job failed and block auto-retry");
    assert.equal(afterJob.next_retry_at, null);
  } finally {
    server.close();
    if (prevUrl === undefined) delete process.env.POWER_AUTOMATE_OUTBOUND_URL;
    else process.env.POWER_AUTOMATE_OUTBOUND_URL = prevUrl;
    store.softDeleteProtest(protest.id);
  }
});


test("11. Concurrent duplicate callbacks on same job: exactly ONE wins finalization", async () => {
  const store = getProtestStore();
  store.clearOutboundJobsLocal();
  const suffix = Date.now().toString().slice(-6);

  const protest = store.createProtestLocal({
    id_kejadian: `KEJ-RACE-${suffix}`,
    kode_unras: `UNR-RACE-${suffix}`,
    tanggal: "2026-11-30",
    lokasi: "Monas",
    isu_tuntutan: "Concurrent Callback Race Test",
    status: "completed",
    status_sumber: "Belum Berlangsung",
    urgency: "high"
  });

  try {
    const enq = await enqueueOutboundSync(protest, { origin: "scc", route: "race-cb" });
    store.updateOutboundJobLocal(enq.job.id, { status: "processing", accepted_at: new Date().toISOString() });

    const [r1, r2] = await Promise.all([
      applyOutboundCallbackResult({ job_id: enq.job.id, protest_id: protest.id, result: "success" }),
      applyOutboundCallbackResult({ job_id: enq.job.id, protest_id: protest.id, result: "success" })
    ]);

    const winners = [r1, r2].filter((r) => !r.idempotent);
    const idempotents = [r1, r2].filter((r) => r.idempotent);
    assert.equal(winners.length, 1, "Exactly one concurrent callback may win finalization");
    assert.equal(idempotents.length, 1, "Second concurrent callback must be idempotent");
  } finally {
    store.softDeleteProtest(protest.id);
  }
});

test("12. Late callback after job already failed is ignored (idempotent) and does not overwrite failed state", async () => {
  const store = getProtestStore();
  store.clearOutboundJobsLocal();
  const suffix = Date.now().toString().slice(-6);

  const protest = store.createProtestLocal({
    id_kejadian: `KEJ-LATE-${suffix}`,
    kode_unras: `UNR-LATE-${suffix}`,
    tanggal: "2026-11-30",
    lokasi: "DPR",
    isu_tuntutan: "Late Callback After Failed Test",
    status: "completed",
    status_sumber: "Belum Berlangsung",
    urgency: "medium"
  });

  try {
    const enq = await enqueueOutboundSync(protest, { origin: "scc", route: "late-cb" });
    const oldTs = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    store.updateOutboundJobLocal(enq.job.id, {
      status: "processing",
      accepted_at: oldTs,
      locked_at: oldTs
    });

    // Stale-lock cleanup marks it failed first
    await resetStaleOutboundJobLocks(5 * 60 * 1000);
    const afterTimeout = await getOutboundJobById(enq.job.id);
    assert.equal(afterTimeout.status, "failed");

    // Late success callback arrives after timeout failure
    const lateRes = await applyOutboundCallbackResult({
      job_id: enq.job.id,
      protest_id: protest.id,
      result: "success"
    });
    assert.equal(lateRes.ok, true);
    assert.equal(lateRes.idempotent, true);
    assert.equal(lateRes.job_status, "failed", "Late callback must not overwrite already-failed job");
  } finally {
    store.softDeleteProtest(protest.id);
  }
});

test("13. Supabase atomic conditional UPDATE enforces single-winner callback finalization", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-cb.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";
  safeTestEnv.setSupabaseDisabled(false);

  let jobState = {
    id: "00000000-0000-4000-8000-000000000777",
    protest_id: "00000000-0000-4000-8000-000000000888",
    kode_unras: "UNR-SUPA-777",
    id_kejadian: "KEJ-SUPA-777",
    payload: { id_unras: "UNR-SUPA-777", fields: { "STATUS KEJADIAN": "COMPLETED" } },
    status: "processing",
    attempts: 1,
    max_attempts: 5,
    last_error: null,
    correlation_id: "corr-777",
    created_at: "2026-11-30T00:00:00.000Z",
    updated_at: "2026-11-30T00:00:00.000Z",
    accepted_at: "2026-11-30T00:00:01.000Z",
    callback_received_at: null,
    callback_result: null
  };

  let patchUrls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (!u.startsWith("https://mock-cb.supabase.co/")) {
      throw new Error(`[SAFE LOCAL TEST GUARD] Unexpected host in Test 13 mock fetch: ${u}`);
    }
    const method = (init?.method || "GET").toUpperCase();
    if (u.includes("/rest/v1/unras_outbound_jobs") && method === "GET") {
      return new Response(JSON.stringify(jobState), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (u.includes("/rest/v1/unras_outbound_jobs") && method === "PATCH") {
      patchUrls.push(u);
      // Simulate PostgreSQL WHERE status = 'processing' AND callback_received_at IS NULL
      if (jobState.status === "processing" && jobState.callback_received_at === null) {
        const body = JSON.parse(String(init.body));
        jobState = { ...jobState, ...body };
        return new Response(JSON.stringify([{ id: jobState.id }]), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ id: jobState.protest_id }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  try {
    const [a, b] = await Promise.all([
      applyOutboundCallbackResult({ job_id: jobState.id, protest_id: jobState.protest_id, result: "success" }),
      applyOutboundCallbackResult({ job_id: jobState.id, protest_id: jobState.protest_id, result: "success" })
    ]);
    assert.ok(patchUrls.some((u) => u.includes("status=eq.processing") && u.includes("callback_received_at=is.null")));
    assert.equal([a, b].filter((r) => !r.idempotent).length, 1);
    assert.equal([a, b].filter((r) => r.idempotent).length, 1);
  } finally {
    safeTestEnv.restoreSafeFetch();
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});

test("14. Concurrent callback vs stale-lock cleanup race: exactly ONE wins finalization", async () => {
  const store = getProtestStore();
  store.clearOutboundJobsLocal();
  const suffix = Date.now().toString().slice(-6);

  const protest = store.createProtestLocal({
    id_kejadian: `KEJ-STALE-RACE-${suffix}`,
    kode_unras: `UNR-STALE-RACE-${suffix}`,
    tanggal: "2026-11-30",
    lokasi: "Monas",
    isu_tuntutan: "Callback vs Stale Cleanup Race",
    status: "completed",
    status_sumber: "Belum Berlangsung",
    urgency: "high"
  });

  try {
    const enq = await enqueueOutboundSync(protest, { origin: "scc", route: "stale-race" });
    const oldTs = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    store.updateOutboundJobLocal(enq.job.id, {
      status: "processing",
      accepted_at: oldTs,
      locked_at: oldTs
    });

    const [cbRes, resetCount] = await Promise.all([
      applyOutboundCallbackResult({
        job_id: enq.job.id,
        protest_id: protest.id,
        kode_unras: protest.kode_unras,
        result: "success"
      }),
      resetStaleOutboundJobLocks(5 * 60 * 1000)
    ]);

    const finalJob = await getOutboundJobById(enq.job.id);
    if (!cbRes.idempotent) {
      // Callback won: stale cleanup must NOT have timed it out
      assert.equal(resetCount, 0, "Stale cleanup must not reset a job finalized by callback");
      assert.equal(finalJob.status, "success");
      assert.equal(finalJob.callback_result, "success");
    } else {
      // Stale cleanup won: callback must be idempotent and job must stay failed
      assert.equal(resetCount, 1);
      assert.equal(finalJob.status, "failed");
      assert.equal(cbRes.job_status, "failed");
    }
  } finally {
    store.softDeleteProtest(protest.id);
  }
});

test("15. Safe Local Testing Guard isolates SQLite, disables Supabase, and blocks external HTTP", async () => {
  const store = getProtestStore();
  const operationalDb = path.resolve(process.cwd(), "data", "pantau-nusantara.sqlite");
  assert.notEqual(
    path.resolve(store.getDatabasePathForTest()),
    operationalDb,
    "Tests must never use operational data/pantau-nusantara.sqlite"
  );
  assert.equal(store.getDatabasePathForTest(), safeTestEnv.tempDbPath);

  await assert.rejects(
    () => globalThis.fetch("https://prod-123.westus.logic.azure.com/workflows/secret"),
    /SAFE LOCAL TEST GUARD/
  );
});
