import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { getProtestStore } = await import("../src/lib/protest-store.ts");

test("1. Empty date (0 protests) handles empty ID arrays safely", async () => {
  const store = getProtestStore();
  const res = await store.getDailySituationOverviewLocal("2098-01-01");
  assert.equal(res.total_events, 0);
  assert.equal(res.total_points, 0);
  assert.deepEqual(res.points, []);
  assert.equal(res.linked_cctv_count, 0);
});

test("2. Batch getDailySituationOverviewLocal matches N+1 per-protest output identically across multi-protest, multi-point, elements, observations, and camera links", async () => {
  const store = getProtestStore();
  const suffix = Date.now().toString().slice(-6);
  const testDate = `2097-05-15`;
  const user = { id: "op-2c", name: "Operator 2C", email: "op2c@scc.go.id", role: "operator" };

  // Protest A: 1 legacy protest with null optional metadata (no explicit points -> synthesized) + 1 camera link
  const pA = store.createProtestLocal(
    {
      id_kejadian: `KEJ-2C-A-${suffix}`,
      kode_unras: `UNR-2C-A-${suffix}`,
      tanggal: testDate,
      lokasi: "Lokasi Legacy Null Meta",
      isu_tuntutan: "Aksi Legacy Synthesis",
      provinsi: null,
      regional: null,
      organisasi_kelompok: null,
      status: "scheduled",
      urgency: "low"
    },
    user
  );

  // Protest B: 2 explicit points, multiple elements, chronological observations, and point-scoped camera links
  const pB = store.createProtestLocal(
    {
      id_kejadian: `KEJ-2C-B-${suffix}`,
      kode_unras: `UNR-2C-B-${suffix}`,
      tanggal: testDate,
      lokasi: "Kawasan Monas",
      isu_tuntutan: "Aksi Multi-Point Batching",
      provinsi: "DKI Jakarta",
      regional: "Kantor Pusat",
      status: "ongoing",
      urgency: "critical"
    },
    user
  );

  const pt1 = await store.createPoint({
    protest_id: pB.id,
    point_name: "Titik 1 Patung Kuda",
    status: "ongoing",
    urgency: "high"
  });
  const pt2 = await store.createPoint({
    protest_id: pB.id,
    point_name: "Titik 2 DPR",
    status: "monitoring",
    urgency: "medium"
  });

  const el1 = await store.createElement({ point_id: pt1.id, protest_id: pB.id, name: "Elemen Buruh" });
  const el2 = await store.createElement({ point_id: pt1.id, protest_id: pB.id, name: "Elemen Mahasiswa" });
  const el3 = await store.createElement({ point_id: pt2.id, protest_id: pB.id, name: "Elemen Warga" });

  // Chronological observations (out of insertion order to verify timestamp sorting)
  await store.addCrowdObservation({
    point_id: pt1.id,
    element_id: el1.id,
    element_name: el1.name,
    crowd_estimate: 500,
    observation_timestamp: "2097-05-15T03:00:00.000Z",
    verification_status: "verified"
  });
  await store.addCrowdObservation({
    point_id: pt1.id,
    element_id: el1.id,
    element_name: el1.name,
    crowd_estimate: 300,
    observation_timestamp: "2097-05-15T01:00:00.000Z",
    verification_status: "verified"
  });
  await store.addCrowdObservation({
    point_id: pt1.id,
    element_id: el2.id,
    element_name: el2.name,
    crowd_estimate: 200,
    observation_timestamp: "2097-05-15T02:00:00.000Z",
    verification_status: "unverified"
  });
  // el3 intentionally has 0 observations (missing/null observation state)

  store.linkCameraLocal({ protest_id: pA.id, camera_id: "cam-2c-a1" }, user);
  store.linkCameraLocal({ protest_id: pB.id, point_id: pt1.id, camera_id: "cam-2c-b1" }, user);
  store.linkCameraLocal({ protest_id: pB.id, point_id: pt2.id, camera_id: "cam-2c-b2" }, user);

  try {
    const batchOverview = await store.getDailySituationOverviewLocal(testDate);

    // Compute reference output using the original N+1 per-protest methods
    const refP1Points = await store.getPointsByProtestId(pA.id);
    const refP2Points = await store.getPointsByProtestId(pB.id);
    assert.equal(refP1Points.length, 0);
    assert.equal(refP2Points.length, 2);

    const refPt1 = refP2Points.find((pt) => pt.id === pt1.id);
    const batchPt1 = batchOverview.points.find((pt) => pt.id === pt1.id);
    assert.ok(refPt1 && batchPt1);

    assert.equal(batchPt1.current_crowd_total, refPt1.current_crowd_total);
    assert.equal(batchPt1.crowd_change_delta, refPt1.crowd_change_delta);
    assert.equal(batchPt1.crowd_trend, refPt1.crowd_trend);
    assert.equal(batchPt1.last_observation_at, refPt1.last_observation_at);
    assert.equal(batchPt1.elements?.length, refPt1.elements?.length);
    assert.equal(batchPt1.elements?.[0].latest_crowd, refPt1.elements?.[0].latest_crowd);
    assert.equal(batchPt1.elements?.[0].previous_crowd, refPt1.elements?.[0].previous_crowd);
    assert.equal(batchPt1.elements?.[0].crowd_delta, refPt1.elements?.[0].crowd_delta);
    assert.equal(batchPt1.linked_camera_count, 1);
    assert.equal(batchPt1.linked_cameras?.[0].camera_id, "cam-2c-b1");

    const batchPt2 = batchOverview.points.find((pt) => pt.id === pt2.id);
    assert.ok(batchPt2);
    assert.equal(batchPt2.current_crowd_total, 0);
    assert.equal(batchPt2.crowd_trend, "none");
    assert.equal(batchPt2.elements?.[0].id, el3.id);
    assert.equal(batchPt2.elements?.[0].latest_crowd, 0);
    assert.equal(batchPt2.linked_camera_count, 1);
    assert.equal(batchPt2.linked_cameras?.[0].camera_id, "cam-2c-b2");

    assert.equal(batchOverview.total_events, 2);
    assert.equal(batchOverview.total_points, 3);
    assert.equal(batchOverview.total_estimated_crowd, 700);
    assert.equal(batchOverview.linked_cctv_count, 3);
  } finally {
    store.softDeleteProtest(pA.id, user);
    store.softDeleteProtest(pB.id, user);
  }
});

