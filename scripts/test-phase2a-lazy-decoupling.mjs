import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// Spy on fs.readFileSync BEFORE importing stores to detect any eager schema.sql / cameras.json / koordinat.csv reads
let camerasJsonReadCount = 0;
let schemaSqlReadCount = 0;
const originalReadFileSync = fs.readFileSync.bind(fs);
fs.readFileSync = function patchedReadFileSync(filePath, ...rest) {
  const p = String(filePath);
  if (p.endsWith("cameras.json")) camerasJsonReadCount++;
  if (p.endsWith("schema.sql")) schemaSqlReadCount++;
  return originalReadFileSync(filePath, ...rest);
};

// Dynamic imports so the fs spy is active during module evaluation
const { protestStore } = await import("../src/lib/protest-store.ts");
const { biOfficeStore } = await import("../src/lib/bi-office-store.ts");

test("1 & 2. Importing protestStore and biOfficeStore does NOT initialize SQLite or read schema.sql/cameras.json", () => {
  assert.equal(protestStore.isDbInitialized(), false, "protestStore must not initialize SQLite on import");
  assert.equal(biOfficeStore.isDbInitialized(), false, "biOfficeStore must not initialize SQLite on import");
  assert.equal(schemaSqlReadCount, 0, "schema.sql must not be read on module import");
  assert.equal(camerasJsonReadCount, 0, "cameras.json must not be read on module import");
});

test("3 & 4. Supabase-configured queryProtests with empty camera links does NOT initialize SQLite or load cameras.json", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = globalThis.fetch;

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-project.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/rest/v1/protests")) {
      return new Response(
        JSON.stringify([
          {
            id: "00000000-0000-4000-8000-000000000001",
            id_kejadian: "KEJ-P2A-001",
            kode_unras: "UNR-P2A-001",
            tanggal: "2026-11-30",
            lokasi: "Monas Jakarta",
            isu_tuntutan: "Audit Phase 2A",
            status: "scheduled",
            urgency: "medium",
            status_sumber: "Belum Berlangsung",
            outbound_sync_status: "none",
            created_at: "2026-11-30T00:00:00.000Z",
            updated_at: "2026-11-30T00:00:00.000Z"
          }
        ]),
        { status: 200, headers: { "content-type": "application/json", "content-range": "0-0/1" } }
      );
    }
    if (u.includes("/rest/v1/protest_camera_links")) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  try {
    const res = await protestStore.queryProtests({ operational_date: "2026-11-30" });
    assert.equal(res.data.length, 1);
    assert.deepEqual(res.data[0].camera_links, []);
    assert.equal(protestStore.isDbInitialized(), false, "Supabase request must not initialize SQLite");
    assert.equal(camerasJsonReadCount, 0, "Empty camera links must not load cameras.json");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});

test("5. Linked camera metadata works without loading cameras.json when stored metadata is complete", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = globalThis.fetch;

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-project.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/rest/v1/protests")) {
      return new Response(
        JSON.stringify([
          {
            id: "00000000-0000-4000-8000-000000000002",
            id_kejadian: "KEJ-P2A-002",
            kode_unras: "UNR-P2A-002",
            tanggal: "2026-11-30",
            lokasi: "Bundaran HI",
            isu_tuntutan: "Linked Camera Metadata Check",
            status: "ongoing",
            urgency: "high",
            created_at: "2026-11-30T00:00:00.000Z",
            updated_at: "2026-11-30T00:00:00.000Z"
          }
        ]),
        { status: 200, headers: { "content-type": "application/json", "content-range": "0-0/1" } }
      );
    }
    if (u.includes("/rest/v1/protest_camera_links")) {
      return new Response(
        JSON.stringify([
          {
            id: "lnk-001",
            protest_id: "00000000-0000-4000-8000-000000000002",
            camera_id: "cam-stored-001",
            camera_name: "CCTV Bundaran HI",
            camera_stream_url: "https://stream.example.com/hi.m3u8",
            camera_protocol: "HLS",
            camera_status: "ONLINE",
            distance_meters: 120,
            linked_by_id: "op-1",
            linked_by_name: "Operator SCC",
            created_at: "2026-11-30T00:00:00.000Z"
          }
        ]),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
  };

  try {
    const res = await protestStore.queryProtests({ operational_date: "2026-11-30" });
    assert.equal(res.data[0].camera_links?.length, 1);
    assert.equal(res.data[0].camera_links?.[0].camera?.stream_url, "https://stream.example.com/hi.m3u8");
    assert.equal(camerasJsonReadCount, 0, "Stored camera metadata must avoid loading cameras.json");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});

test("6. Sync-status metadata lookup selects only 5 fields and does not load points or cameras.json", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = globalThis.fetch;

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-project.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";

  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    requestedUrls.push(u);
    return new Response(
      JSON.stringify({
        id: "00000000-0000-4000-8000-000000000003",
        kode_unras: "UNR-P2A-003",
        status_sumber: "Sedang Berlangsung",
        outbound_sync_status: "pending",
        last_outbound_synced_at: null
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  try {
    const meta = await protestStore.getProtestSyncMetadataById("00000000-0000-4000-8000-000000000003");
    assert.ok(meta);
    assert.equal(meta.kode_unras, "UNR-P2A-003");
    assert.equal(meta.outbound_sync_status, "pending");
    assert.equal(requestedUrls.length, 1, "Must execute exactly 1 Supabase query");
    assert.ok(requestedUrls[0].includes("select=id%2Ckode_unras%2Cstatus_sumber%2Coutbound_sync_status%2Clast_outbound_synced_at"));
    assert.equal(camerasJsonReadCount, 0);
    assert.equal(protestStore.isDbInitialized(), false);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});

test("7. Local SQLite fallback initializes lazily on demand and works for protestStore and biOfficeStore", async () => {
  const localRes = await protestStore.queryProtestsLocal({ limit: 5 });
  assert.equal(protestStore.isDbInitialized(), true, "protestStore must initialize SQLite when local fallback is called");
  assert.ok(Array.isArray(localRes.data));

  const offices = await biOfficeStore.getAllOffices();
  assert.equal(biOfficeStore.isDbInitialized(), true, "biOfficeStore must initialize SQLite when queried");
  assert.ok(offices.length > 0);
});
