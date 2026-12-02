import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { NextRequest } from "next/server";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";
import {
  EXPECTED_ALLIANCE_HEADERS,
  EXPECTED_ISSUE_HEADERS
} from "../src/lib/analytics-csv-parser.ts";
import {
  extractRecordStatusRaw,
  isEligibleAnalyticsStatus,
  normalizeAnalyticsStatus,
  validateEventStatusConsistency
} from "../src/lib/analytics-status.ts";
import { computeAnalyticsAggregation } from "../src/lib/analytics-service.ts";
import { buildTwelveMonthSeries, computeWavePeak } from "../src/lib/analytics-ui.ts";
import {
  handleAnalyticsInfographicsGet,
  handleAnalyticsPublicationActivatePost,
  handleAnalyticsPublishPost,
  handleAnalyticsValidatePost
} from "../src/lib/analytics-handlers.ts";

enableSafeLocalTestMode("analytics-status-eligibility");

const ADMIN_ID = "4ed20017-5def-47af-a524-73be2cf85ca5";

function openIsolatedDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scc-status-elig-"));
  const dbPath = path.join(tmpDir, "status-elig.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  const schemaSql = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/db/schema.sql"),
    "utf8"
  );
  db.exec(schemaSql);
  db.prepare(`INSERT INTO user_roles (user_id, role, is_active) VALUES (?, 'admin', 1)`).run(ADMIN_ID);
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

function makeFakeAdmin() {
  return {
    id: ADMIN_ID,
    email: "sccdlafbi@gmail.com",
    app_metadata: {},
    user_metadata: { name: "Admin SCC" },
    aud: "authenticated",
    created_at: new Date().toISOString()
  };
}

function makeAlliance(overrides = {}) {
  return {
    row_number: 1,
    id_unras: "UNR-1",
    kategori_aliansi: "Buruh",
    isu_yang_diangkat: "Upah",
    tuntutan: "Revisi UMP",
    jumlah_massa: 100,
    lokasi_unras_v2: "Jakarta",
    tahun: 2026,
    urutan_bulan: 6,
    bulan: "Juni",
    kategori_kejadian: "Unjuk Rasa",
    kp_kpw: "KP",
    regional: "Jawa",
    provinsi: "DKI Jakarta",
    lokasi: "Patung Kuda",
    tanggal_kejadian: "2026-06-10",
    tanggal_raw: "2026-06-10",
    realisasi: "Terealisasi",
    tujuan: "Kemenaker",
    raw_row: {},
    ...overrides
  };
}

function makeIssue(overrides = {}) {
  return {
    row_number: 1,
    id_detail_isu: "DET-1",
    id_unras: "UNR-1",
    urutan_tuntutan: 1,
    butir_tuntutan: "Naikkan UMP",
    kategori_isu: "Ketenagakerjaan",
    urutan_bulan: 6,
    bulan: "Juni",
    tahun: 2026,
    kp_kpw: "KP",
    regional: "Jawa",
    provinsi: "DKI Jakarta",
    lokasi: "Patung Kuda",
    tanggal_kejadian: "2026-06-10",
    tanggal_raw: "2026-06-10",
    realisasi: "Terealisasi",
    tujuan: "Kemenaker",
    kategori_aliansi: "Buruh",
    raw_row: {},
    ...overrides
  };
}

function csvRow(values) {
  return values.map((v) => String(v ?? "")).join(",");
}

function buildAllianceCsv(rows) {
  return [
    csvRow(EXPECTED_ALLIANCE_HEADERS),
    ...rows.map((r) =>
      csvRow(
        EXPECTED_ALLIANCE_HEADERS.map((h) => r[h] ?? "")
      )
    )
  ].join("\n");
}

function buildIssueCsv(rows) {
  return [
    csvRow(EXPECTED_ISSUE_HEADERS),
    ...rows.map((r) =>
      csvRow(
        EXPECTED_ISSUE_HEADERS.map((h) => r[h] ?? "")
      )
    )
  ].join("\n");
}