test("3. Migration 015 and schema.sql index syntax and duplicate-index check", () => {
  const migrationPath = path.join(process.cwd(), "src/lib/db/migrations/015_add_unras_performance_indexes.sql");
  const schemaPath = path.join(process.cwd(), "src/lib/db/schema.sql");

  const migSql = fs.readFileSync(migrationPath, "utf8");
  const schemaSql = fs.readFileSync(schemaPath, "utf8");

  assert.ok(!/DROP\s+INDEX/i.test(migSql), "Migration 015 must never drop existing indexes");
  const migIndexes = Array.from(migSql.matchAll(/CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+(\w+)/gi)).map((m) => m[1]);
  assert.equal(migIndexes.length, 4, "Migration 015 must define exactly 4 additive composite indexes");
  assert.equal(new Set(migIndexes).size, 4, "Migration 015 must have no duplicate index names");

  const schemaIndexes = Array.from(schemaSql.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+(\w+)/gi)).map((m) => m[1]);
  assert.equal(new Set(schemaIndexes).size, schemaIndexes.length, "schema.sql must have no duplicate index names");
  for (const idx of migIndexes) {
    assert.ok(schemaIndexes.includes(idx), `schema.sql must include matching SQLite index ${idx}`);
  }
});

test("4. Route trace manifests exclude unneeded large files while preserving required route dependencies", () => {
  const nftDir = path.join(process.cwd(), ".next/server/app");
  if (!fs.existsSync(nftDir)) return;

  const camerasNft = path.join(nftDir, "api/cameras/route.js.nft.json");
  const statsNft = path.join(nftDir, "api/protests/stats/route.js.nft.json");
  const protestCamNft = path.join(nftDir, "api/protests/[id]/cameras/route.js.nft.json");
  const protestSyncNft = path.join(nftDir, "api/protests/[id]/sync-status/route.js.nft.json");

  if (fs.existsSync(camerasNft)) {
    const content = fs.readFileSync(camerasNft, "utf8");
    assert.ok(content.includes("cameras.json"), "/api/cameras must keep cameras.json");
    assert.ok(!content.includes("pantau-nusantara.sqlite"), "/api/cameras must exclude pantau-nusantara.sqlite");
  }
  if (fs.existsSync(statsNft)) {
    const content = fs.readFileSync(statsNft, "utf8");
    assert.ok(!content.includes("cameras.json"), "/api/protests/stats must exclude cameras.json");
    assert.ok(content.includes("pantau-nusantara.sqlite"), "/api/protests/stats must keep SQLite fallback");
  }
  if (fs.existsSync(protestSyncNft)) {
    const content = fs.readFileSync(protestSyncNft, "utf8");
    assert.ok(!content.includes("cameras.json"), "/api/protests/[id]/sync-status must exclude cameras.json");
    assert.ok(content.includes("pantau-nusantara.sqlite"), "/api/protests/[id]/sync-status must keep SQLite fallback");
  }
  if (fs.existsSync(protestCamNft)) {
    const content = fs.readFileSync(protestCamNft, "utf8");
    assert.ok(content.includes("cameras.json"), "/api/protests/[id]/cameras must keep cameras.json");
    assert.ok(content.includes("pantau-nusantara.sqlite"), "/api/protests/[id]/cameras must keep SQLite fallback");
  }
});
