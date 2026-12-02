import assert from "node:assert/strict";
import test from "node:test";
import {
  EXPECTED_ALLIANCE_HEADERS,
  EXPECTED_ISSUE_HEADERS,
  parseAnalyticsIsoTimestamp,
  validateAnalyticsCsvPair
} from "../src/lib/analytics-csv-parser.ts";
import { computeAnalyticsAggregation } from "../src/lib/analytics-service.ts";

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

function buildCsv(headers, rows) {
  return [csvRow(headers), ...rows.map((r) => csvRow(r))].join("\n");
}

function allianceRow(overrides = {}) {
  const map = {
    "ID UNRAS": "UNR-1",
    "KATEGORI ALIANSI": "Buruh",
    "ISU YANG DIANGKAT": "Upah",
    "Tuntutan": "Revisi UMP",
    "Jumlah Massa": "100",
    "lokasi_unras_v2": "Jakarta",
    "Tahun": "2026",
    "Urutan Bulan": "12",
    "Bulan": "Desember",
    "Kategori Kejadian": "Unjuk Rasa",
    "KP/KPw": "KP",
    "Regional": "Jawa",
    "Provinsi": "DKI Jakarta",
    "Lokasi": "Patung Kuda",
    "Tanggal Kejadian": "24-Jan-2022",
    "ISO": "2026-12-01T09:00:00",
    "Realisasi": "Terealisasi",
    "Tujuan": "Kemnaker",
    ...overrides
  };
  return EXPECTED_ALLIANCE_HEADERS.map((h) => map[h] ?? "");
}

function issueRow(overrides = {}) {
  const map = {
    "ID DETAIL ISU": "ISU-1",
    "ID UNRAS": "UNR-1",
    "Urutan Tuntutan": "1",
    "Butir Tuntutan": "Naikkan upah",
    "Kategori Isu": "Ketenagakerjaan",
    "Urutan Bulan": "12",
    "Bulan": "Desember",
    "Tahun": "2026",
    "KP/KPw": "KP",
    "Regional": "Jawa",
    "Provinsi": "DKI Jakarta",
    "Lokasi": "Patung Kuda",
    "Tanggal Kejadian": "24-Jan-2022",
    "ISO": "2026-12-01T09:00:00",
    "Realisasi": "Terealisasi",
    "Tujuan": "Kemnaker",
    "Kategori Aliansi": "Buruh",
    ...overrides
  };
  return EXPECTED_ISSUE_HEADERS.map((h) => map[h] ?? "");
}

test("1-3. ISO parser handles timezone-less (WIB), UTC (Z), and explicit +07:00 timestamps", () => {
  const wibLocal = parseAnalyticsIsoTimestamp("2026-11-30T13:00:00");
  assert.equal(wibLocal.valid, true);
  assert.equal(wibLocal.wibDate, "2026-11-30");
  assert.equal(wibLocal.wibTimestamp, "2026-11-30T13:00:00+07:00");
  assert.equal(wibLocal.wibYear, 2026);
  assert.equal(wibLocal.wibMonth, 11);
  assert.equal(wibLocal.wibMonthName, "November");
  assert.equal(wibLocal.rawIso, "2026-11-30T13:00:00");

  const utc = parseAnalyticsIsoTimestamp("2026-12-01T02:00:00Z");
  assert.equal(utc.valid, true);
  assert.equal(utc.wibDate, "2026-12-01");
  assert.equal(utc.wibTimestamp, "2026-12-01T09:00:00+07:00");
  assert.equal(utc.wibMonth, 12);

  const explicit = parseAnalyticsIsoTimestamp("2026-12-01T14:00:00+07:00");
  assert.equal(explicit.valid, true);
  assert.equal(explicit.wibDate, "2026-12-01");
  assert.equal(explicit.wibTimestamp, "2026-12-01T14:00:00+07:00");
});

