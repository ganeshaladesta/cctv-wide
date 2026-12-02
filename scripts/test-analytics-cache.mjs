import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  ANALYTICS_CACHE_TTL_MS,
  AnalyticsApiError,
  clearAnalyticsCache,
  fetchAuthMeWithCache,
  fetchInfographicsWithCache,
  fetchPublicationsWithCache,
  getInfographicsCacheState,
  getPublicationsCacheState,
  invalidateAnalyticsDataCache,
  normalizeAnalyticsFilterKey,
  syncAnalyticsCacheUser
} from "../src/lib/analytics-cache.ts";
import { EMPTY_ANALYTICS_FILTERS } from "../src/lib/analytics-ui.ts";

function makeInfographicsPayload(versionNumber, distinctEvents) {
  return {
    data: {
      publication: {
        id: `pub-${versionNumber}`,
        version_number: versionNumber,
        published_by_id: "u1",
        published_by_name: "Admin",
        published_at: "2026-12-01T00:00:00Z",
        sources: { alliance: null, issue: null }
      },
      infographics: {
        totals: {
          total_distinct_events: distinctEvents,
          distinct_alliance_events: distinctEvents,
          distinct_issue_events: distinctEvents,
          total_alliance_rows: distinctEvents,
          total_issue_details: distinctEvents
        },
        dataset_period: { start_date: "2026-01-01", end_date: "2026-12-01", years: [2026] },
        monthly_events: [],
        timeline: [],
        alliance_distribution: [],
        issue_distribution: [],
        regional_distribution: [],
        provincial_distribution: [],
        kp_kpw_distribution: [],
        available_filters: {
          tahun: [2026],
          bulan: [],
          regional: [],
          provinsi: [],
          kp_kpw: [],
          kategori_aliansi: [],
          kategori_isu: []
        },
        data_quality: {
          warnings_count: 0,
          warnings: [],
          unmatched_in_issue_count: 0,
          unmatched_in_alliance_count: 0,
          unmatched_in_issue: [],
          unmatched_in_alliance: [],
          invalid_alliance_dates_count: 0,
          invalid_issue_dates_count: 0
        }
      }
    }
  };
}

function makePublicationsPayload(versionNumber) {
  return {
    data: {
      publications: [
        {
          publication_id: `pub-${versionNumber}`,
          version_number: versionNumber,
          is_active: true,
          published_at: "2026-12-01T00:00:00Z",
          published_by: { id: "u1", name: "Admin" },
          dataset_period: null,
          record_counts: { total_distinct_events: 10, alliance_rows: 10, issue_details: 10 },
          file_hashes: { alliance_sha256: "abc", issue_sha256: "def" },
          files: { alliance_file_name: "aliansi.csv", issue_file_name: "isu.csv" },
          last_rollback: null
        }
      ]
    }
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

test("1 & 2. First visit fetches once; navigation back within 5m uses fresh cache with 0 requests", async () => {
  clearAnalyticsCache();
  let calls = 0;
  const t0 = 1_000_000;
  const fetcher = async () => {
    calls += 1;
    return jsonResponse(makeInfographicsPayload(1, 42));
  };

  const first = await fetchInfographicsWithCache({
    filters: EMPTY_ANALYTICS_FILTERS,
    fetcher,
    now: t0
  });
  assert.equal(calls, 1);
  assert.equal(first.infographics?.totals.total_distinct_events, 42);

  // Simulate navigating away and returning 60s later
  const state = getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS, t0 + 60_000);
  assert.equal(state.status, "fresh");
  const second = await fetchInfographicsWithCache({
    filters: EMPTY_ANALYTICS_FILTERS,
    fetcher,
    now: t0 + 60_000
  });
  assert.equal(calls, 1);
  assert.equal(second.infographics?.totals.total_distinct_events, 42);
});

test("3. Concurrent requests for identical query deduplicate to a single network call", async () => {
  clearAnalyticsCache();
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return jsonResponse(makeInfographicsPayload(1, 99));
  };

  const [a, b, c] = await Promise.all([
    fetchInfographicsWithCache({ filters: EMPTY_ANALYTICS_FILTERS, fetcher, now: 1000 }),
    fetchInfographicsWithCache({ filters: EMPTY_ANALYTICS_FILTERS, fetcher, now: 1000 }),
    fetchInfographicsWithCache({ filters: EMPTY_ANALYTICS_FILTERS, fetcher, now: 1000 })
  ]);
  assert.equal(calls, 1);
  assert.equal(a.infographics?.totals.total_distinct_events, 99);
  assert.equal(b.infographics?.totals.total_distinct_events, 99);
  assert.equal(c.infographics?.totals.total_distinct_events, 99);
});

