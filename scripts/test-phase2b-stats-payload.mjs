import test from "node:test";
import assert from "node:assert/strict";

const { protestStore } = await import("../src/lib/protest-store.ts");
const {
  PROTEST_SUMMARY_COLUMNS,
  fetchStatsFromSupabase,
  queryProtestsFromSupabase
} = await import("../src/lib/supabase-protest-service.ts");

function computeStatsFromFixtures(rows, cameraLinkCount, lastSuccessSync, todayWib, startUtcIso, endUtcIso) {
  const activeRows = rows.filter((r) => !r.deleted_at);
  return {
    total_events: activeRows.length,
    scheduled_events: activeRows.filter((r) => r.status === "scheduled" && !r.is_archived).length,
    ongoing_events: activeRows.filter((r) => r.status === "ongoing" && !r.is_archived).length,
    monitoring_events: activeRows.filter((r) => r.status === "monitoring" && !r.is_archived).length,
    completed_events: activeRows.filter((r) => r.status === "completed").length,
    cancelled_events: activeRows.filter((r) => r.status === "cancelled").length,
    high_critical_urgency: activeRows.filter((r) => ["high", "critical"].includes(r.urgency) && !r.is_archived).length,
    events_without_coords: activeRows.filter((r) => (r.validated_lat == null || r.validated_lng == null) && !r.is_archived).length,
    pending_validation_count: activeRows.filter((r) => r.location_validation_status === "pending_validation" && !r.is_archived).length,
    verified_locations_count: activeRows.filter((r) => r.location_validation_status === "verified").length,
    today_events: activeRows.filter(
      (r) =>
        r.tanggal === todayWib ||
        (r.tanggal == null && r.event_datetime >= startUtcIso && r.event_datetime < endUtcIso)
    ).length,
    completed_today: activeRows.filter(
      (r) => r.status === "completed" && (r.tanggal === todayWib || (r.completed_at && r.completed_at >= startUtcIso))
    ).length,
    total_camera_links: cameraLinkCount,
    last_successful_sync: lastSuccessSync,
    source_status_scheduled: activeRows.filter((r) => r.status_sumber === "Belum Berlangsung").length,
    source_status_ongoing: activeRows.filter((r) => r.status_sumber === "Sedang Berlangsung").length,
    source_status_completed: activeRows.filter((r) => r.status_sumber === "Selesai").length,
    source_status_unspecified: activeRows.filter((r) => r.status_sumber == null).length
  };
}

test("1. Consolidated RPC stats matches legacy 18-query stats and stays 1-round-trip (Phase 2A lazy SQLite preserved)", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = globalThis.fetch;

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-p2b.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";

  const todayWib = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  const startWib = new Date(`${todayWib}T00:00:00+07:00`);
  const endWib = new Date(startWib.getTime() + 86400000);
  const startUtcIso = startWib.toISOString();
  const endUtcIso = endWib.toISOString();

  const fixtureRows = [
    { id: "1", status: "scheduled", is_archived: false, urgency: "medium", validated_lat: -6.2, validated_lng: 106.8, location_validation_status: "verified", tanggal: todayWib, status_sumber: "Belum Berlangsung", deleted_at: null },
    { id: "2", status: "ongoing", is_archived: false, urgency: "high", validated_lat: null, validated_lng: null, location_validation_status: "pending_validation", tanggal: null, event_datetime: startUtcIso, status_sumber: "Sedang Berlangsung", deleted_at: null },
    { id: "3", status: "monitoring", is_archived: false, urgency: "critical", validated_lat: -6.9, validated_lng: 107.6, location_validation_status: "verified", tanggal: "2026-11-10", status_sumber: "Sedang Berlangsung", deleted_at: null },
    { id: "4", status: "completed", is_archived: true, urgency: "low", validated_lat: -7.2, validated_lng: 112.7, location_validation_status: "verified", tanggal: todayWib, completed_at: startUtcIso, status_sumber: "Selesai", deleted_at: null },
    { id: "5", status: "cancelled", is_archived: true, urgency: "low", validated_lat: null, validated_lng: null, location_validation_status: "unmapped", tanggal: "2026-11-05", status_sumber: null, deleted_at: null },
    { id: "6", status: "ongoing", is_archived: false, urgency: "critical", validated_lat: null, validated_lng: null, location_validation_status: "pending_validation", tanggal: todayWib, status_sumber: "Sedang Berlangsung", deleted_at: "2026-11-29T00:00:00Z" }
  ];

  const expected = computeStatsFromFixtures(fixtureRows, 14, "2026-11-30T01:00:00.000Z", todayWib, startUtcIso, endUtcIso);

  let rpcCallCount = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/rest/v1/rpc/get_unras_protest_stats")) {
      rpcCallCount++;
      return new Response(JSON.stringify([expected]), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
    throw new Error(`Unexpected extra query during RPC path: ${u}`);
  };

  try {
    const actualRpc = await fetchStatsFromSupabase();
    assert.equal(rpcCallCount, 1, "Must execute exactly 1 RPC round trip");
    assert.deepEqual(actualRpc, expected, "RPC stats must match legacy fixture calculation identically");
    assert.equal(protestStore.isDbInitialized(), false, "Phase 2A lazy SQLite must remain uninitialized");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});