test("1-8. Status normalization & eligibility strictly permit only Terealisasi, Mediasi, Dialihkan, Audiensi", () => {
  // 1-4: Permitted statuses
  assert.equal(isEligibleAnalyticsStatus("Terealisasi"), true);
  assert.equal(isEligibleAnalyticsStatus("Mediasi"), true);
  assert.equal(isEligibleAnalyticsStatus("Dialihkan"), true);
  assert.equal(isEligibleAnalyticsStatus("Audiensi"), true);

  // 5: Other statuses & partial matches excluded (no fuzzy matching)
  assert.equal(isEligibleAnalyticsStatus("Batal"), false);
  assert.equal(isEligibleAnalyticsStatus("Ditunda"), false);
  assert.equal(isEligibleAnalyticsStatus("Rencana"), false);
  assert.equal(isEligibleAnalyticsStatus("Terealisasi Sebagian"), false);
  assert.equal(isEligibleAnalyticsStatus("Mediasi Lanjutan"), false);

  // 6: Case-insensitive
  assert.equal(isEligibleAnalyticsStatus("terealisasi"), true);
  assert.equal(isEligibleAnalyticsStatus("MEDIASI"), true);
  assert.equal(isEligibleAnalyticsStatus("dIaLiHkAn"), true);
  assert.equal(isEligibleAnalyticsStatus("AuDiEnSi"), true);
  assert.equal(normalizeAnalyticsStatus("terealisasi"), "Terealisasi");

  // 7: Whitespace normalization
  assert.equal(isEligibleAnalyticsStatus("  Terealisasi  "), true);
  assert.equal(isEligibleAnalyticsStatus("\tAudiensi\n"), true);
  assert.equal(normalizeAnalyticsStatus("  mediasi "), "Mediasi");

  // 8: Empty and null excluded
  assert.equal(isEligibleAnalyticsStatus(""), false);
  assert.equal(isEligibleAnalyticsStatus("   "), false);
  assert.equal(isEligibleAnalyticsStatus(null), false);
  assert.equal(isEligibleAnalyticsStatus(undefined), false);
  assert.equal(normalizeAnalyticsStatus("   "), null);

  // raw_row STATUS KEJADIAN preference
  assert.equal(
    extractRecordStatusRaw({ realisasi: "Batal", raw_row: { "STATUS KEJADIAN": "Mediasi" } }),
    "Mediasi"
  );
});

