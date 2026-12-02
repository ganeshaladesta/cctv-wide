import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";
import {
  EXPECTED_ALLIANCE_HEADERS,
  EXPECTED_ISSUE_HEADERS,
  decodeCsvBuffer,
  parseRfc4180Csv,
  validateAnalyticsCsvPair
} from "../src/lib/analytics-csv-parser.ts";
import {
  ANALYTICS_STAGING_BATCH_SIZE,
  cleanupExpiredAnalyticsStaging,
  stageAnalyticsCsvPair
} from "../src/lib/analytics-staging.ts";

enableSafeLocalTestMode("analytics-csv-staging");

const TEST_USER = {
  id: "a0000000-0000-0000-0000-000000000002",
  name: "Analytics Operator",
  role: "admin"
};

function openIsolatedAnalyticsDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scc-analytics-staging-"));
  const dbPath = path.join(tmpDir, "analytics.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  const schemaSql = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/db/schema.sql"),
    "utf8"
  );
  db.exec(schemaSql);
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

function csvRow(values, delimiter = ",") {
  return values
    .map((value) => {
      const s = String(value ?? "");
      if (s.includes(delimiter) || s.includes('"') || s.includes("\n") || s.includes("\r")) {
        return `"${s.replaceAll('"', '""')}"`;
      }
      return s;
    })
    .join(delimiter);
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
    "Urutan Bulan": "3",
    "Bulan": "Maret",
    "Kategori Kejadian": "Unjuk Rasa",
    "KP/KPw": "KP",
    "Regional": "Jawa",
    "Provinsi": "DKI Jakarta",
    "Lokasi": "Patung Kuda",
    "Tanggal Kejadian": "2026-03-15",
    "ISO": "2026-03-15T09:00:00",
    "Realisasi": "Terlaksana",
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
    "Butir Tuntutan": "Naikkan UMP sebesar 10%",
    "Kategori Isu": "Ketenagakerjaan",
    "Urutan Bulan": "3",
    "Bulan": "Maret",
    "Tahun": "2026",
    "KP/KPw": "KP",
    "Regional": "Jawa",
    "Provinsi": "DKI Jakarta",
    "Lokasi": "Patung Kuda",
    "Tanggal Kejadian": "2026-03-15",
    "ISO": "2026-03-15T09:00:00",
    "Realisasi": "Terlaksana",
    "Tujuan": "Kementerian Ketenagakerjaan",
    "Kategori Aliansi": "Buruh",
    ...overrides
  };
  return EXPECTED_ISSUE_HEADERS.map((h) => map[h] ?? "");
}

function buildCsv(headers, rows, delimiter = ",") {
  return [csvRow(headers, delimiter), ...rows.map((r) => csvRow(r, delimiter))].join("\n");
}

test("decodes UTF-8, UTF-8 BOM, and Windows-1252 accurately", () => {
  const utf8Text = "ID UNRAS,Lokasi\nUNR-1,Jakarta";
  const utf8Res = decodeCsvBuffer(Buffer.from(utf8Text, "utf8"));
  assert.equal(utf8Res.encoding, "utf-8");
  assert.equal(utf8Res.text, utf8Text);

  const bomBytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(utf8Text, "utf8")]);
  const bomRes = decodeCsvBuffer(bomBytes);
  assert.equal(bomRes.encoding, "utf-8-bom");
  assert.equal(bomRes.text, utf8Text);

  // Windows-1252 0x93 / 0x94 smart quotes & 0xE9 (é) are invalid UTF-8
  const win1252Bytes = Buffer.from([
    ...Buffer.from("ID UNRAS,Lokasi\nUNR-2,", "ascii"),
    0x93,
    ...Buffer.from("Caf", "ascii"),
    0xe9,
    0x94
  ]);
  const winRes = decodeCsvBuffer(win1252Bytes);
  assert.equal(winRes.encoding, "windows-1252");
  assert.ok(winRes.text.includes("Café"));
});

