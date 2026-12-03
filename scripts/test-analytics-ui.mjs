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
  getCurrentWibYear,
  getDefaultExecutiveAnalyticsFilters,
  mapAnalyticsApiError
} from "../src/lib/analytics-ui.ts";
import { computeAnalyticsAggregation } from "../src/lib/analytics-service.ts";
import { buildSmoothMonotoneSvgPath } from "../src/components/analytics/analytics-charts.tsx";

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
  const manageSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-management.tsx"),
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
  const chartsSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-charts.tsx"),
    "utf8"
  );
  assert.doesNotMatch(chartsSrc, /Puncak Aktivitas/);

  assert.match(dashboardSrc, /new AbortController\(\)/);
  assert.match(dashboardSrc, /canImportAnalytics\(userRole\)/);
  assert.match(dashboardSrc, /href="\/analytics\/manage"/);
  assert.match(dashboardSrc, /Manajemen Dataset/);
  assert.equal((dashboardSrc.match(/<h1\b/g) ?? []).length, 1);
  assert.match(dashboardSrc, /ANALYTICAL INTELLIGENCE/);
  assert.match(dashboardSrc, /<h1[^>]*>[\s\S]*?ANALISIS DINAMIKA UNJUK RASA 2026[\s\S]*?<\/h1>/);
  assert.match(dashboardSrc, /TREN KEJADIAN TEREALISASI/);
  assert.match(dashboardSrc, /KARAKTERISTIK ALIANSI/);
  assert.match(dashboardSrc, /DISTRIBUSI ISU/);
  assert.match(dashboardSrc, /Jumlah detail isu, bukan jumlah kejadian unik/);
  assert.match(dashboardSrc, /PERGESERAN KARAKTERISTIK ISU/);
  assert.match(dashboardSrc, /KESIMPULAN ANALISIS/);
  assert.match(dashboardSrc, /ARAH PEMANTAUAN/);
  assert.match(dashboardSrc, /Sumber: Data kejadian unjuk rasa terealisasi,/);
  assert.doesNotMatch(dashboardSrc, /supabase\.from\(|createSupabaseBrowserClient/);
  // Technical/administrative content & KPI cards must NOT exist on executive /analytics page
  assert.doesNotMatch(
    dashboardSrc,
    /AnalyticsImportModal|Konfirmasi Rollback Publikasi|Record Sumber|excluded_by_status|unmatched_in_alliance|SHA-256|Total Kejadian UNRAS|Partisipasi Aliansi|Total Butir Isu/
  );

  assert.match(manageSrc, /new AbortController\(\)/);
  assert.match(manageSrc, /\/api\/analytics\/publications/);
  assert.match(manageSrc, /Konfirmasi Rollback Publikasi/);
  assert.match(manageSrc, /AnalyticsImportModal/);
  assert.match(manageSrc, /analytics-data-quality-panel/);
  assert.match(manageSrc, /analytics-publication-history/);
  assert.match(manageSrc, /router\.replace\("\/access-denied"\)/);
  assert.doesNotMatch(manageSrc, /supabase\.from\(|createSupabaseBrowserClient/);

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

test("7. MobileNavigation exposes unified global navigation and Keluar", () => {
  const brandingSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/branding.tsx"),
    "utf8"
  );
  const chartsSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-charts.tsx"),
    "utf8"
  );
  assert.doesNotMatch(chartsSrc, /Puncak Aktivitas/);
  // Unified MobileNavigation renders mobile-nav-analytics once
  const analyticsMatches = brandingSrc.match(/data-testid="mobile-nav-analytics"/g) ?? [];
  assert.equal(analyticsMatches.length, 1);

  // All 6 global routes exist in MobileNavigation
  assert.match(brandingSrc, /data-testid="mobile-nav-command-center"/);
  assert.match(brandingSrc, /data-testid="mobile-nav-unras"/);
  assert.match(brandingSrc, /href="\/unras"/);
  assert.match(brandingSrc, /href="\/favorites"/);
  assert.match(brandingSrc, /href="\/kamera"/);
  assert.match(brandingSrc, /href="\/about"/);
  assert.match(brandingSrc, /pathname\?\.startsWith\("\/analytics"\)/);

  // Mobile logout reuses handleLogout (POST /api/auth/logout + clearAnalyticsCache)
  assert.match(brandingSrc, /data-testid="mobile-logout-button"/);
  assert.match(brandingSrc, /onLogout=\{handleLogout\}/);
  assert.match(brandingSrc, /loggingOut=\{loggingOut\}/);
  assert.match(brandingSrc, /fetch\("\/api\/auth\/logout"/);
});

test("8. Desktop global header preserves exact 1-6 order, breadcrumbs, and Command Center workspace tabs", () => {
  const brandingSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/branding.tsx"),
    "utf8"
  );
  const chartsSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-charts.tsx"),
    "utf8"
  );
  assert.doesNotMatch(chartsSrc, /Puncak Aktivitas/);
  const ccSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/command-center.tsx"),
    "utf8"
  );

  // Unified routeNavItems in exact 1-6 order, followed by Keluar
  const routeArrayMatch = brandingSrc.match(
    /const routeNavItems[\s\S]*?=\s*\[([\s\S]*?)\n\s*\];/
  );
  assert.ok(routeArrayMatch, "routeNavItems definition should exist");
  const routeTestIds = [...routeArrayMatch[1].matchAll(/testId:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(routeTestIds, [
    "header-link-command-center",
    "header-link-unras",
    "header-link-favorites",
    "header-link-provinces",
    "header-link-analytics",
    "header-link-about"
  ]);
  // Command Center active state must match only "/" (not /unras)
  assert.match(
    routeArrayMatch[1],
    /href:\s*"\/",\s*label:\s*"Command Center",[\s\S]*?active:\s*pathname === "\/",\s*testId:\s*"header-link-command-center"/
  );

  assert.match(brandingSrc, /data-testid="header-logout-button"/);
  assert.match(brandingSrc, /function resolveRouteBreadcrumbs/);
  assert.match(brandingSrc, /data-testid="header-breadcrumbs"/);

  // Command Center exposes only its 4 internal workspace tabs (no duplicate sidebar routes)
  for (const tab of ["overview", "map", "multiview", "directory"]) {
    assert.ok(ccSrc.includes(`tab: "${tab}"`), `Command Center workspace tab ${tab} should exist`);
  }
  for (const dupTab of ["protests", "provinces", "favorites"]) {
    assert.ok(!ccSrc.includes(`tab: "${dupTab}"`), `Duplicate workspace tab ${dupTab} should be removed`);
  }
});

