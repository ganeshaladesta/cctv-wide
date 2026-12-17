import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildGeointProximityAlerts,
  buildSyncHealthMarqueeEvents,
  buildTelemetrySummaryItems,
  diffUnrasEventsToMarquee,
  formatWibTimestamp,
  GLOBAL_MARQUEE_EMPTY_TEXT,
  GLOBAL_MARQUEE_MAX_AGE_MS,
  mergeAndSortIntelligenceEvents,
  SYNC_LOG_MAX_AGE_MS
} from "../src/lib/global-intelligence-marquee.ts";

test("1 & 3. Empty initial load produces no fake events and empty state text is exact", () => {
  assert.equal(GLOBAL_MARQUEE_EMPTY_TEXT, "Tidak ada pembaruan operasional");
  const diffs = diffUnrasEventsToMarquee([], [{ id: "p-1", status: "ongoing" }]);
  assert.deepEqual(diffs, []);
});

test("2 & 4. Deduplication prevents repeated events and filters stale/expired logs", () => {
  const now = new Date("2026-12-17T04:00:00Z").getTime();
  const recentIso = new Date(now - 60_000).toISOString();
  const staleSyncIso = new Date(now - SYNC_LOG_MAX_AGE_MS - 60_000).toISOString();
  const expiredEventIso = new Date(now - GLOBAL_MARQUEE_MAX_AGE_MS - 60_000).toISOString();

  const syncEvents = buildSyncHealthMarqueeEvents(
    [
      {
        id: "old-fail",
        started_at: staleSyncIso,
        completed_at: staleSyncIso,
        status: "failed",
        triggered_by: "manual_admin",
        source_worksheet: "Table3",
        records_received: 0,
        records_processed: 0,
        records_created: 0,
        records_updated: 0,
        records_skipped: 0,
        records_failed: 1
      },
      {
        id: "new-fail",
        started_at: recentIso,
        completed_at: recentIso,
        status: "failed",
        triggered_by: "manual_admin",
        source_worksheet: "Table3",
        records_received: 0,
        records_processed: 0,
        records_created: 0,
        records_updated: 0,
        records_skipped: 0,
        records_failed: 1
      }
    ],
    now
  );
  assert.equal(syncEvents.length, 1);
  assert.equal(syncEvents[0].id, "sys-sync-fail:new-fail");

  const merged = mergeAndSortIntelligenceEvents(
    [
      ...syncEvents,
      {
        id: "expired-1",
        priority: "CRITICAL",
        category: "UNRAS",
        summary: "Old event",
        source: "UNRAS",
        occurredAt: expiredEventIso
      }
    ],
    syncEvents,
    now
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "sys-sync-fail:new-fail");
});

test("5. Priority sorting orders CRITICAL > HIGH > MEDIUM > INFO, then newest occurredAt", () => {
  const now = new Date("2026-12-17T04:00:00Z").getTime();
  const t1 = new Date(now - 120_000).toISOString();
  const t2 = new Date(now - 60_000).toISOString();

  const sorted = mergeAndSortIntelligenceEvents(
    [],
    [
      { id: "i1", priority: "INFO", category: "SYSTEM HEALTH", summary: "Info", source: "Sys", occurredAt: t2 },
      { id: "m1", priority: "MEDIUM", category: "UNRAS", summary: "Medium", source: "UNRAS", occurredAt: t2 },
      { id: "c1", priority: "CRITICAL", category: "GEOINT", summary: "Crit older", source: "GeoINT", occurredAt: t1 },
      { id: "c2", priority: "CRITICAL", category: "UNRAS", summary: "Crit newer", source: "UNRAS", occurredAt: t2 },
      { id: "h1", priority: "HIGH", category: "CCTV", summary: "High", source: "CCTV", occurredAt: t2 }
    ],
    now
  );

  assert.deepEqual(
    sorted.map((e) => e.id),
    ["c2", "c1", "h1", "m1", "i1"]
  );
});

test("6. Timestamp is formatted in WIB (UTC+7)", () => {
  assert.equal(formatWibTimestamp("2026-12-17T03:30:00Z"), "10:30 WIB");
});