test("parses comma, semicolon, and RFC 4180 multiline quoted fields with escaped quotes", () => {
  const semiCsv = buildCsv(
    EXPECTED_ALLIANCE_HEADERS,
    [
      makeAllianceRow({
        "ID UNRAS": "UNR-SEMI-1",
        "Tuntutan": 'Baris 1;\nBaris 2 "Khusus", dengan koma'
      })
    ],
    ";"
  );
  const parsedSemi = parseRfc4180Csv(semiCsv);
  assert.equal(parsedSemi.delimiter, ";");
  assert.equal(parsedSemi.rows.length, 1);
  assert.equal(parsedSemi.rows[0].rawRow["Tuntutan"], 'Baris 1;\nBaris 2 "Khusus", dengan koma');

  const commaCsv = buildCsv(
    EXPECTED_ISSUE_HEADERS,
    [
      makeIssueRow({
        "ID UNRAS": "UNR-COMMA-1",
        "Butir Tuntutan": 'Poin A,\nPoin B "Penting"'
      })
    ],
    ","
  );
  const parsedComma = parseRfc4180Csv(commaCsv);
  assert.equal(parsedComma.delimiter, ",");
  assert.equal(parsedComma.rows.length, 1);
  assert.equal(parsedComma.rows[0].rawRow["Butir Tuntutan"], 'Poin A,\nPoin B "Penting"');
});

test("handles duplicate IDs, multiple alliance rows, multiple issue details, and unmatched IDs in both directions", () => {
  const allianceCsv = buildCsv(EXPECTED_ALLIANCE_HEADERS, [
    makeAllianceRow({ "ID UNRAS": "UNR-MULTI", "KATEGORI ALIANSI": "Buruh" }),
    makeAllianceRow({ "ID UNRAS": "UNR-MULTI", "KATEGORI ALIANSI": "Mahasiswa" }),
    makeAllianceRow({ "ID UNRAS": "UNR-ONLY-ALLIANCE", "KATEGORI ALIANSI": "Nelayan" })
  ]);

  const issueCsv = buildCsv(EXPECTED_ISSUE_HEADERS, [
    makeIssueRow({ "ID DETAIL ISU": "DET-1", "ID UNRAS": "UNR-MULTI", "Urutan Tuntutan": "1" }),
    makeIssueRow({ "ID DETAIL ISU": "DET-2", "ID UNRAS": "UNR-MULTI", "Urutan Tuntutan": "2" }),
    makeIssueRow({ "ID DETAIL ISU": "DET-2", "ID UNRAS": "UNR-ONLY-ISSUE", "Urutan Tuntutan": "1" })
  ]);

  const res = validateAnalyticsCsvPair({
    allianceFileName: "aliansi.csv",
    allianceBuffer: Buffer.from(allianceCsv, "utf8"),
    issueFileName: "isu.csv",
    issueBuffer: Buffer.from(issueCsv, "utf8")
  });

  assert.equal(res.valid, true);
  assert.equal(res.blocking_errors.length, 0);
  assert.equal(res.alliance_records.length, 3);
  assert.equal(res.issue_records.length, 3);
  assert.equal(res.alliance_summary.unique_id_unras_count, 2);
  assert.equal(res.issue_summary.unique_id_unras_count, 2);
  assert.deepEqual(res.relationship.unmatched_in_issue, ["UNR-ONLY-ISSUE"]);
  assert.deepEqual(res.relationship.unmatched_in_alliance, ["UNR-ONLY-ALLIANCE"]);
  assert.equal(res.relationship.multi_alliance_event_ids[0].id_unras, "UNR-MULTI");
  assert.equal(res.relationship.multi_alliance_event_ids[0].count, 2);
  assert.equal(res.relationship.multi_issue_event_ids[0].id_unras, "UNR-MULTI");
  assert.equal(res.relationship.multi_issue_event_ids[0].count, 2);
  assert.equal(res.issue_summary.duplicate_detail_ids[0].id_detail_isu, "DET-2");
});