test("4 & 5. Cache expires after 5 minutes, serves stale immediately, and preserves stale data if revalidation fails", async () => {
  clearAnalyticsCache();
  assert.equal(ANALYTICS_CACHE_TTL_MS, 5 * 60 * 1000);
  const t0 = 5_000_000;
  let calls = 0;

  await fetchInfographicsWithCache({
    filters: EMPTY_ANALYTICS_FILTERS,
    fetcher: async () => {
      calls += 1;
      return jsonResponse(makeInfographicsPayload(1, 50));
    },
    now: t0
  });
  assert.equal(calls, 1);

  // Just before 5m -> fresh
  assert.equal(
    getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS, t0 + ANALYTICS_CACHE_TTL_MS - 1).status,
    "fresh"
  );

  // At 5m -> stale, but cached data is still returned immediately for SWR UI
  const staleState = getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS, t0 + ANALYTICS_CACHE_TTL_MS);
  assert.equal(staleState.status, "stale");
  assert.equal(staleState.data?.infographics?.totals.total_distinct_events, 50);

  // Background revalidation failure preserves previously cached data and throws AnalyticsApiError
  await assert.rejects(
    () =>
      fetchInfographicsWithCache({
        filters: EMPTY_ANALYTICS_FILTERS,
        forceRefresh: true,
        fetcher: async () => jsonResponse({ error: "Server busy" }, 500),
        now: t0 + ANALYTICS_CACHE_TTL_MS
      }),
    (err) => err instanceof AnalyticsApiError && err.status === 500
  );
  const preserved = getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS, t0 + ANALYTICS_CACHE_TTL_MS);
  assert.equal(preserved.data?.infographics?.totals.total_distinct_events, 50);

  // Successful revalidation updates cache
  const updated = await fetchInfographicsWithCache({
    filters: EMPTY_ANALYTICS_FILTERS,
    fetcher: async () => {
      calls += 1;
      return jsonResponse(makeInfographicsPayload(2, 77));
    },
    now: t0 + ANALYTICS_CACHE_TTL_MS + 100
  });
  assert.equal(calls, 2);
  assert.equal(updated.infographics?.totals.total_distinct_events, 77);
});

test("6. Filter combinations have independent, normalized cache entries", async () => {
  clearAnalyticsCache();
  const keyA = normalizeAnalyticsFilterKey({ tahun: " 2026 ", regional: "Jawa" });
  const keyB = normalizeAnalyticsFilterKey({ regional: "Jawa", tahun: "2026", provinsi: "" });
  assert.equal(keyA, keyB);

  const f1 = { ...EMPTY_ANALYTICS_FILTERS, tahun: "2026", regional: "Jawa" };
  const f2 = { ...EMPTY_ANALYTICS_FILTERS, tahun: "2026", regional: "Sumatera" };
  let calls = 0;

  await fetchInfographicsWithCache({
    filters: f1,
    fetcher: async () => {
      calls += 1;
      return jsonResponse(makeInfographicsPayload(1, 10));
    },
    now: 1000
  });
  await fetchInfographicsWithCache({
    filters: f2,
    fetcher: async () => {
      calls += 1;
      return jsonResponse(makeInfographicsPayload(1, 20));
    },
    now: 1000
  });
  assert.equal(calls, 2);

  // Switching back to f1 uses cached f1 without fetching
  const cachedF1 = await fetchInfographicsWithCache({
    filters: f1,
    fetcher: async () => {
      calls += 1;
      return jsonResponse(makeInfographicsPayload(1, 999));
    },
    now: 2000
  });
  assert.equal(calls, 2);
  assert.equal(cachedF1.infographics?.totals.total_distinct_events, 10);
});