test("9-12. Excluded events never affect issue aggregation, monthly peaks, regional distributions, or distinct counts", () => {
  const allianceRows = [
    // Eligible (duplicate ID UNR-ELIG-1 -> counted once)
    makeAlliance({ row_number: 1, id_unras: "UNR-ELIG-1", realisasi: "  terealisasi ", kategori_aliansi: "Buruh", regional: "Jawa", urutan_bulan: 6, bulan: "Juni" }),
    makeAlliance({ row_number: 2, id_unras: "UNR-ELIG-1", realisasi: "Terealisasi", kategori_aliansi: "Mahasiswa", regional: "Jawa", urutan_bulan: 6, bulan: "Juni" }),
    makeAlliance({ row_number: 3, id_unras: "UNR-ELIG-2", realisasi: "Mediasi", kategori_aliansi: "Tani", regional: "Jawa", urutan_bulan: 5, bulan: "Mei" }),
    makeAlliance({ row_number: 4, id_unras: "UNR-ELIG-3", realisasi: "Dialihkan", kategori_aliansi: "Nelayan", regional: "Sumatera", urutan_bulan: 5, bulan: "Mei" }),
    makeAlliance({ row_number: 5, id_unras: "UNR-ELIG-4", realisasi: "Audiensi", kategori_aliansi: "Buruh", regional: "Jawa", urutan_bulan: 9, bulan: "September" }),
    // Excluded events (must NOT pollute peaks, issue counts, or regional distributions)
    makeAlliance({ row_number: 6, id_unras: "UNR-EXCL-BATAL", realisasi: "Batal", regional: "Kalimantan", urutan_bulan: 6, bulan: "Juni" }),
    makeAlliance({ row_number: 7, id_unras: "UNR-EXCL-BATAL2", realisasi: "Batal", regional: "Kalimantan", urutan_bulan: 6, bulan: "Juni" }),
    makeAlliance({ row_number: 8, id_unras: "UNR-EXCL-EMPTY", realisasi: null, regional: "Papua", urutan_bulan: 10, bulan: "Oktober" }),
    makeAlliance({ row_number: 9, id_unras: "UNR-EXCL-DITUNDA", realisasi: "Ditunda", regional: "Kalimantan", urutan_bulan: 10, bulan: "Oktober" })
  ];

  const issueRows = [
    makeIssue({ row_number: 1, id_detail_isu: "D1", id_unras: "UNR-ELIG-1", kategori_isu: "Upah", urutan_bulan: 6, bulan: "Juni" }),
    makeIssue({ row_number: 2, id_detail_isu: "D2", id_unras: "UNR-ELIG-1", kategori_isu: "Upah", urutan_bulan: 6, bulan: "Juni" }),
    // Issue rows pointing to excluded alliance events must be excluded from issue aggregation
    makeIssue({ row_number: 3, id_detail_isu: "D3", id_unras: "UNR-EXCL-BATAL", kategori_isu: "Isu Batal", urutan_bulan: 6, bulan: "Juni" }),
    makeIssue({ row_number: 4, id_detail_isu: "D4", id_unras: "UNR-EXCL-EMPTY", kategori_isu: "Isu Kosong", urutan_bulan: 10, bulan: "Oktober" })
  ];

  const agg = computeAnalyticsAggregation({ allianceRows, issueRows });

  // Duplicate ID UNRAS counted once: 4 distinct eligible events
  assert.equal(agg.totals.total_distinct_events, 4);
  assert.equal(agg.totals.total_alliance_rows, 5);
  assert.equal(agg.totals.total_issue_details, 2);

  // Excluded issues ("Isu Batal", "Isu Kosong") must NOT appear
  assert.deepEqual(
    agg.issue_distribution.map((i) => i.kategori_isu),
    ["Upah"]
  );
  assert.equal(agg.issue_distribution[0].detail_count, 2);
  assert.equal(agg.issue_distribution[0].unique_event_count, 1);

  // Excluded regions ("Kalimantan", "Papua") must NOT appear
  assert.deepEqual(
    agg.regional_distribution.map((r) => r.regional),
    ["Jawa", "Sumatera"]
  );

  // Monthly peaks reflect eligible events only: Mei=2 > Juni=1
  const series = buildTwelveMonthSeries(agg.monthly_events);
  const wave1 = computeWavePeak(series, [5, 6]);
  assert.equal(wave1.peakLabel, "Mei");
  assert.equal(wave1.eventCount, 2);

  // Data quality reporting exposes exact source/eligible/excluded counts
  assert.equal(agg.data_quality.total_source_records, 13);
  assert.equal(agg.data_quality.eligible_records, 7);
  assert.equal(agg.data_quality.excluded_records, 6);
  assert.equal(agg.data_quality.eligible_distinct_event_ids, 4);
  assert.equal(agg.data_quality.excluded_distinct_event_ids, 4);
  assert.deepEqual(agg.data_quality.excluded_by_status, {
    Batal: 2,
    "(Kosong)": 1,
    Ditunda: 1
  });
  assert.deepEqual(agg.data_quality.unmatched_in_issue, ["UNR-EXCL-BATAL", "UNR-EXCL-EMPTY"]);
  assert.deepEqual(agg.data_quality.unmatched_in_alliance, ["UNR-ELIG-2", "UNR-ELIG-3", "UNR-ELIG-4"]);
});