test("reports warnings for invalid dates/categories and blocking errors for missing headers or empty files", () => {
  const badDataAlliance = buildCsv(EXPECTED_ALLIANCE_HEADERS, [
    makeAllianceRow({
      "ID UNRAS": "UNR-WARN",
      "Tanggal Kejadian": "2026-02-31",
      "ISO": "2026-02-31T10:00:00",
      "KATEGORI ALIANSI": ""
    })
  ]);
  const badDataIssue = buildCsv(EXPECTED_ISSUE_HEADERS, [
    makeIssueRow({
      "ID UNRAS": "UNR-WARN",
      "Kategori Isu": ""
    })
  ]);

  const warnRes = validateAnalyticsCsvPair({
    allianceFileName: "aliansi.csv",
    allianceBuffer: Buffer.from(badDataAlliance, "utf8"),
    issueFileName: "isu.csv",
    issueBuffer: Buffer.from(badDataIssue, "utf8")
  });
  assert.equal(warnRes.valid, true);
  assert.equal(warnRes.alliance_summary.invalid_dates.length, 1);
  assert.ok(warnRes.warnings.some((w) => w.code === "INVALID_DATE"));
  assert.ok(warnRes.warnings.some((w) => w.code === "EMPTY_CATEGORY"));

  // Missing required header
  const missingHeaderAlliance = "KATEGORI ALIANSI,Lokasi\nBuruh,Jakarta";
  const missingRes = validateAnalyticsCsvPair({
    allianceFileName: "aliansi.csv",
    allianceBuffer: Buffer.from(missingHeaderAlliance, "utf8"),
    issueFileName: "isu.csv",
    issueBuffer: Buffer.from(badDataIssue, "utf8")
  });
  assert.equal(missingRes.valid, false);
  assert.ok(missingRes.blocking_errors.some((e) => e.code === "MISSING_REQUIRED_HEADER"));

  // Empty file
  const emptyRes = validateAnalyticsCsvPair({
    allianceFileName: "aliansi.csv",
    allianceBuffer: Buffer.from("", "utf8"),
    issueFileName: "isu.csv",
    issueBuffer: Buffer.from(badDataIssue, "utf8")
  });
  assert.equal(emptyRes.valid, false);
  assert.ok(emptyRes.blocking_errors.some((e) => e.code === "EMPTY_FILE"));
});

