import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildMarqueeItemsFromSyncLogs,
  MARQUEE_EMPTY_TEXT,
  MARQUEE_MAX_AGE_MS,
  mergeMarqueeItems
} from "../src/lib/intelligence-marquee.ts";

test("1. Empty state text is exact and no dummy events are generated", () => {
  assert.equal(MARQUEE_EMPTY_TEXT, "Tidak ada pembaruan operasional");
  const items = buildMarqueeItemsFromSyncLogs([], Date.now());
  assert.deepEqual(items, []);
});

test("2. Stale logs (> 30m) and unchanged no-op syncs are excluded", () => {
  const now = new Date("2026-12-17T10:30:00Z").getTime();
  const staleIso = new Date(now - MARQUEE_MAX_AGE_MS - 60_000).toISOString();
  const recentIso = new Date(now - 60_000).toISOString();

  const items = buildMarqueeItemsFromSyncLogs(
    [
      {
        id: "stale-fail",
        started_at: staleIso,
        completed_at: staleIso,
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
        id: "noop-success",
        started_at: recentIso,
        completed_at: recentIso,
        status: "success",
        triggered_by: "manual_admin",
        source_worksheet: "Table3",
        records_received: 10,
        records_processed: 10,
        records_created: 0,
        records_updated: 0,
        records_skipped: 10,
        records_failed: 0
      }
    ],
    now
  );

  assert.equal(items.length, 0);
});

test("3. Actionable recent events are extracted and strictly deduplicated", () => {
  const now = new Date("2026-12-17T10:30:00Z").getTime();
  const recentIso = new Date(now - 30_000).toISOString();

  const batch1 = buildMarqueeItemsFromSyncLogs(
    [
      {
        id: "log-fail-1",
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
        records_failed: 0
      }
    ],
    now
  );
  assert.equal(batch1.length, 1);
  assert.equal(batch1[0].severity, "critical");

  // Polling returns the exact same log again -> must not duplicate
  const merged = mergeMarqueeItems(batch1, batch1);
  assert.equal(merged.length, 1);
});

test("4. Sidebar marquee supports hover/focus pause and prefers-reduced-motion", () => {
  const brandingSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/branding.tsx"),
    "utf8"
  );
  assert.match(brandingSrc, /data-testid="sidebar-intelligence-marquee"/);
  assert.match(brandingSrc, /animation-play-state:\s*paused/);
  assert.match(brandingSrc, /prefersReducedMotion/);
  assert.match(brandingSrc, /MARQUEE_EMPTY_TEXT/);
});

