import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { NextRequest } from "next/server";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";
import {
  EXPECTED_ALLIANCE_HEADERS,
  EXPECTED_ISSUE_HEADERS
} from "../src/lib/analytics-csv-parser.ts";
import {
  handleAnalyticsInfographicsGet,
  handleAnalyticsPublicationActivatePost,
  handleAnalyticsPublicationsGet,
  handleAnalyticsPublishPost,
  handleAnalyticsValidatePost
} from "../src/lib/analytics-handlers.ts";

enableSafeLocalTestMode("analytics-api");

const ADMIN_ID = "4ed20017-5def-47af-a524-73be2cf85ca5";
const OP1_ID = "b0000000-0000-0000-0000-000000000002";
const OP2_ID = "b0000000-0000-0000-0000-000000000009";
const VIEWER_ID = "b0000000-0000-0000-0000-000000000003";

function openIsolatedDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scc-analytics-api-"));
  const dbPath = path.join(tmpDir, "analytics-api.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  const schemaSql = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/db/schema.sql"),
    "utf8"
  );
  db.exec(schemaSql);

  const insertRole = db.prepare(
    `INSERT INTO user_roles (user_id, role, is_active) VALUES (?, ?, 1)`
  );
  insertRole.run(ADMIN_ID, "admin");
  insertRole.run(OP1_ID, "operator");
  insertRole.run(OP2_ID, "operator");
  insertRole.run(VIEWER_ID, "viewer");

  return {
    db,
    cleanup() {
      try {
        db.close();
      } catch {}
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  };
}

function makeFakeUser(id, email, name) {
  return {
    id,
    email,
    app_metadata: {},
    user_metadata: { name },
    aud: "authenticated",
    created_at: new Date().toISOString()
  };
}

function csvRow(values) {
  return values
    .map((v) => {
      const s = String(v ?? "");
      return s.includes(",") || s.includes('"') || s.includes("\n")
        ? `"${s.replaceAll('"', '""')}"`
        : s;
    })
    .join(",");
}

function makeAllianceRow(overrides = {}) {
  const map = {
    "ID UNRAS": "UNR-001",
    "KATEGORI ALIANSI": "Buruh",
    "ISU YANG DIANGKAT": "Kenaikan UMP",
    "Tuntutan": "Revisi UMP 2026",
    "Jumlah Massa": "250",
    "lokasi_unras_v2": "Jakarta Pusat",
    "Tahun": "2026",
    "Urutan Bulan": "12",
    "Bulan": "Desember",
    "Kategori Kejadian": "Unjuk Rasa",
    "KP/KPw": "KP",
    "Regional": "Jawa",
    "Provinsi": "DKI Jakarta",
    "Lokasi": "Patung Kuda",
    "Tanggal Kejadian": "2026-12-10",
    "ISO": "2026-12-10T09:00:00",
    "Realisasi": "Terealisasi",
    "Tujuan": "Kementerian Ketenagakerjaan",
    ...overrides
  };
  return EXPECTED_ALLIANCE_HEADERS.map((h) => map[h] ?? "");
}

function makeIssueRow(overrides = {}) {
  const map = {
    "ID DETAIL ISU": "ISU-001",
    "ID UNRAS": "UNR-001",
    "Urutan Tuntutan": "1",
    "Butir Tuntutan": "Naikkan UMP",
    "Kategori Isu": "Ketenagakerjaan",
    "Urutan Bulan": "12",
    "Bulan": "Desember",
    "Tahun": "2026",
    "KP/KPw": "KP",
    "Regional": "Jawa",
    "Provinsi": "DKI Jakarta",
    "Lokasi": "Patung Kuda",
    "Tanggal Kejadian": "2026-12-10",
    "ISO": "2026-12-10T09:00:00",
    "Realisasi": "Terealisasi",
    "Tujuan": "Kementerian Ketenagakerjaan",
    "Kategori Aliansi": "Buruh",
    ...overrides
  };
  return EXPECTED_ISSUE_HEADERS.map((h) => map[h] ?? "");
}

function buildCsv(headers, rows) {
  return [csvRow(headers), ...rows.map((r) => csvRow(r))].join("\n");
}

function makeMultipartRequest(url, files) {
  const form = new FormData();
  for (const [field, fileSpec] of Object.entries(files)) {
    if (fileSpec) {
      form.append(
        field,
        new File([fileSpec.content], fileSpec.name, { type: "text/csv" })
      );
    }
  }
  return new NextRequest(url, { method: "POST", body: form });
}