test("9. Executive dashboard removes Filter Analisis panel, defaults to current WIB year, and never falls back to other years", () => {
  const dashboardSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-dashboard.tsx"),
    "utf8"
  );

  // Filter panel and Reset Filter removed from executive dashboard
  assert.doesNotMatch(dashboardSrc, /Filter Analisis|Reset Filter|aria-label="Filter /);
  assert.match(dashboardSrc, /getDefaultExecutiveAnalyticsFilters/);
  assert.match(dashboardSrc, /analytics-empty-year-state/);

  // WIB year boundary: Dec 31 23:59:59 WIB vs Jan 1 00:00:00 WIB
  assert.equal(getCurrentWibYear(new Date("2025-12-31T16:59:59.000Z")), "2025");
  assert.equal(getCurrentWibYear(new Date("2025-12-31T17:00:00.000Z")), "2026");
  assert.equal(getCurrentWibYear(new Date("2026-12-31T16:59:59.999Z")), "2026");
  assert.equal(getCurrentWibYear(new Date("2026-12-31T17:00:00.000Z")), "2027");

  // Default executive filters scope strictly to current WIB year with all months/regions/categories open
  const defaultFilters = getDefaultExecutiveAnalyticsFilters(
    new Date("2026-06-15T12:00:00.000Z")
  );
  assert.deepEqual(defaultFilters, {
    tahun: "2026",
    urutan_bulan: "",
    regional: "",
    provinsi: "",
    kp_kpw: "",
    kategori_aliansi: "",
    kategori_isu: ""
  });
  assert.equal(
    buildAnalyticsInfographicsUrl(defaultFilters),
    "/api/analytics/infographics?tahun=2026"
  );

  // Aggregation scoped to current year includes all months/regions/categories, enforces eligible statuses, and never falls back to 2025
  const allianceRows = [
    {
      id_unras: "U2025",
      tanggal: "2025-12-31",
      iso: "2025-12-31T16:59:00Z",
      tahun: 2025,
      urutan_bulan: 12,
      bulan: "Desember",
      regional: "Jawa",
      provinsi: "DKI Jakarta",
      kp_kpw: "KP",
      kategori_aliansi: "Buruh",
      realisasi: "Terealisasi"
    },
    {
      id_unras: "U2026A",
      tanggal: "2026-01-01",
      iso: "2025-12-31T17:00:00Z",
      tahun: 2026,
      urutan_bulan: 1,
      bulan: "Januari",
      regional: "Sumatera",
      provinsi: "Sumatera Utara",
      kp_kpw: "KPw Sumut",
      kategori_aliansi: "Mahasiswa",
      realisasi: "Mediasi"
    },
    {
      id_unras: "U2026B",
      tanggal: "2026-12-01",
      iso: "2026-12-01T08:00:00+07:00",
      tahun: 2026,
      urutan_bulan: 12,
      bulan: "Desember",
      regional: "Kalimantan",
      provinsi: "Kalimantan Timur",
      kp_kpw: "KPw Kaltim",
      kategori_aliansi: "Ormas",
      realisasi: "Batal"
    }
  ];
  const issueRows = [
    {
      id_detail_isu: "I2025",
      id_unras: "U2025",
      tanggal: "2025-12-31",
      iso: "2025-12-31T16:59:00Z",
      tahun: 2025,
      urutan_bulan: 12,
      bulan: "Desember",
      regional: "Jawa",
      provinsi: "DKI Jakarta",
      kp_kpw: "KP",
      kategori_aliansi: "Buruh",
      kategori_isu: "Upah",
      realisasi: "Terealisasi"
    },
    {
      id_detail_isu: "I2026A",
      id_unras: "U2026A",
      tanggal: "2026-01-01",
      iso: "2025-12-31T17:00:00Z",
      tahun: 2026,
      urutan_bulan: 1,
      bulan: "Januari",
      regional: "Sumatera",
      provinsi: "Sumatera Utara",
      kp_kpw: "KPw Sumut",
      kategori_aliansi: "Mahasiswa",
      kategori_isu: "Kebijakan",
      realisasi: "Mediasi"
    }
  ];

  // Year 2026 includes Jan 1 00:00 WIB (U2026A), excludes 2025 (U2025), and excludes ineligible status (U2026B)
  const agg2026 = computeAnalyticsAggregation({
    allianceRows,
    issueRows,
    filters: { tahun: 2026 }
  });
  assert.equal(agg2026.totals.total_distinct_events, 1);
  assert.equal(agg2026.totals.total_issue_details, 1);

  // Year 2027 has no data -> returns 0, never falls back to 2025 or 2026
  const agg2027 = computeAnalyticsAggregation({
    allianceRows,
    issueRows,
    filters: { tahun: 2027 }
  });
  assert.equal(agg2027.totals.total_distinct_events, 0);
  assert.equal(agg2027.totals.total_alliance_rows, 0);
  assert.equal(agg2027.totals.total_issue_details, 0);
});

