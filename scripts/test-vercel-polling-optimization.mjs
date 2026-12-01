import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";

const safeTestEnv = enableSafeLocalTestMode("vercel-polling-optimization");

const {
  SYNC_STATUS_POLL_INTERVAL_MS,
  COMMAND_CENTER_POLL_INTERVAL_MS,
  CCTV_SNAPSHOT_POLL_INTERVAL_MS,
  MANUAL_SYNC_POLL_INTERVAL_MS,
  isTerminalSyncStatus,
  shouldPollSyncStatus,
  fetchSyncStatusDeduped,
  fetchProtestStatsCoalesced,
  resetPollerStateForTest
} = await import("../src/lib/sync-status-poller.ts");

test.after(() => {
  safeTestEnv.cleanup();
});

test("1. Polling interval constants match Phase 1-4 targets", () => {
  assert.equal(SYNC_STATUS_POLL_INTERVAL_MS, 8000);
  assert.equal(COMMAND_CENTER_POLL_INTERVAL_MS, 180000);
  assert.equal(CCTV_SNAPSHOT_POLL_INTERVAL_MS, 15000);
  assert.equal(MANUAL_SYNC_POLL_INTERVAL_MS, 5000);
});

test("2 & 4. Hidden-tab suspension and terminal job polling shutdown", () => {
  assert.equal(isTerminalSyncStatus("pending"), false);
  assert.equal(isTerminalSyncStatus("processing"), false);
  assert.equal(isTerminalSyncStatus("success"), true);
  assert.equal(isTerminalSyncStatus("failed"), true);
  assert.equal(isTerminalSyncStatus("none"), true);
  assert.equal(isTerminalSyncStatus(null), true);

  assert.equal(shouldPollSyncStatus("pending", "visible"), true);
  assert.equal(shouldPollSyncStatus("processing", "visible"), true);
  assert.equal(shouldPollSyncStatus("pending", "hidden"), false);
  assert.equal(shouldPollSyncStatus("processing", "hidden"), false);
  assert.equal(shouldPollSyncStatus("success", "visible"), false);
  assert.equal(shouldPollSyncStatus("failed", "visible"), false);
});

test("3. Sync-status polling deduplicates concurrent requests for the same protestId", async () => {
  resetPollerStateForTest();
  const prevFetch = globalThis.fetch;
  let fetchCalls = 0;
  let resolveFetch;

  globalThis.fetch = async (url) => {
    fetchCalls++;
    assert.equal(String(url), "/api/protests/evt-poll-1/sync-status");
    return await new Promise((resolve) => {
      resolveFetch = resolve;
    });
  };

  try {
    const p1 = fetchSyncStatusDeduped("evt-poll-1");
    const p2 = fetchSyncStatusDeduped("evt-poll-1");

    assert.equal(fetchCalls, 1, "Concurrent sync-status polls for same ID must share 1 fetch");

    resolveFetch(
      new Response(JSON.stringify({ success: true, data: { status: "processing" } }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.json.data.status, "processing");
    assert.equal(r2.json.data.status, "processing");
  } finally {
    safeTestEnv.restoreSafeFetch();
    globalThis.fetch = prevFetch;
    resetPollerStateForTest();
  }
});

test("5. Stats coalescing eliminates duplicate scc-protest-updated stats fetches while allowing forced refresh", async () => {
  resetPollerStateForTest();
  const prevFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = async (url) => {
    fetchCalls++;
    assert.equal(String(url), "/api/protests/stats");
    return new Response(JSON.stringify({ success: true, data: { total_events: fetchCalls } }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  try {
    const [a, b] = await Promise.all([fetchProtestStatsCoalesced(), fetchProtestStatsCoalesced()]);
    assert.equal(fetchCalls, 1, "Simultaneous stats calls must coalesce to 1 HTTP request");
    assert.equal(a.json.data.total_events, 1);
    assert.equal(b.json.data.total_events, 1);

    // Forced refresh bypasses coalescing cache window while still coalescing concurrent in-flight calls
    const [forcedA, forcedB] = await Promise.all([
      fetchProtestStatsCoalesced(true),
      fetchProtestStatsCoalesced(true)
    ]);
    assert.equal(fetchCalls, 2);
    assert.equal(forcedA.json.data.total_events, 2);
    assert.equal(forcedB.json.data.total_events, 2);
  } finally {
    safeTestEnv.restoreSafeFetch();
    globalThis.fetch = prevFetch;
    resetPollerStateForTest();
  }
});

test("6, 7 & 8. Component source verification for visibility, unmount cleanup, and no-duplicate polling", () => {
  const dash = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/protests/protest-dashboard.tsx"),
    "utf8"
  );
  const detail = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/protests/protest-detail-modal.tsx"),
    "utf8"
  );
  const syncModal = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/protests/protest-sync-modal.tsx"),
    "utf8"
  );
  const cmdCenter = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/command-center.tsx"),
    "utf8"
  );
  const player = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/cctv-player.tsx"),
    "utf8"
  );

  assert.ok(dash.includes("id !== selectedProtestId"), "Dashboard must exclude open DetailModal protestId");
  assert.ok(dash.includes("SYNC_STATUS_POLL_INTERVAL_MS"), "Dashboard must use 8s sync-status interval");
  assert.ok(dash.includes("MANUAL_SYNC_POLL_INTERVAL_MS"), "Dashboard must use 5s manual sync interval");
  assert.ok(detail.includes("SYNC_STATUS_POLL_INTERVAL_MS"), "DetailModal must use 8s sync-status interval");
  assert.ok(detail.includes("isTerminalSyncStatus"), "DetailModal must stop on terminal status");
  assert.ok(syncModal.includes("MANUAL_SYNC_POLL_INTERVAL_MS"), "SyncModal must use 5s manual sync interval");
  assert.ok(syncModal.includes("pollAbortRef"), "SyncModal must abort polling on unmount");
  assert.ok(cmdCenter.includes("COMMAND_CENTER_POLL_INTERVAL_MS"), "CommandCenter must use 180s interval");
  assert.ok(player.includes("CCTV_SNAPSHOT_POLL_INTERVAL_MS"), "CCTVPlayer must use 15s snapshot interval");
  assert.ok(player.includes("snapshotInFlightRef"), "CCTVPlayer must prevent overlapping snapshot requests");
});