test("1. Validate rejects missing CSV, invalid headers, and viewer role; accepts Windows-1252 and reports invalid dates & unmatched IDs", async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    const opDeps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeFakeUser(OP1_ID, "op1@scc.go.id", "Op 1") },
      serviceDeps: { sqliteDb: db }
    };
    const viewerDeps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeFakeUser(VIEWER_ID, "v@scc.go.id", "Viewer") },
      serviceDeps: { sqliteDb: db }
    };

    // Viewer denied
    const viewerRes = await handleAnalyticsValidatePost(
      makeMultipartRequest("http://localhost/api/analytics/import/validate", {
        aliansi: { name: "aliansi.csv", content: Buffer.from("a") },
        isu: { name: "isu.csv", content: Buffer.from("b") }
      }),
      viewerDeps
    );
    assert.equal(viewerRes.status, 403);

    // Missing CSV file
    const missingRes = await handleAnalyticsValidatePost(
      makeMultipartRequest("http://localhost/api/analytics/import/validate", {
        aliansi: { name: "aliansi.csv", content: Buffer.from("a") }
      }),
      opDeps
    );
    assert.equal(missingRes.status, 400);
    assert.equal((await missingRes.json()).code, "MISSING_FILES");

    // Invalid headers
    const badHdrRes = await handleAnalyticsValidatePost(
      makeMultipartRequest("http://localhost/api/analytics/import/validate", {
        aliansi: { name: "aliansi.csv", content: Buffer.from("SALAH_KOLOM\n1") },
        isu: { name: "isu.csv", content: Buffer.from(buildCsv(EXPECTED_ISSUE_HEADERS, [makeIssueRow()])) }
      }),
      opDeps
    );
    assert.equal(badHdrRes.status, 422);
    assert.equal((await badHdrRes.json()).code, "VALIDATION_FAILED");

    // Valid Windows-1252 with invalid date warning, duplicate ID UNRAS, mismatched IDs, and December records
    const allianceCsv = buildCsv(EXPECTED_ALLIANCE_HEADERS, [
      makeAllianceRow({ "ID UNRAS": "UNR-100", "KATEGORI ALIANSI": "Buruh", "Tanggal Kejadian": "2026-12-10", "ISO": "2026-12-10T09:00:00" }),
      makeAllianceRow({ "ID UNRAS": "UNR-100", "KATEGORI ALIANSI": "Mahasiswa", "Tanggal Kejadian": "2026-02-31", "ISO": "2026-02-31T09:00:00" }),
      makeAllianceRow({ "ID UNRAS": "UNR-ONLY-A", "KATEGORI ALIANSI": "Nelayan", "Tanggal Kejadian": "2026-12-11", "ISO": "2026-12-11T09:00:00" })
    ]);
    const issueCsv = buildCsv(EXPECTED_ISSUE_HEADERS, [
      makeIssueRow({ "ID DETAIL ISU": "D-1", "ID UNRAS": "UNR-100", "Kategori Isu": "Upah" }),
      makeIssueRow({ "ID DETAIL ISU": "D-2", "ID UNRAS": "UNR-100", "Kategori Isu": "Upah" }),
      makeIssueRow({ "ID DETAIL ISU": "D-3", "ID UNRAS": "UNR-ONLY-I", "Kategori Isu": "Agraria" })
    ]);

    const win1252Alliance = Buffer.concat([
      Buffer.from(allianceCsv, "latin1")
    ]);

    const validRes = await handleAnalyticsValidatePost(
      makeMultipartRequest("http://localhost/api/analytics/import/validate", {
        aliansi: { name: "aliansi.csv", content: win1252Alliance },
        isu: { name: "isu.csv", content: Buffer.from(issueCsv, "utf8") }
      }),
      opDeps
    );
    assert.equal(validRes.status, 200);
    const validJson = await validRes.json();
    assert.equal(validJson.staged, true);
    assert.ok(validJson.alliance_import_id);
    assert.ok(validJson.issue_import_id);
    assert.equal(validJson.alliance_summary.file_sha256.length, 64);
    assert.ok(validJson.warnings.some((w) => w.code === "INVALID_DATE"));
    assert.deepEqual(validJson.relationship.unmatched_in_issue, ["UNR-ONLY-I"]);
    assert.deepEqual(validJson.relationship.unmatched_in_alliance, ["UNR-ONLY-A"]);

    // Must NOT publish automatically on upload
    const pubCount = db.prepare(`SELECT COUNT(*) AS c FROM analytics_publications`).get().c;
    assert.equal(pubCount, 0);
  } finally {
    cleanup();
  }
});