test("10. IssueStepProgress preserves 4 editorial periods, IntersectionObserver, reduced-motion, and desktop/mobile responsiveness", () => {
  const dashboardSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-dashboard.tsx"),
    "utf8"
  );
  const stepSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/issue-step-progress.tsx"),
    "utf8"
  );

  // Dashboard uses IssueStepProgress with official narrative
  assert.match(dashboardSrc, /<IssueStepProgress[\s\S]*?OFFICIAL_UNRAS_2026_NARRATIVE\.issueCharacteristics/);

  // Exact 4 timeline items & editorial copy preserved in order
  assert.deepEqual(
    OFFICIAL_UNRAS_2026_NARRATIVE.issueCharacteristics,
    [
      {
        period: "AWAL–PERTENGAHAN TAHUN",
        description: "Ekonomi, ketenagakerjaan, dan kesejahteraan."
      },
      {
        period: "PERTENGAHAN TAHUN",
        description: "Hukum, penegakan keadilan, dan konflik agraria."
      },
      {
        period: "SEPTEMBER–OKTOBER",
        description: "Agraria, politik, demokrasi, dan evaluasi kebijakan pemerintah."
      },
      {
        period: "NOVEMBER",
        description: "Politik, lingkungan hidup, hukum, dan ketenagakerjaan."
      }
    ]
  );

  // Native React + framer-motion (no framer runtime), IntersectionObserver, ResizeObserver, reduced-motion
  assert.match(stepSrc, /from "framer-motion"/);
  assert.doesNotMatch(stepSrc, /from "framer"/);
  assert.match(stepSrc, /IntersectionObserver/);
  assert.match(stepSrc, /ResizeObserver/);
  assert.match(stepSrc, /usePrefersReducedMotion/);
  assert.match(stepSrc, /scaleX:\s*displayedProgress/);
  assert.match(stepSrc, /scaleY:\s*displayedProgress/);
  assert.match(stepSrc, /overflow-x-clip/);
  assert.match(stepSrc, /CalendarDays/);
  assert.doesNotMatch(stepSrc, /TIMELINE_ICONS|Scale|Leaf|Users/);
  assert.match(stepSrc, /bg-\[#0B1728\]/);
  assert.match(stepSrc, /border-\[#38BDF8\]/);
  assert.match(stepSrc, /text-\[#38BDF8\]/);
  assert.match(stepSrc, /z-10/);
  assert.doesNotMatch(stepSrc, /onClick|onMouseEnter|tooltip/i);
});

test("11. MonthlyTrendChart and HorizontalBarList animate once via IntersectionObserver, respect reduced-motion, and handle zero-value categories", () => {
  const chartsSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-charts.tsx"),
    "utf8"
  );
  const dashboardSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-dashboard.tsx"),
    "utf8"
  );

  // One-time IntersectionObserver + reduced-motion + cleanup
  assert.match(chartsSrc, /function useEnterViewportOnce/);
  assert.match(chartsSrc, /IntersectionObserver/);
  assert.match(chartsSrc, /observer\.disconnect\(\)/);
  assert.match(chartsSrc, /usePrefersReducedMotion/);

  // 800-1000ms CSS transitions, staggered delays, zero-value handling, no tooltip regression
  assert.match(chartsSrc, /850ms cubic-bezier/);
  assert.match(chartsSrc, /820ms cubic-bezier/);
  assert.match(chartsSrc, /prefersReducedMotion[\s\S]*?"none"/);
  assert.match(chartsSrc, /item\.value <= 0\s*\?\s*0/);
  assert.doesNotMatch(chartsSrc, /Puncak Aktivitas/);

  // Dashboard uses HorizontalBarList for both Alliance & Issue distributions
  assert.match(dashboardSrc, /testId="alliance-distribution-chart"/);
  assert.match(dashboardSrc, /testId="issue-distribution-chart"/);
  assert.match(dashboardSrc, /Jumlah detail isu, bukan jumlah kejadian unik/);
});

test("12. WFChartsLite-inspired Bar/Line switcher, smooth SVG line path, floating tooltip, and mobile responsiveness", () => {
  const chartsSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-charts.tsx"),
    "utf8"
  );
  const dashboardSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/analytics/analytics-dashboard.tsx"),
    "utf8"
  );

  // Switcher in dashboard header defaults to "bar" and toggles to "line"
  assert.match(dashboardSrc, /useState<TrendChartType>\("bar"\)/);
  assert.match(dashboardSrc, /data-testid="trend-chart-switcher"/);
  assert.match(dashboardSrc, /data-testid=\{`trend-chart-btn-\$\{opt\.key\}`\}/);
  assert.match(dashboardSrc, /key:\s*"bar",\s*label:\s*"Bar"/);
  assert.match(dashboardSrc, /key:\s*"line",\s*label:\s*"Line"/);
  assert.match(dashboardSrc, /chartType=\{trendChartType\}/);

  // Charts support both Bar & Line modes with floating tooltip, reduced-motion, and no horizontal overflow
  assert.match(chartsSrc, /chartType === "bar"/);
  assert.match(chartsSrc, /chartType === "line"/);
  assert.match(chartsSrc, /role="tooltip"/);
  assert.match(chartsSrc, /data-testid="trend-chart-tooltip"/);
  assert.match(chartsSrc, /Kejadian UNRAS:/);
  assert.match(chartsSrc, /Keterlibatan Aliansi:/);
  assert.match(chartsSrc, /Butir Isu:/);
  assert.doesNotMatch(chartsSrc, /min-w-\[540px\]/);

  // Smooth monotone SVG path helper handles 12 months including zero-value months without NaN
  const svgPath = buildSmoothMonotoneSvgPath([
    { x: 40, y: 180 },
    { x: 90, y: 190 }, // zero-value baseline
    { x: 140, y: 190 },
    { x: 190, y: 60 },
    { x: 240, y: 120 }
  ]);
  assert.ok(svgPath.startsWith("M 40.00 180.00 C "));
  assert.ok(!svgPath.includes("NaN"));
  assert.equal(buildSmoothMonotoneSvgPath([]), "");
});