test("7. UNRAS diffs & GeoINT Ring 1 alerts generate accurate actionable events", () => {
  const prev = [
    {
      id: "u-1",
      kode_unras: "U1816",
      tanggal: "2026-12-17",
      waktu_mulai: "09:00",
      status: "scheduled",
      lokasi: "Monas",
      isu_tuntutan: "Tuntutan 1"
    }
  ];
  const next = [
    {
      id: "u-1",
      kode_unras: "U1816",
      tanggal: "2026-12-17",
      waktu_mulai: "09:00",
      status: "ongoing",
      lokasi: "Monas",
      isu_tuntutan: "Tuntutan 1",
      validated_lat: -6.1805,
      validated_lng: 106.8225
    }
  ];

  const diffs = diffUnrasEventsToMarquee(prev, next, "2026-12-17T04:00:00Z");
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].priority, "CRITICAL");
  assert.equal(diffs[0].protestId, "u-1");

  const geoint = buildGeointProximityAlerts(
    next,
    [
      {
        id: "bi-1",
        office_name: "KPBI Thamrin",
        short_name: "KPBI",
        latitude: -6.181,
        longitude: 106.8228,
        validation_status: "verified"
      }
    ],
    "2026-12-17T04:00:00Z"
  );
  assert.equal(geoint.length, 1);
  assert.equal(geoint[0].category, "GEOINT");
  assert.equal(geoint[0].priority, "CRITICAL");
});

test("8-10. CommandCenter integrates GlobalIntelligenceMarquee below header with hover/focus pause and reduced motion", () => {
  const marqueeSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/global-intelligence-marquee.tsx"),
    "utf8"
  );
  const ccSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/command-center.tsx"),
    "utf8"
  );

  assert.match(marqueeSrc, /LIVE INTELLIGENCE/);
  assert.match(marqueeSrc, /animation-play-state:\s*paused/);
  assert.match(marqueeSrc, /usePrefersReducedMotion/);
  assert.match(ccSrc, /<GlobalIntelligenceMarquee/);
  assert.ok(
    ccSrc.indexOf("<ResponsiveHeader") < ccSrc.indexOf("<GlobalIntelligenceMarquee") &&
      ccSrc.indexOf("<GlobalIntelligenceMarquee") < ccSrc.indexOf("Command Center Workspace Tab Switcher"),
    "GlobalIntelligenceMarquee must sit directly below ResponsiveHeader and before dashboard content"
  );
});

test("11. Consolidated telemetry preserves Monitoring CCTV, Wilayah Terpantau, System Health and removes redundant cards/sidebar marquee", () => {
  const telemetry = buildTelemetrySummaryItems({
    totalCameras: 23356,
    onlineCameras: 21000,
    offlineCameras: 2356,
    totalProvinces: 38,
    totalCities: 412,
    totalSources: 54,
    syncStatusLabel: "Tersinkronisasi"
  });

  assert.equal(telemetry.length, 3);
  assert.equal(telemetry[0].label, "MONITORING CCTV");
  assert.match(telemetry[0].detail, /89\.9% Availability/);
  assert.equal(telemetry[1].label, "WILAYAH TERPANTAU");
  assert.match(telemetry[1].summary, /38 Provinsi/);
  assert.equal(telemetry[2].label, "SYSTEM HEALTH");
  assert.match(telemetry[2].summary, /54 Sumber/);
  assert.equal(telemetry[2].detail, "Tersinkronisasi");

  const brandingSrc = fs.readFileSync(path.join(process.cwd(), "src/components/branding.tsx"), "utf8");
  const overviewSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/executive/security-intelligence-overview.tsx"),
    "utf8"
  );

  assert.equal(brandingSrc.includes("sidebar-intelligence-marquee"), false);
  assert.equal(brandingSrc.includes("LiveIntelligenceMarquee"), false);
  assert.equal(overviewSrc.includes("Secondary Infrastructure Strip"), false);
  assert.equal(overviewSrc.includes("{operationalDate} WIB"), false);
  assert.ok(overviewSrc.includes("TOTAL KEGIATAN UNRAS"));
  assert.ok(overviewSrc.includes("UNRAS SELESAI"));
  assert.ok(overviewSrc.includes("ESTIMASI MASSA"));

  const marqueeSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/global-intelligence-marquee.tsx"),
    "utf8"
  );
  assert.equal((marqueeSrc.match(/global-marquee-empty/g) || []).length, 1);
  assert.equal((marqueeSrc.match(/GLOBAL_MARQUEE_EMPTY_TEXT/g) || []).length, 2); // 1 import + 1 empty state render
});