test("2. Publish & Infographics: operator publishes, viewer reads aggregations (December, distinct events vs issue details, unmatched), expired & duplicate staging rejected", async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    const op1Deps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeFakeUser(OP1_ID, "op1@scc.go.id", "Op 1") },
      serviceDeps: { sqliteDb: db }
    };
    const op2Deps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeFakeUser(OP2_ID, "op2@scc.go.id", "Op 2") },
      serviceDeps: { sqliteDb: db }
    };
    const viewerDeps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeFakeUser(VIEWER_ID, "v@scc.go.id", "Viewer") },
      serviceDeps: { sqliteDb: db }
    };

    const allianceCsv = buildCsv(EXPECTED_ALLIANCE_HEADERS, [
      makeAllianceRow({ "ID UNRAS": "UNR-100", "KATEGORI ALIANSI": "Buruh", "Tanggal Kejadian": "2026-12-10" }),
      makeAllianceRow({ "ID UNRAS": "UNR-100", "KATEGORI ALIANSI": "Mahasiswa", "Tanggal Kejadian": "2026-12-10" }),
      makeAllianceRow({ "ID UNRAS": "UNR-ONLY-A", "KATEGORI ALIANSI": "Nelayan", "Tanggal Kejadian": "2026-12-11" })
    ]);
    const issueCsv = buildCsv(EXPECTED_ISSUE_HEADERS, [
      makeIssueRow({ "ID DETAIL ISU": "D-1", "ID UNRAS": "UNR-100", "Kategori Isu": "Upah" }),
      makeIssueRow({ "ID DETAIL ISU": "D-2", "ID UNRAS": "UNR-100", "Kategori Isu": "Upah" }),
      makeIssueRow({ "ID DETAIL ISU": "D-3", "ID UNRAS": "UNR-ONLY-I", "Kategori Isu": "Agraria" })
    ]);

    const valRes = await handleAnalyticsValidatePost(
      makeMultipartRequest("http://localhost/api/analytics/import/validate", {
        aliansi: { name: "aliansi.csv", content: Buffer.from(allianceCsv, "utf8") },
        isu: { name: "isu.csv", content: Buffer.from(issueCsv, "utf8") }
      }),
      op1Deps
    );
    const valJson = await valRes.json();

    // Viewer denied from publishing
    const viewerPubRes = await handleAnalyticsPublishPost(
      new NextRequest("http://localhost/api/analytics/import/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          alliance_import_id: valJson.alliance_import_id,
          issue_import_id: valJson.issue_import_id
        })
      }),
      viewerDeps
    );
    assert.equal(viewerPubRes.status, 403);

    // Different operator denied from publishing someone else's staging
    const op2PubRes = await handleAnalyticsPublishPost(
      new NextRequest("http://localhost/api/analytics/import/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          alliance_import_id: valJson.alliance_import_id,
          issue_import_id: valJson.issue_import_id
        })
      }),
      op2Deps
    );
    assert.equal(op2PubRes.status, 403);

    // Operator 1 publishes successfully
    const pubRes = await handleAnalyticsPublishPost(
      new NextRequest("http://localhost/api/analytics/import/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          alliance_import_id: valJson.alliance_import_id,
          issue_import_id: valJson.issue_import_id
        })
      }),
      op1Deps
    );
    assert.equal(pubRes.status, 201);
    const pubJson = await pubRes.json();
    assert.equal(pubJson.data.version_number, 1);

    // Duplicate publish rejected (409)
    const dupPubRes = await handleAnalyticsPublishPost(
      new NextRequest("http://localhost/api/analytics/import/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          alliance_import_id: valJson.alliance_import_id,
          issue_import_id: valJson.issue_import_id
        })
      }),
      op1Deps
    );
    assert.equal(dupPubRes.status, 409);

    // Viewer reads infographics
    const infoRes = await handleAnalyticsInfographicsGet(
      new NextRequest("http://localhost/api/analytics/infographics"),
      viewerDeps
    );
    assert.equal(infoRes.status, 200);
    const infoJson = await infoRes.json();
    const g = infoJson.data.infographics;
    assert.equal(g.totals.total_distinct_events, 2); // UNR-100 & UNR-ONLY-A
    assert.equal(g.totals.total_alliance_rows, 3);
    assert.equal(g.totals.total_issue_details, 2); // D-3 (UNR-ONLY-I) excluded: no eligible alliance event
    assert.equal(g.monthly_events[0].urutan_bulan, 12);
    assert.equal(g.monthly_events[0].distinct_events, 2);
    const upahIssue = g.issue_distribution.find((i) => i.kategori_isu === "Upah");
    assert.equal(upahIssue.detail_count, 2);
    assert.equal(upahIssue.unique_event_count, 1);
    assert.deepEqual(g.data_quality.unmatched_in_issue, ["UNR-ONLY-I"]);
    assert.deepEqual(g.data_quality.unmatched_in_alliance, ["UNR-ONLY-A"]);

    // Expired staging rejected (410)
    const pastIso = new Date(Date.now() - 3600_000).toISOString();
    const expA = crypto.randomUUID();
    const expI = crypto.randomUUID();
    for (const [id, t] of [[expA, "alliance"], [expI, "issue"]]) {
      db.prepare(
        `INSERT INTO analytics_imports (
          id, dataset_type, file_name, file_size_bytes, encoding_detected, file_sha256,
          row_count, unique_id_unras_count, validation_summary, status, expires_at,
          uploaded_by_id, uploaded_by_name, uploaded_by_role
        ) VALUES (?, ?, ?, 100, 'utf-8', 'abc', 1, 1, '{}', 'staged', ?, ?, 'Op 1', 'operator')`
      ).run(id, t, `${t}.csv`, pastIso, OP1_ID);
    }
    const expRes = await handleAnalyticsPublishPost(
      new NextRequest("http://localhost/api/analytics/import/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ alliance_import_id: expA, issue_import_id: expI })
      }),
      op1Deps
    );
    assert.equal(expRes.status, 410);
  } finally {
    cleanup();
  }
});

