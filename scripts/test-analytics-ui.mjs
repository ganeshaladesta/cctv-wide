import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";
import {
  EMPTY_ANALYTICS_FILTERS,
  buildAnalyticsInfographicsUrl,
  buildTwelveMonthSeries,
  canImportAnalytics,
  canRollbackAnalytics,
  formatShortHash,
  mapAnalyticsApiError
} from "../src/lib/analytics-ui.ts";

enableSafeLocalTestMode("analytics-ui");

test("1. Role-based UI permissions enforce admin, operator, and viewer boundaries", () => {
  assert.equal(canImportAnalytics("admin"), true);
  assert.equal(canImportAnalytics("operator"), true);
  assert.equal(canImportAnalytics("viewer"), false);
  assert.equal(canImportAnalytics(null), false);

  assert.equal(canRollbackAnalytics("admin"), true);
  assert.equal(canRollbackAnalytics("operator"), false);
  assert.equal(canRollbackAnalytics("viewer"), false);
  assert.equal(canRollbackAnalytics(null), false);
});

test("2. Monthly chart mapping produces 12 months (Jan-Dec), preserves zero-event months, and highlights peak", () => {
  const series = buildTwelveMonthSeries([
    { tahun: 2026, urutan_bulan: 1, bulan: "Januari", distinct_events: 4, alliance_rows: 5, issue_details: 8 },
    { tahun: 2026, urutan_bulan: 12, bulan: "Desember", distinct_events: 11, alliance_rows: 15, issue_details: 22 }
  ]);

  assert.equal(series.length, 12);
  assert.equal(series[0].shortLabel, "Jan");
  assert.equal(series[0].distinctEvents, 4);
  assert.equal(series[0].isPeak, false);

  // Zero-event months preserved
  assert.equal(series[5].shortLabel, "Jun");
  assert.equal(series[5].distinctEvents, 0);
  assert.equal(series[5].isPeak, false);

  // December included & highlighted as peak
  assert.equal(series[11].shortLabel, "Des");
  assert.equal(series[11].fullLabel, "Desember");
  assert.equal(series[11].distinctEvents, 11);
  assert.equal(series[11].isPeak, true);

  // All-zero dataset marks no peak
  const emptySeries = buildTwelveMonthSeries([]);
  assert.equal(emptySeries.length, 12);
  assert.ok(emptySeries.every((m) => m.distinctEvents === 0 && !m.isPeak));
});

test("3. Filter URL builder, hash truncation, and API error mapping handle all supported cases", () => {
  assert.equal(buildAnalyticsInfographicsUrl(EMPTY_ANALYTICS_FILTERS), "/api/analytics/infographics");

  const filteredUrl = buildAnalyticsInfographicsUrl({
    tahun: "2026",
    urutan_bulan: "12",
    regional: "Jawa",
    provinsi: "DKI Jakarta",
    kp_kpw: "KP",
    kategori_aliansi: "Buruh",
    kategori_isu: "Upah"
  });
  assert.match(filteredUrl, /^\/api\/analytics\/infographics\?/);
  assert.match(filteredUrl, /tahun=2026/);
  assert.match(filteredUrl, /urutan_bulan=12/);
  assert.match(filteredUrl, /kategori_isu=Upah/);

  assert.equal(formatShortHash(null), "—");
  assert.equal(
    formatShortHash("abcdef1234567890abcdef1234567890"),
    "abcdef12…34567890"
  );

  assert.match(mapAnalyticsApiError(401), /Sesi otentikasi/);
  assert.match(mapAnalyticsApiError(403), /Akses ditolak/);
  assert.match(mapAnalyticsApiError(409), /sudah pernah dipublikasikan/);
  assert.match(mapAnalyticsApiError(410), /kedaluwarsa/);
  assert.match(mapAnalyticsApiError(500), /kesalahan server/);
});

test("4. Analytics UI components use Phase 2C APIs, AbortController, exact FormData fields, and navigation entry", () => {
  const dashboardSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-dashboard.tsx"),
    "utf8"
  );
  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-import-modal.tsx"),
    "utf8"
  );
  const brandingSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/branding.tsx"),
    "utf8"
  );

  assert.match(dashboardSrc, /new AbortController\(\)/);
  assert.match(dashboardSrc, /\/api\/analytics\/publications/);
  assert.match(dashboardSrc, /Konfirmasi Rollback Publikasi/);
  assert.doesNotMatch(dashboardSrc, /supabase\.from\(|createSupabaseBrowserClient/);

  assert.match(modalSrc, /formData\.append\("aliansi"/);
  assert.match(modalSrc, /formData\.append\("isu"/);
  assert.match(modalSrc, /\/api\/analytics\/import\/validate/);
  assert.match(modalSrc, /\/api\/analytics\/import\/publish/);
  assert.doesNotMatch(modalSrc, /supabase\.from\(|createSupabaseBrowserClient/);

  assert.match(brandingSrc, /href="\/analytics"|href:\s*"\/analytics"/);
  assert.match(brandingSrc, /Analisis & Infografis/);
});