test("4-7. Rejects invalid calendar dates, missing ISO, and invalid ISO even when legacy date is valid; accepts valid ISO when legacy date is invalid", () => {
  assert.equal(parseAnalyticsIsoTimestamp("2026-02-30T10:00:00").valid, false);
  assert.equal(parseAnalyticsIsoTimestamp("").valid, false);
  assert.equal(parseAnalyticsIsoTimestamp("24-Jan-2022").valid, false);

  const allianceCsv = buildCsv(EXPECTED_ALLIANCE_HEADERS, [
    // #6: valid ISO, legacy date is "24-Jan-2022" -> must be valid!
    allianceRow({ "ID UNRAS": "UNR-OK", "Tanggal Kejadian": "24-Jan-2022", "ISO": "2026-11-30T13:00:00" }),
    // #5: missing ISO, valid legacy date -> must fail ISO validation (no fallback)
    allianceRow({ "ID UNRAS": "UNR-MISS", "Tanggal Kejadian": "2026-11-30", "ISO": "" }),
    // #7: invalid ISO, valid legacy date -> must fail ISO validation (no fallback)
    allianceRow({ "ID UNRAS": "UNR-BAD", "Tanggal Kejadian": "2026-11-30", "ISO": "not-an-iso" }),
    // #4: invalid calendar date
    allianceRow({ "ID UNRAS": "UNR-FEB30", "Tanggal Kejadian": "2026-02-30", "ISO": "2026-02-30T10:00:00" })
  ]);
  const issueCsv = buildCsv(EXPECTED_ISSUE_HEADERS, [
    issueRow({ "ID DETAIL ISU": "D1", "ID UNRAS": "UNR-OK", "Tanggal Kejadian": "24-Jan-2022", "ISO": "2026-11-30T13:00:00" })
  ]);

  const res = validateAnalyticsCsvPair({
    allianceFileName: "aliansi.csv",
    allianceBuffer: Buffer.from(allianceCsv, "utf8"),
    issueFileName: "isu.csv",
    issueBuffer: Buffer.from(issueCsv, "utf8")
  });

  assert.equal(res.alliance_summary.invalid_dates.length, 3);
  assert.deepEqual(
    res.alliance_summary.invalid_dates.map((d) => d.row_number),
    [2, 3, 4]
  );
  assert.equal(res.issue_summary.invalid_dates.length, 0);
  assert.equal(res.alliance_records[0].tanggal_kejadian, "2026-11-30");
  assert.equal(res.alliance_records[0].tanggal_raw, "2026-11-30T13:00:00");
  assert.equal(res.alliance_records[1].tanggal_kejadian, null);
  assert.equal(res.alliance_records[2].tanggal_kejadian, null);
  assert.equal(res.alliance_records[3].tanggal_kejadian, null);
});

test("8-11. December 2026 aggregation, WIB month-boundary conversion, duplicate ID UNRAS, and status eligibility", () => {
  // 2026-11-30T18:00:00Z -> 2026-12-01T01:00:00+07:00 (WIB December!)
  const allianceCsv = buildCsv(EXPECTED_ALLIANCE_HEADERS, [
    allianceRow({
      "ID UNRAS": "UNR-DEC-1",
      "Tahun": "2026",
      "Urutan Bulan": "11",
      "Bulan": "November",
      "ISO": "2026-11-30T18:00:00Z",
      "Realisasi": "Terealisasi"
    }),
    // Duplicate ID UNRAS on same December event -> counted once
    allianceRow({
      "ID UNRAS": "UNR-DEC-1",
      "KATEGORI ALIANSI": "Mahasiswa",
      "ISO": "2026-12-01T09:00:00",
      "Realisasi": "Terealisasi"
    }),
    allianceRow({
      "ID UNRAS": "UNR-DEC-2",
      "ISO": "2026-12-01T14:00:00+07:00",
      "Realisasi": "Mediasi"
    }),
    // Excluded status -> must not appear in any metric
    allianceRow({
      "ID UNRAS": "UNR-EXCLUDED",
      "ISO": "2026-12-02T10:00:00",
      "Realisasi": "Batal"
    })
  ]);
  const issueCsv = buildCsv(EXPECTED_ISSUE_HEADERS, [
    issueRow({ "ID DETAIL ISU": "D-1", "ID UNRAS": "UNR-DEC-1", "ISO": "2026-11-30T18:00:00Z", "Realisasi": "Terealisasi" }),
    issueRow({ "ID DETAIL ISU": "D-2", "ID UNRAS": "UNR-DEC-2", "ISO": "2026-12-01T14:00:00+07:00", "Realisasi": "Mediasi" }),
    issueRow({ "ID DETAIL ISU": "D-3", "ID UNRAS": "UNR-EXCLUDED", "ISO": "2026-12-02T10:00:00", "Realisasi": "Batal" })
  ]);

  const parsed = validateAnalyticsCsvPair({
    allianceFileName: "aliansi.csv",
    allianceBuffer: Buffer.from(allianceCsv, "utf8"),
    issueFileName: "isu.csv",
    issueBuffer: Buffer.from(issueCsv, "utf8")
  });

  const agg = computeAnalyticsAggregation({
    allianceRows: parsed.alliance_records,
    issueRows: parsed.issue_records,
    filters: { tahun: 2026 }
  });

  assert.equal(agg.totals.total_distinct_events, 2);
  assert.equal(agg.totals.total_alliance_rows, 3);
  assert.equal(agg.totals.total_issue_details, 2);
  assert.deepEqual(agg.dataset_period, {
    start_date: "2026-12-01",
    end_date: "2026-12-01",
    years: [2026]
  });
  assert.equal(agg.monthly_events.length, 1);
  assert.equal(agg.monthly_events[0].urutan_bulan, 12);
  assert.equal(agg.monthly_events[0].bulan, "Desember");
  assert.equal(agg.monthly_events[0].distinct_events, 2);
  assert.deepEqual(agg.timeline, [{ date: "2026-12-01", distinct_events: 2 }]);
  assert.equal(agg.data_quality.excluded_distinct_event_ids, 1);
});