test("persists durable staging in 500-row chunks, handles 24h cleanup, isolates batch failures, and leaves protests untouched", async () => {
  const { db, cleanup } = openIsolatedAnalyticsDb();
  try {
    // Seed an existing protest and an active published analytics version
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO protests (id, id_kejadian, kode_unras, tanggal, lokasi, isu_tuntutan, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run("protest-1", "KEJ-1", "UNR-EXIST-1", "2026-03-15", "Jakarta", "Existing Protest", nowIso, nowIso);

    const pubAllianceId = crypto.randomUUID();
    const pubIssueId = crypto.randomUUID();
    const pastIso = new Date(Date.now() - 48 * 3600_000).toISOString();

    for (const [id, dtype] of [
      [pubAllianceId, "alliance"],
      [pubIssueId, "issue"]
    ]) {
      db.prepare(
        `INSERT INTO analytics_imports (
          id, dataset_type, file_name, file_size_bytes, encoding_detected, file_sha256,
          row_count, unique_id_unras_count, validation_summary, status, expires_at,
          uploaded_by_id, uploaded_by_name, uploaded_by_role
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        dtype,
        `${dtype}.csv`,
        100,
        "utf-8",
        crypto.randomBytes(16).toString("hex"),
        1,
        1,
        "{}",
        "published",
        pastIso,
        TEST_USER.id,
        TEST_USER.name,
        TEST_USER.role
      );
    }

    const activePubId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO analytics_publications (
        id, version_number, alliance_import_id, issue_import_id, is_active,
        summary_metrics, validation_warnings, published_by_id, published_by_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      activePubId,
      1,
      pubAllianceId,
      pubIssueId,
      1,
      "{}",
      "[]",
      TEST_USER.id,
      TEST_USER.name
    );

    // Seed an expired staged import that should be cleaned up
    const expiredId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO analytics_imports (
        id, dataset_type, file_name, file_size_bytes, encoding_detected, file_sha256,
        row_count, unique_id_unras_count, validation_summary, status, expires_at,
        uploaded_by_id, uploaded_by_name, uploaded_by_role
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      expiredId,
      "alliance",
      "expired.csv",
      50,
      "utf-8",
      crypto.randomBytes(16).toString("hex"),
      1,
      1,
      "{}",
      "staged",
      pastIso,
      TEST_USER.id,
      TEST_USER.name,
      TEST_USER.role
    );

    // 1. Stage > 500 rows (505 rows) to verify 500-row batch chunking
    const allianceRows = [];
    const issueRows = [];
    for (let i = 1; i <= 505; i += 1) {
      const idUnras = `UNR-${String(i).padStart(4, "0")}`;
      allianceRows.push(makeAllianceRow({ "ID UNRAS": idUnras }));
      issueRows.push(makeIssueRow({ "ID DETAIL ISU": `DET-${i}`, "ID UNRAS": idUnras }));
    }

    const batchSizes = [];
    const stageRes = await stageAnalyticsCsvPair({
      allianceFileName: "aliansi-505.csv",
      allianceBuffer: Buffer.from(buildCsv(EXPECTED_ALLIANCE_HEADERS, allianceRows), "utf8"),
      issueFileName: "isu-505.csv",
      issueBuffer: Buffer.from(buildCsv(EXPECTED_ISSUE_HEADERS, issueRows), "utf8"),
      uploadedBy: TEST_USER,
      sqliteDb: db,
      onInsertBatch: (_dataset, _idx, rows) => {
        batchSizes.push(rows.length);
      }
    });

    assert.equal(stageRes.ok, true);
    assert.equal(stageRes.staged, true);
    assert.equal(stageRes.batch_size, ANALYTICS_STAGING_BATCH_SIZE);
    assert.equal(stageRes.alliance_batches, 2);
    assert.equal(stageRes.issue_batches, 2);
    assert.deepEqual(batchSizes, [500, 5, 500, 5]);
    assert.equal(stageRes.expired_cleaned_count, 1);

    const stagedAllianceCount = db
      .prepare(`SELECT COUNT(*) AS c FROM analytics_alliance_records WHERE import_id = ?`)
      .get(stageRes.alliance_import_id).c;
    const stagedIssueCount = db
      .prepare(`SELECT COUNT(*) AS c FROM analytics_issue_records WHERE import_id = ?`)
      .get(stageRes.issue_import_id).c;
    assert.equal(stagedAllianceCount, 505);
    assert.equal(stagedIssueCount, 505);

    // Published imports with past expires_at must NEVER be deleted by cleanup
    const cleanupAfter = await cleanupExpiredAnalyticsStaging({ sqliteDb: db });
    assert.equal(cleanupAfter.deletedImportIds.length, 0);
    const pubStillExists = db
      .prepare(`SELECT COUNT(*) AS c FROM analytics_imports WHERE id IN (?, ?)`)
      .get(pubAllianceId, pubIssueId).c;
    assert.equal(pubStillExists, 2);

    // 2. Failed batch insert must mark staged imports 'failed' and never touch active publication or protests
    await assert.rejects(
      () =>
        stageAnalyticsCsvPair({
          allianceFileName: "aliansi-fail.csv",
          allianceBuffer: Buffer.from(buildCsv(EXPECTED_ALLIANCE_HEADERS, allianceRows), "utf8"),
          issueFileName: "isu-fail.csv",
          issueBuffer: Buffer.from(buildCsv(EXPECTED_ISSUE_HEADERS, issueRows), "utf8"),
          uploadedBy: TEST_USER,
          sqliteDb: db,
          onInsertBatch: (dataset, batchIndex) => {
            if (dataset === "issue" && batchIndex === 1) {
              throw new Error("Simulated batch 2 failure");
            }
          }
        }),
      /Simulated batch 2 failure/
    );

    const failedRows = db
      .prepare(`SELECT status FROM analytics_imports WHERE file_name IN ('aliansi-fail.csv', 'isu-fail.csv')`)
      .all();
    assert.equal(failedRows.length, 2);
    assert.ok(failedRows.every((r) => r.status === "failed"));

    // Active publication & protests remain completely untouched
    const activePub = db
      .prepare(`SELECT id, is_active FROM analytics_publications WHERE id = ?`)
      .get(activePubId);
    assert.equal(activePub.is_active, 1);

    const protestRow = db.prepare(`SELECT id, isu_tuntutan FROM protests WHERE id = 'protest-1'`).get();
    assert.equal(protestRow.isu_tuntutan, "Existing Protest");
  } finally {
    cleanup();
  }
});

test("repairs semicolon-padded Excel exports, unwraps outer-quoted rows, strips BOM headers, and blocks prose from unmatched IDs", () => {
  const allianceCsv = [
    "\uFEFFID UNRAS,KATEGORI ALIANSI,ISU YANG DIANGKAT,Tuntutan,Jumlah Massa,lokasi_unras_v2,Tahun,Urutan Bulan,Bulan,Kategori Kejadian,KP/KPw,Regional,Provinsi,Lokasi,ISO,Tanggal Kejadian,Realisasi,Tujuan;;;;;;;;;;;;;;;",
    '"U0006,Gabungan/Multi-elemen,""Agama, Palestina & kemanusiaan"",Aksi solidaritas,200,Alun-Alun,2022,3,Maret,Unjuk Rasa,KPwDN,SUMATERA,Bangka Belitung,Pangkal Pinang,2022-03-02T13:30:00,2-Mar-2022,Terealisasi,Indirect BI";;;;;;;;;;;;;;;',
    "U0007,Buruh,-,-,100,Kantor DPRD,2026,12,Desember,Unjuk Rasa,KPwDN,JAWA,DKI Jakarta,Jakarta,2026-12-01T09:00:00,1-Dec-2026,Batal,Indirect BI;;;;;;;;;;;;;;;"
  ].join("\n");

  const issueCsv = [
    "\uFEFFID DETAIL ISU,ID UNRAS,Urutan Tuntutan,Butir Tuntutan,Kategori Isu,Urutan Bulan,Bulan,Tahun,KP/KPw,Regional,Provinsi,Lokasi,ISO,Tanggal Kejadian,Realisasi,Tujuan,Kategori Aliansi;;;;;;;;;;;;;;;",
    '"U0006-I01,U0006,1,1. Aksi solidaritas,""Agama, Palestina & kemanusiaan"",3,Maret,2022,KPwDN,SUMATERA,Bangka Belitung,Pangkal Pinang,2022-03-02T13:30:00,2-Mar-2022,Terealisasi,Indirect BI,Gabungan/Multi-elemen";;;;;;;;;;;;;;;',
    // Malformed row where long prose description lands in ID UNRAS must never appear in unmatched_in_issue
    "DET-BAD,Wujudkan pendidikan yang demokrasi dan ilmiah,1,Poin,Pendidikan,12,Desember,2026,KP,JAWA,DKI Jakarta,Jakarta,2026-12-01T09:00:00,1-Dec-2026,Terealisasi,Indirect BI,Mahasiswa;;;;;;;;;;;;;;;",
    // Genuine unmatched ID
    "DET-ONLY,U9999,1,Poin,Upah,12,Desember,2026,KP,JAWA,DKI Jakarta,Jakarta,2026-12-01T09:00:00,1-Dec-2026,Terealisasi,Indirect BI,Buruh;;;;;;;;;;;;;;;"
  ].join("\n");

  const res = validateAnalyticsCsvPair({
    allianceFileName: "ALIANSI-V2.csv",
    allianceBuffer: Buffer.from(allianceCsv, "utf8"),
    issueFileName: "ISU-V2.csv",
    issueBuffer: Buffer.from(issueCsv, "utf8")
  });

  assert.equal(res.valid, true);
  assert.deepEqual(res.alliance_summary.missing_expected_headers, []);
  assert.deepEqual(res.issue_summary.missing_expected_headers, []);
  assert.equal(res.alliance_records[0].id_unras, "U0006");
  assert.equal(res.alliance_records[0].tanggal_kejadian, "2022-03-02");
  assert.equal(res.alliance_records[0].tujuan, "Indirect BI");
  assert.equal(res.alliance_summary.invalid_dates.length, 0);
  assert.equal(res.alliance_summary.eligible_status_count, 1);
  assert.equal(res.alliance_summary.excluded_by_status?.Batal, 1);

  assert.equal(res.issue_summary.malformed_ids_count, 1);
  assert.ok(res.warnings.some((w) => w.code === "MALFORMED_ID_UNRAS"));
  assert.deepEqual(res.relationship.unmatched_in_issue, ["U9999"]);
  assert.deepEqual(res.relationship.unmatched_in_alliance, ["U0007"]);
});

test("reconstructs multiline semicolon-split records (U0116), tracks physical line & field count diagnostics, and prevents column shift", () => {
  const allianceCsv = [
    "ID UNRAS,KATEGORI ALIANSI,ISU YANG DIANGKAT,Tuntutan,Jumlah Massa,lokasi_unras_v2,Tahun,Urutan Bulan,Bulan,Kategori Kejadian,KP/KPw,Regional,Provinsi,Lokasi,ISO,Tanggal Kejadian,Realisasi,Tujuan;;;;;;;;;;;;;;;",
    "U0115,Lainnya,-,-,100,Monas,2023,10,Oktober,Unjuk Rasa,KPBI,Kantor Pusat,DKI Jakarta,LUAR KOPERBI,2023-10-17T09:00:00,17-Oct-2023,Terealisasi,Indirect BI;;;;;;;;;;;;;;;",
    '"U0116,Buruh/Serikat Pekerja,""Politik, pemilu & demokrasi""; Ketenagakerjaan, upah & perlindungan pekerja;" Hukum, korupsi & penegakan keadilan"",""a. MK jilid II Harus Netral.";;;;;;;;;;;;;',
    "b. Berantas Mafia Pengadilan.;;;;;;;;;;;;;;;",
    '"d. Usut tuntas."",465,Monas,2023,10,Oktober,Unjuk Rasa,KPBI,Kantor Pusat,DKI Jakarta,LUAR KOPERBI,2023-10-18T11:15:00,18-Oct-2023,Terealisasi,Indirect BI";;;;;;;;;;;;;;;',
    // Malformed row with extra unquoted commas (missing quotes) + missing ISO
    "U0118,Mahasiswa,A,B,C,100,Monas,2023,10,Oktober,Unjuk Rasa,KPBI,Kantor Pusat,DKI Jakarta,LUAR KOPERBI,bad-iso,18-Oct-2023,Terealisasi,Indirect BI;;;;;;;;;;;;;;;",
    // Subsequent row must NOT shift
    "U0119,Pemuda,-,-,200,Monas,2023,10,Oktober,Unjuk Rasa,KPBI,Kantor Pusat,DKI Jakarta,LUAR KOPERBI,2023-10-27T11:00:00,27-Oct-2023,Terealisasi,Indirect BI;;;;;;;;;;;;;;;"
  ].join("\n");

  const issueCsv = buildCsv(EXPECTED_ISSUE_HEADERS, [
    makeIssueRow({ "ID DETAIL ISU": "U0116-I01", "ID UNRAS": "U0116", "ISO": "2023-10-18T11:15:00", "Realisasi": "Terealisasi" }),
    makeIssueRow({ "ID DETAIL ISU": "U0119-I01", "ID UNRAS": "U0119", "ISO": "2023-10-27T11:00:00", "Realisasi": "Terealisasi" })
  ]);

  const parsedA = parseRfc4180Csv(allianceCsv);
  assert.equal(parsedA.rows.length, 4);
  assert.equal(parsedA.rows[1].rowNumber, 2);
  assert.equal(parsedA.rows[1].physicalLineNumber, 3);
  assert.equal(parsedA.rows[1].parsedFieldCount, 18);
  assert.equal(parsedA.rows[1].expectedFieldCount, 18);
  assert.equal(parsedA.rows[1].rawRow["ID UNRAS"], "U0116");
  assert.equal(parsedA.rows[1].rawRow["ISO"], "2023-10-18T11:15:00");
  assert.equal(parsedA.rows[3].rawRow["ID UNRAS"], "U0119");
  assert.equal(parsedA.rows[3].rawRow["ISO"], "2023-10-27T11:00:00");

  const res = validateAnalyticsCsvPair({
    allianceFileName: "aliansi.csv",
    allianceBuffer: Buffer.from(allianceCsv, "utf8"),
    issueFileName: "isu.csv",
    issueBuffer: Buffer.from(issueCsv, "utf8")
  });
  const dateWarn = res.warnings.find((w) => w.code === "INVALID_DATE" && w.row_number === 3);
  assert.ok(dateWarn);
  assert.equal(dateWarn.physical_line_number, 6);
  assert.equal(dateWarn.parsed_fields_count, 19);
  assert.equal(dateWarn.expected_fields_count, 18);
  assert.equal(dateWarn.raw_id_unras, "U0118");
});