test("3. Rollback & Atomic failure: admin-only rollback preserves history; non-admin denied; atomic failure keeps active publication", async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    const adminDeps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeFakeUser(ADMIN_ID, "sccdlafbi@gmail.com", "Admin") },
      serviceDeps: { sqliteDb: db }
    };
    const opDeps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeFakeUser(OP1_ID, "op1@scc.go.id", "Op 1") },
      serviceDeps: { sqliteDb: db }
    };
    const viewerDeps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeFakeUser(VIEWER_ID, "v@scc.go.id", "Viewer") },
      serviceDeps: { sqliteDb: db }
    };

    const publishVersion = async (idUnras) => {
      const valRes = await handleAnalyticsValidatePost(
        makeMultipartRequest("http://localhost/api/analytics/import/validate", {
          aliansi: { name: "aliansi.csv", content: Buffer.from(buildCsv(EXPECTED_ALLIANCE_HEADERS, [makeAllianceRow({ "ID UNRAS": idUnras })]), "utf8") },
          isu: { name: "isu.csv", content: Buffer.from(buildCsv(EXPECTED_ISSUE_HEADERS, [makeIssueRow({ "ID UNRAS": idUnras })]), "utf8") }
        }),
        adminDeps
      );
      const valJson = await valRes.json();
      const pubRes = await handleAnalyticsPublishPost(
        new NextRequest("http://localhost/api/analytics/import/publish", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            alliance_import_id: valJson.alliance_import_id,
            issue_import_id: valJson.issue_import_id
          })
        }),
        adminDeps
      );
      return (await pubRes.json()).data;
    };

    const v1 = await publishVersion("UNR-V1");
    const v2 = await publishVersion("UNR-V2");
    assert.equal(v1.version_number, 1);
    assert.equal(v2.version_number, 2);

    // Non-admin denied from rollback
    const opRollback = await handleAnalyticsPublicationActivatePost(
      new NextRequest(`http://localhost/api/analytics/publications/${v1.publication_id}/activate`, { method: "POST" }),
      v1.publication_id,
      opDeps
    );
    assert.equal(opRollback.status, 403);

    // Admin rolls back to v1
    const adminRollback = await handleAnalyticsPublicationActivatePost(
      new NextRequest(`http://localhost/api/analytics/publications/${v1.publication_id}/activate`, { method: "POST" }),
      v1.publication_id,
      adminDeps
    );
    assert.equal(adminRollback.status, 200);
    const rbJson = await adminRollback.json();
    assert.equal(rbJson.data.activated_by_id, ADMIN_ID);
    assert.equal(rbJson.data.version_number, 1);

    // Viewer lists publications -> both v1 (active) and v2 (inactive) preserved
    const histRes = await handleAnalyticsPublicationsGet(
      new NextRequest("http://localhost/api/analytics/publications?page=1&limit=10"),
      viewerDeps
    );
    assert.equal(histRes.status, 200);
    const histJson = await histRes.json();
    assert.equal(histJson.data.total, 2);
    assert.equal(histJson.data.publications.find((p) => p.version_number === 1).is_active, true);
    assert.equal(histJson.data.publications.find((p) => p.version_number === 2).is_active, false);

    // Atomic failure simulation: invalid publication_id / missing staged records leaves v1 active
    const failPub = await handleAnalyticsPublishPost(
      new NextRequest("http://localhost/api/analytics/import/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          alliance_import_id: crypto.randomUUID(),
          issue_import_id: crypto.randomUUID()
        })
      }),
      adminDeps
    );
    assert.equal(failPub.status, 404);
    const activeRow = db.prepare(`SELECT id FROM analytics_publications WHERE is_active = 1`).get();
    assert.equal(activeRow.id, v1.publication_id);
  } finally {
    cleanup();
  }
});