test("13-14. Status mapping mismatch blocks publication, and rollback restores original published dataset", async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    const deps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeFakeAdmin() },
      serviceDeps: { sqliteDb: db }
    };

    // 13: Conflicting status between aliansi.csv and isu.csv for same ID UNRAS
    const conflictCheck = validateEventStatusConsistency(
      [makeAlliance({ id_unras: "UNR-CONFLICT", realisasi: "Terealisasi" })],
      [makeIssue({ id_unras: "UNR-CONFLICT", realisasi: "Batal" })]
    );
    assert.equal(conflictCheck.ok, false);

    const conflictForm = new FormData();
    conflictForm.append(
      "aliansi",
      new File(
        [
          buildAllianceCsv([
            {
              "ID UNRAS": "UNR-CONFLICT",
              "KATEGORI ALIANSI": "Buruh",
              "Tahun": "2026",
              "Urutan Bulan": "6",
              "Bulan": "Juni",
              "Tanggal Kejadian": "2026-06-10",
              "Realisasi": "Terealisasi"
            }
          ])
        ],
        "aliansi.csv",
        { type: "text/csv" }
      )
    );
    conflictForm.append(
      "isu",
      new File(
        [
          buildIssueCsv([
            {
              "ID DETAIL ISU": "D-1",
              "ID UNRAS": "UNR-CONFLICT",
              "Kategori Isu": "Upah",
              "Tahun": "2026",
              "Urutan Bulan": "6",
              "Bulan": "Juni",
              "Tanggal Kejadian": "2026-06-10",
              "Realisasi": "Batal"
            }
          ])
        ],
        "isu.csv",
        { type: "text/csv" }
      )
    );

    const valConflict = await handleAnalyticsValidatePost(
      new NextRequest("http://localhost/api/analytics/import/validate", { method: "POST", body: conflictForm }),
      deps
    );
    const valConflictJson = await valConflict.json();
    const pubConflict = await handleAnalyticsPublishPost(
      new NextRequest("http://localhost/api/analytics/import/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          alliance_import_id: valConflictJson.alliance_import_id,
          issue_import_id: valConflictJson.issue_import_id
        })
      }),
      deps
    );
    assert.equal(pubConflict.status, 422);
    assert.equal((await pubConflict.json()).code, "STATUS_MAPPING_CONFLICT");

    // 14: Publish v1 (1 eligible + 1 excluded), then v2 (1 Mediasi), then rollback to v1
    const publishPair = async (allianceRows, issueRows) => {
      const fd = new FormData();
      fd.append("aliansi", new File([buildAllianceCsv(allianceRows)], "aliansi.csv", { type: "text/csv" }));
      fd.append("isu", new File([buildIssueCsv(issueRows)], "isu.csv", { type: "text/csv" }));
      const vr = await (await handleAnalyticsValidatePost(
        new NextRequest("http://localhost/api/analytics/import/validate", { method: "POST", body: fd }),
        deps
      )).json();
      const pr = await (await handleAnalyticsPublishPost(
        new NextRequest("http://localhost/api/analytics/import/publish", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ alliance_import_id: vr.alliance_import_id, issue_import_id: vr.issue_import_id })
        }),
        deps
      )).json();
      return pr.data;
    };

    const v1 = await publishPair(
      [
        { "ID UNRAS": "UNR-V1-OK", "KATEGORI ALIANSI": "Buruh", "Tahun": "2026", "Urutan Bulan": "6", "Bulan": "Juni", "Tanggal Kejadian": "2026-06-10", "ISO": "2026-06-10T09:00:00", "Realisasi": "Audiensi" },
        { "ID UNRAS": "UNR-V1-NO", "KATEGORI ALIANSI": "Buruh", "Tahun": "2026", "Urutan Bulan": "6", "Bulan": "Juni", "Tanggal Kejadian": "2026-06-11", "ISO": "2026-06-11T09:00:00", "Realisasi": "Batal" }
      ],
      [
        { "ID DETAIL ISU": "I1", "ID UNRAS": "UNR-V1-OK", "Kategori Isu": "Upah", "Tahun": "2026", "Urutan Bulan": "6", "Bulan": "Juni", "Tanggal Kejadian": "2026-06-10", "ISO": "2026-06-10T09:00:00", "Realisasi": "" }
      ]
    );
    assert.equal(v1.version_number, 1);

    const v2 = await publishPair(
      [
        { "ID UNRAS": "UNR-V2-A", "KATEGORI ALIANSI": "Mahasiswa", "Tahun": "2026", "Urutan Bulan": "9", "Bulan": "September", "Tanggal Kejadian": "2026-09-01", "ISO": "2026-09-01T09:00:00", "Realisasi": "Mediasi" },
        { "ID UNRAS": "UNR-V2-B", "KATEGORI ALIANSI": "Mahasiswa", "Tahun": "2026", "Urutan Bulan": "9", "Bulan": "September", "Tanggal Kejadian": "2026-09-02", "ISO": "2026-09-02T09:00:00", "Realisasi": "Dialihkan" }
      ],
      [
        { "ID DETAIL ISU": "I2", "ID UNRAS": "UNR-V2-A", "Kategori Isu": "Pendidikan", "Tahun": "2026", "Urutan Bulan": "9", "Bulan": "September", "Tanggal Kejadian": "2026-09-01", "ISO": "2026-09-01T09:00:00", "Realisasi": "Mediasi" }
      ]
    );
    assert.equal(v2.version_number, 2);

    // Rollback to v1
    const rbRes = await handleAnalyticsPublicationActivatePost(
      new NextRequest(`http://localhost/api/analytics/publications/${v1.publication_id}/activate`, { method: "POST" }),
      v1.publication_id,
      deps
    );
    assert.equal(rbRes.status, 200);

    const infoAfterRb = await (await handleAnalyticsInfographicsGet(
      new NextRequest("http://localhost/api/analytics/infographics"),
      deps
    )).json();
    assert.equal(infoAfterRb.data.publication.version_number, 1);
    assert.equal(infoAfterRb.data.infographics.totals.total_distinct_events, 1);
    assert.equal(infoAfterRb.data.infographics.data_quality.excluded_distinct_event_ids, 1);
  } finally {
    cleanup();
  }
});