test("7, 8 & 9. Publish, rollback, and manual reload invalidate dashboard & history and force fresh fetch", async () => {
  clearAnalyticsCache();
  let infoCalls = 0;
  let pubCalls = 0;

  await fetchInfographicsWithCache({
    filters: EMPTY_ANALYTICS_FILTERS,
    fetcher: async () => {
      infoCalls += 1;
      return jsonResponse(makeInfographicsPayload(1, 11));
    },
    now: 1000
  });
  await fetchPublicationsWithCache({
    fetcher: async () => {
      pubCalls += 1;
      return jsonResponse(makePublicationsPayload(1));
    },
    now: 1000
  });
  assert.equal(infoCalls, 1);
  assert.equal(pubCalls, 1);

  // Simulate publish / rollback / Muat Ulang invalidation
  invalidateAnalyticsDataCache();
  assert.equal(getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS, 2000).status, "miss");
  assert.equal(getPublicationsCacheState(1, 20, 2000).status, "miss");

  const nextInfo = await fetchInfographicsWithCache({
    filters: EMPTY_ANALYTICS_FILTERS,
    forceRefresh: true,
    fetcher: async () => {
      infoCalls += 1;
      return jsonResponse(makeInfographicsPayload(2, 88));
    },
    now: 2000
  });
  const nextPubs = await fetchPublicationsWithCache({
    forceRefresh: true,
    fetcher: async () => {
      pubCalls += 1;
      return jsonResponse(makePublicationsPayload(2));
    },
    now: 2000
  });
  assert.equal(infoCalls, 2);
  assert.equal(pubCalls, 2);
  assert.equal(nextInfo.publication?.version_number, 2);
  assert.equal(nextPubs[0].version_number, 2);
});

test("10. Logout, user identity change, and 401/403 responses clear cache", async () => {
  clearAnalyticsCache();
  await fetchAuthMeWithCache({
    fetcher: async () => jsonResponse({ user: { id: "user-1", role: "admin" } }),
    now: 1000
  });
  await fetchInfographicsWithCache({
    filters: EMPTY_ANALYTICS_FILTERS,
    fetcher: async () => jsonResponse(makeInfographicsPayload(1, 12)),
    now: 1000
  });
  assert.equal(getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS, 1500).status, "fresh");

  // Identity change clears data cache
  syncAnalyticsCacheUser({ id: "user-2", role: "viewer" });
  assert.equal(getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS, 1500).status, "miss");

  // Re-populate then simulate logout
  await fetchInfographicsWithCache({
    filters: EMPTY_ANALYTICS_FILTERS,
    fetcher: async () => jsonResponse(makeInfographicsPayload(1, 12)),
    now: 2000
  });
  clearAnalyticsCache();
  assert.equal(getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS, 2500).status, "miss");

  // 401 response is never cached and clears cache
  await fetchInfographicsWithCache({
    filters: EMPTY_ANALYTICS_FILTERS,
    fetcher: async () => jsonResponse(makeInfographicsPayload(1, 12)),
    now: 3000
  });
  await assert.rejects(
    () =>
      fetchInfographicsWithCache({
        filters: { ...EMPTY_ANALYTICS_FILTERS, tahun: "2026" },
        fetcher: async () => jsonResponse({ error: "Unauthorized" }, 401),
        now: 3100
      }),
    (err) => err instanceof AnalyticsApiError && err.status === 401
  );
  assert.equal(getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS, 3200).status, "miss");
});

test("11. Old in-flight requests invalidated mid-flight cannot overwrite newer cache or state", async () => {
  clearAnalyticsCache();
  let resolveSlow;
  const slowPromise = fetchInfographicsWithCache({
    filters: EMPTY_ANALYTICS_FILTERS,
    fetcher: () =>
      new Promise((resolve) => {
        resolveSlow = resolve;
      }),
    now: 1000
  });

  // Invalidate while slow request is still in-flight (e.g. publish/rollback/reload)
  invalidateAnalyticsDataCache();

  // Newer request resolves first with v2
  await fetchInfographicsWithCache({
    filters: EMPTY_ANALYTICS_FILTERS,
    fetcher: async () => jsonResponse(makeInfographicsPayload(2, 200)),
    now: 2000
  });

  // Now the old slow request resolves with v1
  resolveSlow(jsonResponse(makeInfographicsPayload(1, 1)));
  await slowPromise.catch(() => {});

  const state = getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS, 2500);
  assert.equal(state.status, "fresh");
  assert.equal(state.data?.infographics?.totals.total_distinct_events, 200);

  // Also verify dashboard source uses sequence guards, cache invalidation, and logout clearing
  const dashboardSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/analytics/analytics-dashboard.tsx"),
    "utf8"
  );
  const brandingSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/branding.tsx"),
    "utf8"
  );
  assert.match(dashboardSrc, /infographicsSeqRef/);
  assert.match(dashboardSrc, /invalidateAnalyticsDataCache/);
  assert.match(brandingSrc, /clearAnalyticsCache/);
});