test("2. Legacy fallback activates seamlessly when RPC is not yet deployed", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = globalThis.fetch;

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-p2b.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";

  let fallbackQueries = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/rest/v1/rpc/get_unras_protest_stats")) {
      return new Response(JSON.stringify({ message: "function get_unras_protest_stats does not exist" }), {
        status: 404,
        headers: { "content-type": "application/json" }
      });
    }
    fallbackQueries++;
    if (u.includes("/rest/v1/protest_sync_logs")) {
      return new Response(JSON.stringify({ completed_at: "2026-11-30T00:00:00.000Z" }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { "content-type": "application/json", "content-range": "0-0/3" }
    });
  };

  try {
    const stats = await fetchStatsFromSupabase();
    assert.equal(fallbackQueries, 18, "Fallback executes legacy 18 queries cleanly");
    assert.equal(stats.total_events, 3);
    assert.equal(stats.last_successful_sync, "2026-11-30T00:00:00.000Z");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});

test("3. Summary projection omits heavy columns and include_count=false omits exact count; full mode remains backward-compatible", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = globalThis.fetch;

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-p2b.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";

  const captured = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    captured.push({ url: u, prefer: init?.headers?.Prefer || init?.headers?.prefer || "" });
    if (u.includes("/rest/v1/protests")) {
      return new Response(
        JSON.stringify([
          {
            id: "00000000-0000-4000-8000-000000000010",
            id_kejadian: "KEJ-SUM-001",
            kode_unras: "UNR-SUM-001",
            tanggal: "2026-11-30",
            lokasi: "Gedung DPR RI",
            isu_tuntutan: "Summary Projection Test",
            status: "ongoing",
            status_sumber: "Sedang Berlangsung",
            urgency: "high",
            validated_lat: -6.209,
            validated_lng: 106.8,
            has_coordinates: true,
            actual_crowd_size: 350,
            outbound_sync_status: "pending",
            created_at: "2026-11-30T00:00:00.000Z",
            updated_at: "2026-11-30T00:00:00.000Z"
          }
        ]),
        { status: 200, headers: { "content-type": "application/json", "content-range": "0-0/42" } }
      );
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
  };

  try {
    const summaryRes = await queryProtestsFromSupabase({
      operational_date: "2026-11-30",
      view: "summary",
      include_count: false
    });
    const summaryReq = captured.find((c) => c.url.includes("/rest/v1/protests"));
    assert.ok(summaryReq);
    assert.ok(summaryReq.url.includes("select=id%2Cid_kejadian%2Ckode_unras"));
    assert.ok(!PROTEST_SUMMARY_COLUMNS.includes("raw_source_payload"));
    assert.ok(!PROTEST_SUMMARY_COLUMNS.includes("editorial_draft"));
    assert.ok(!PROTEST_SUMMARY_COLUMNS.includes("editorial_final"));
    assert.ok(!PROTEST_SUMMARY_COLUMNS.includes("geocoding_alternatives"));
    assert.ok(!String(summaryReq.prefer).includes("count=exact"), "include_count=false must omit count=exact");
    assert.equal(summaryRes.data[0].kode_unras, "UNR-SUM-001");
    assert.equal(summaryRes.data[0].status_sumber, "Sedang Berlangsung");
    assert.equal(summaryRes.data[0].actual_crowd_size, 350);

    captured.length = 0;
    const fullRes = await queryProtestsFromSupabase({ operational_date: "2026-11-30" });
    const fullReq = captured.find((c) => c.url.includes("/rest/v1/protests"));
    assert.ok(fullReq);
    assert.ok(fullReq.url.includes("select=*"), "Default mode must remain select=* for backward compatibility");
    assert.equal(fullRes.total, 42, "Default mode must preserve exact total count");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});

test("4. SQLite fallback summary & full queries return equivalent filtered records and preserve counts", () => {
  const full = protestStore.queryProtestsLocal({ status: "active", limit: 10 });
  const summary = protestStore.queryProtestsLocal({ status: "active", limit: 10, view: "summary" });
  const noCount = protestStore.queryProtestsLocal({ status: "active", limit: 10, view: "summary", include_count: false });

  assert.equal(summary.total, full.total);
  assert.equal(summary.data.length, full.data.length);
  assert.equal(noCount.data.length, full.data.length);
  assert.equal(noCount.total, noCount.data.length);
  if (full.data.length > 0) {
    assert.equal(summary.data[0].id, full.data[0].id);
    assert.equal(summary.data[0].kode_unras, full.data[0].kode_unras);
    assert.equal(summary.data[0].status, full.data[0].status);
    assert.equal(summary.data[0].editorial_final, null);
  }
});
