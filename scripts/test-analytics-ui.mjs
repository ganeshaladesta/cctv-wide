import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";
import {
  EMPTY_ANALYTICS_FILTERS,
  OFFICIAL_UNRAS_2026_NARRATIVE,
  buildAnalyticsInfographicsUrl,
  buildTwelveMonthSeries,
  canImportAnalytics,
  canRollbackAnalytics,
  computeWavePeak,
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

test("5. Official 2026 PDF narrative is preserved and June 55 / October 51 are never hardcoded", () => {
  assert.equal(OFFICIAL_UNRAS_2026_NARRATIVE.mainTitle, "ANALISIS DINAMIKA UNJUK RASA TAHUN 2026");
  assert.equal(OFFICIAL_UNRAS_2026_NARRATIVE.mainTheme, "DUA GELOMBANG UTAMA MOBILISASI TAHUN 2026");
  assert.equal(
    OFFICIAL_UNRAS_2026_NARRATIVE.subtitle,
    "Tren kejadian terealisasi dan pergeseran karakteristik isu."
  );
  assert.equal(OFFICIAL_UNRAS_2026_NARRATIVE.issueCharacteristics.length, 4);
  assert.equal(OFFICIAL_UNRAS_2026_NARRATIVE.monitoringDirections.length, 5);
  assert.match(
    OFFICIAL_UNRAS_2026_NARRATIVE.conclusion,
    /^Tahun 2026 memperlihatkan dinamika unjuk rasa dalam dua gelombang peningkatan utama/
  );

  const uiLibSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/analytics-ui.ts"),
    "utf8"
  );
  const dashboardSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-dashboard.tsx"),
    "utf8"
  );
  // Ensure historical PDF counts (55 / 51) are never hardcoded as fallback or static values
  assert.doesNotMatch(uiLibSrc, /\b55\b|\b51\b/);
  assert.doesNotMatch(dashboardSrc, /\b55\b|\b51\b/);
});

test("6. Dynamic wave peak calculation handles active CSV data, ties, missing periods, December, and publication switching", () => {
  // Publication A: Mei=12, Jun=28, Sep=19, Okt=24, Des=7
  const pubASeries = buildTwelveMonthSeries([
    { tahun: 2026, urutan_bulan: 5, bulan: "Mei", distinct_events: 12, alliance_rows: 14, issue_details: 20 },
    { tahun: 2026, urutan_bulan: 6, bulan: "Juni", distinct_events: 28, alliance_rows: 30, issue_details: 40 },
    { tahun: 2026, urutan_bulan: 9, bulan: "September", distinct_events: 19, alliance_rows: 22, issue_details: 25 },
    { tahun: 2026, urutan_bulan: 10, bulan: "Oktober", distinct_events: 24, alliance_rows: 26, issue_details: 33 },
    { tahun: 2026, urutan_bulan: 12, bulan: "Desember", distinct_events: 7, alliance_rows: 9, issue_details: 12 }
  ]);
  const w1A = computeWavePeak(pubASeries, [5, 6]);
  const w2A = computeWavePeak(pubASeries, [9, 10]);
  assert.equal(w1A.available, true);
  assert.equal(w1A.peakLabel, "Juni");
  assert.equal(w1A.eventCount, 28);
  assert.equal(w1A.isTie, false);
  assert.equal(w2A.available, true);
  assert.equal(w2A.peakLabel, "Oktober");
  assert.equal(w2A.eventCount, 24);
  assert.equal(pubASeries[11].distinctEvents, 7);

  // Publication B: tie in Mei-Jun (10 == 10), missing Sep-Okt -> unavailable (never invented)
  const pubBSeries = buildTwelveMonthSeries([
    { tahun: 2026, urutan_bulan: 5, bulan: "Mei", distinct_events: 10, alliance_rows: 10, issue_details: 10 },
    { tahun: 2026, urutan_bulan: 6, bulan: "Juni", distinct_events: 10, alliance_rows: 10, issue_details: 10 }
  ]);
  const w1B = computeWavePeak(pubBSeries, [5, 6]);
  const w2B = computeWavePeak(pubBSeries, [9, 10]);
  assert.equal(w1B.available, true);
  assert.equal(w1B.isTie, true);
  assert.equal(w1B.peakLabel, "Mei & Juni (seri)");
  assert.equal(w1B.eventCount, 10);

  assert.equal(w2B.available, false);
  assert.equal(w2B.eventCount, null);
  assert.equal(w2B.peakLabel, "Data periode belum tersedia");

  // Narrative stays constant across publications & rollback
  assert.equal(OFFICIAL_UNRAS_2026_NARRATIVE.waves[0].period, "Mei–Juni");
  assert.equal(OFFICIAL_UNRAS_2026_NARRATIVE.waves[1].period, "September–Oktober");
});

test("7. MobileNavigation exposes Analisis & Infografis and Keluar in both tab and route modes", () => {
  const brandingSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/branding.tsx"),
    "utf8"
  );
  // Both tab mode and route mode render mobile-nav-analytics
  const analyticsMatches = brandingSrc.match(/data-testid="mobile-nav-analytics"/g) ?? [];
  assert.equal(analyticsMatches.length, 2);

  // Command Center link and active route highlight exist
  assert.match(brandingSrc, /data-testid="mobile-nav-command-center"/);
  assert.match(brandingSrc, /pathname\?\.startsWith\("\/analytics"\)/);

  // Mobile logout reuses handleLogout (POST /api/auth/logout + clearAnalyticsCache)
  assert.match(brandingSrc, /data-testid="mobile-logout-button"/);
  assert.match(brandingSrc, /onLogout=\{handleLogout\}/);
  assert.match(brandingSrc, /loggingOut=\{loggingOut\}/);
  assert.match(brandingSrc, /fetch\("\/api\/auth\/logout"/);
});

test("8. Desktop tab navigation preserves exact 1-8 order", () => {
  const brandingSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/branding.tsx"),
    "utf8"
  );
  const tabArrayMatch = brandingSrc.match(
    /const tabNavItems[\s\S]*?=\s*\[([\s\S]*?)\n\s*\];/
  );
  assert.ok(tabArrayMatch, "tabNavItems definition should exist");
  const tabKeys = [...tabArrayMatch[1].matchAll(/tab:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabKeys, [
    "map",
    "protests",
    "multiview",
    "directory",
    "provinces",
    "favorites"
  ]);
  const analyticsIdx = brandingSrc.indexOf('data-testid="header-link-analytics-tab"');
  const aboutIdx = brandingSrc.indexOf('title="Tentang Sistem"');
  assert.ok(analyticsIdx > 0 && aboutIdx > analyticsIdx);
});


