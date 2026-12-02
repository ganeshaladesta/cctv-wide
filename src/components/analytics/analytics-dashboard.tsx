"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  Calendar,
  Compass,
  Database,
  FileText,
  Filter,
  Layers,
  RefreshCw,
  ShieldAlert,
  TrendingUp
} from "lucide-react";
import type { UserRole } from "@/lib/types/protests";
import {
  EMPTY_ANALYTICS_FILTERS,
  OFFICIAL_UNRAS_2026_NARRATIVE,
  buildTwelveMonthSeries,
  canImportAnalytics,
  computeWavePeak,
  type AnalyticsFilterState,
  type AnalyticsInfographicsData
} from "@/lib/analytics-ui";
import { MonthlyTrendChart } from "@/components/analytics/analytics-charts";
import {
  AnalyticsApiError,
  fetchAuthMeWithCache,
  fetchInfographicsWithCache,
  getAuthMeCacheState,
  getInfographicsCacheState,
  invalidateAnalyticsDataCache
} from "@/lib/analytics-cache";

export function AnalyticsDashboard() {
  const initialInfographics = getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS);
  const initialAuthMe = getAuthMeCacheState();

  const [userRole, setUserRole] = useState<UserRole | null>(
    initialAuthMe.data?.role ?? null
  );
  const [filters, setFilters] = useState<AnalyticsFilterState>(
    EMPTY_ANALYTICS_FILTERS
  );
  const [infographicsData, setInfographicsData] =
    useState<AnalyticsInfographicsData | null>(initialInfographics.data);
  const [loadingInfographics, setLoadingInfographics] = useState(
    initialInfographics.status === "miss"
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const authAbortRef = useRef<AbortController | null>(null);
  const infographicsSeqRef = useRef(0);

  const fetchUserRole = useCallback(async () => {
    const cached = getAuthMeCacheState();
    if (cached.status === "fresh" && cached.data) {
      setUserRole(cached.data.role ?? null);
      return;
    }
    if (cached.status === "stale" && cached.data) {
      setUserRole(cached.data.role ?? null);
    }

    authAbortRef.current?.abort();
    const controller = new AbortController();
    authAbortRef.current = controller;
    try {
      const user = await fetchAuthMeWithCache({
        forceRefresh: cached.status === "stale",
        signal: controller.signal
      });
      if (!controller.signal.aborted) {
        setUserRole(user.role ?? null);
      }
    } catch {
      // Middleware / API handles unauthenticated state
    }
  }, []);

  const fetchInfographics = useCallback(
    async (activeFilters: AnalyticsFilterState, forceRefresh = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++infographicsSeqRef.current;

      const cached = forceRefresh ? null : getInfographicsCacheState(activeFilters);

      if (cached && cached.status === "fresh" && cached.data) {
        setInfographicsData(cached.data);
        setLoadingInfographics(false);
        setErrorMsg(null);
        return;
      }

      const staleData = cached?.status === "stale" ? cached.data : null;
      const isStaleRevalidation = Boolean(staleData);
      if (staleData) {
        setInfographicsData(staleData);
        setLoadingInfographics(false);
      } else {
        setLoadingInfographics(true);
      }
      setErrorMsg(null);

      try {
        const data = await fetchInfographicsWithCache({
          filters: activeFilters,
          forceRefresh: forceRefresh || isStaleRevalidation,
          signal: controller.signal
        });
        if (controller.signal.aborted || seq !== infographicsSeqRef.current) return;
        setInfographicsData(data);
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (controller.signal.aborted || seq !== infographicsSeqRef.current) return;
        if (err instanceof AnalyticsApiError) {
          setErrorMsg(err.message);
        } else {
          setErrorMsg("Gagal memuat data analisis & infografis.");
        }
      } finally {
        if (abortRef.current === controller && seq === infographicsSeqRef.current) {
          setLoadingInfographics(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    fetchUserRole();
    return () => {
      abortRef.current?.abort();
      authAbortRef.current?.abort();
    };
  }, [fetchUserRole]);

  useEffect(() => {
    fetchInfographics(filters, false);
  }, [filters, fetchInfographics]);

  const refreshExecutive = useCallback(async () => {
    invalidateAnalyticsDataCache();
    await fetchInfographics(filters, true);
  }, [filters, fetchInfographics]);

  const pub = infographicsData?.publication ?? null;
  const g = infographicsData?.infographics ?? null;
  const twelveMonthSeries = useMemo(
    () => buildTwelveMonthSeries(g?.monthly_events ?? []),
    [g?.monthly_events]
  );
  const activeMonthsCount = useMemo(
    () => twelveMonthSeries.filter((m) => m.distinctEvents > 0).length,
    [twelveMonthSeries]
  );
  const wave1Peak = useMemo(
    () =>
      computeWavePeak(
        twelveMonthSeries,
        OFFICIAL_UNRAS_2026_NARRATIVE.waves[0].months
      ),
    [twelveMonthSeries]
  );
  const wave2Peak = useMemo(
    () =>
      computeWavePeak(
        twelveMonthSeries,
        OFFICIAL_UNRAS_2026_NARRATIVE.waves[1].months
      ),
    [twelveMonthSeries]
  );

  const maxAllianceEvents = Math.max(
    1,
    ...(g?.alliance_distribution ?? []).map((a) => a.distinct_events)
  );
  const maxIssueDetails = Math.max(
    1,
    ...(g?.issue_distribution ?? []).map((i) => i.detail_count)
  );

  return (
    <div className="space-y-6">
      {/* Executive Page Header */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                ANALISIS DINAMIKA UNJUK RASA TAHUN 2026
              </h1>
              {pub && (
                <span className="rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-0.5 text-[11px] font-mono font-semibold text-emerald-300 shrink-0">
                  Edisi v{pub.version_number}
                </span>
              )}
            </div>
            <h2 className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-sky-400 mt-1">
              {OFFICIAL_UNRAS_2026_NARRATIVE.mainTheme}
            </h2>
            <p className="text-xs text-slate-300 mt-1">
              {OFFICIAL_UNRAS_2026_NARRATIVE.subtitle}
              {g?.dataset_period?.start_date && g?.dataset_period?.end_date && (
                <>
                  {" · "}
                  Periode Data:{" "}
                  <span className="font-mono text-slate-100">
                    {g.dataset_period.start_date} s/d {g.dataset_period.end_date}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={refreshExecutive}
            disabled={loadingInfographics}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loadingInfographics ? "animate-spin" : ""}`}
            />
            <span>Muat Ulang</span>
          </button>

          {canImportAnalytics(userRole) && (
            <Link
              href="/analytics/manage"
              data-testid="analytics-manage-link"
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-semibold text-white"
            >
              <Database className="w-3.5 h-3.5" />
              <span>Manajemen Dataset</span>
            </Link>
          )}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-sm text-rose-200"
        >
          <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Filter Bar */}
      {g && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/85 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <Filter className="w-3.5 h-3.5 text-sky-400" />
              <span>Filter Analisis</span>
            </div>
            <button
              type="button"
              onClick={() => setFilters(EMPTY_ANALYTICS_FILTERS)}
              className="text-xs text-sky-400 hover:text-sky-300"
            >
              Reset Filter
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
            <select
              aria-label="Filter Tahun"
              value={filters.tahun}
              onChange={(e) => setFilters((f) => ({ ...f, tahun: e.target.value }))}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-200"
            >
              <option value="">Semua Tahun</option>
              {g.available_filters.tahun.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter Bulan"
              value={filters.urutan_bulan}
              onChange={(e) =>
                setFilters((f) => ({ ...f, urutan_bulan: e.target.value }))
              }
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-200"
            >
              <option value="">Semua Bulan</option>
              {g.available_filters.bulan.map((m) => (
                <option
                  key={`${m.urutan_bulan}-${m.bulan}`}
                  value={String(m.urutan_bulan)}
                >
                  {m.bulan}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter Regional"
              value={filters.regional}
              onChange={(e) =>
                setFilters((f) => ({ ...f, regional: e.target.value }))
              }
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-200"
            >
              <option value="">Semua Regional</option>
              {g.available_filters.regional.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter Provinsi"
              value={filters.provinsi}
              onChange={(e) =>
                setFilters((f) => ({ ...f, provinsi: e.target.value }))
              }
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-200"
            >
              <option value="">Semua Provinsi</option>
              {g.available_filters.provinsi.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter KP/KPw"
              value={filters.kp_kpw}
              onChange={(e) =>
                setFilters((f) => ({ ...f, kp_kpw: e.target.value }))
              }
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-200"
            >
              <option value="">Semua KP/KPw</option>
              {g.available_filters.kp_kpw.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter Kategori Aliansi"
              value={filters.kategori_aliansi}
              onChange={(e) =>
                setFilters((f) => ({ ...f, kategori_aliansi: e.target.value }))
              }
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-200"
            >
              <option value="">Semua Aliansi</option>
              {g.available_filters.kategori_aliansi.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter Kategori Isu"
              value={filters.kategori_isu}
              onChange={(e) =>
                setFilters((f) => ({ ...f, kategori_isu: e.target.value }))
              }
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-200"
            >
              <option value="">Semua Isu</option>
              {g.available_filters.kategori_isu.map((i) => (
                <option key={i} value={i}>
                  {i}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* Loading Skeleton */}
      {loadingInfographics && !g && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={idx}
              className="h-24 rounded-2xl border border-slate-800 bg-slate-900/70 animate-pulse"
            />
          ))}
        </div>
      )}

      {/* Empty State */}
      {!loadingInfographics && !g && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-10 text-center space-y-3">
          <Layers className="w-8 h-8 text-slate-500 mx-auto" />
          <h2 className="text-base font-semibold text-white">
            Data Analisis Belum Tersedia
          </h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Belum ada laporan analisis yang dipublikasikan untuk ditampilkan pada dashboard eksekutif.
          </p>
        </div>
      )}

      {/* Executive Analytical Sections */}
      {g && (
        <>
          {/* 1. Executive KPI Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Total Kejadian UNRAS
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono text-white">
                {g.totals.total_distinct_events.toLocaleString("id-ID")}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Kejadian unik terealisasi &amp; tertangani
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Partisipasi Aliansi
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono text-sky-300">
                {g.totals.total_alliance_rows.toLocaleString("id-ID")}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Total keterlibatan elemen aliansi
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Total Butir Isu
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono text-indigo-300">
                {g.totals.total_issue_details.toLocaleString("id-ID")}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Rincian tuntutan yang diangkat
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Bulan Mengandung Kejadian
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono text-emerald-300">
                {activeMonthsCount} / 12
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Cakupan Januari–Desember
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Periode Pelaporan
              </p>
              <p className="mt-1.5 text-sm font-semibold font-mono text-slate-100">
                {g.dataset_period.start_date && g.dataset_period.end_date
                  ? `${g.dataset_period.start_date} s/d ${g.dataset_period.end_date}`
                  : g.dataset_period.years.join(", ") || "—"}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Rentang waktu pelaporan aktif
              </p>
            </div>
          </div>

          {/* 2. Two Major Mobilization Waves */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {[
              { meta: OFFICIAL_UNRAS_2026_NARRATIVE.waves[0], peak: wave1Peak },
              { meta: OFFICIAL_UNRAS_2026_NARRATIVE.waves[1], peak: wave2Peak }
            ].map(({ meta, peak }) => (
              <div
                key={meta.id}
                data-testid={`analytics-${meta.id}`}
                className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-sky-400" />
                    <h2 className="text-sm font-bold text-white">
                      {meta.title} ({meta.period})
                    </h2>
                  </div>
                  {peak.available ? (
                    <span className="rounded-full bg-sky-500/15 border border-sky-500/35 px-2.5 py-0.5 text-xs font-mono font-semibold text-sky-300">
                      Puncak: {peak.peakLabel} ({peak.eventCount} kejadian)
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-800 border border-slate-700 px-2.5 py-0.5 text-[11px] text-slate-400">
                      {peak.peakLabel}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {meta.narrative}
                </p>
              </div>
            ))}
          </div>

          {/* 3. Monthly Event Trend + Event Timeline */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/90 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-sm font-bold text-white">
                    Tren Kejadian Bulanan (Januari – Desember)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Kejadian unik per bulan; bulan puncak ditandai biru terang.
                  </p>
                </div>
              </div>
              <MonthlyTrendChart series={twelveMonthSeries} />
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 flex flex-col">
              <div className="flex items-center gap-2 mb-3">
                <Calendar className="w-4 h-4 text-sky-400" />
                <h2 className="text-sm font-bold text-white">Timeline Kejadian</h2>
              </div>
              <div className="flex-1 max-h-64 overflow-y-auto space-y-1.5 pr-1">
                {g.timeline.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Tidak ada kejadian pada filter aktif.
                  </p>
                ) : (
                  g.timeline.map((t) => (
                    <div
                      key={t.date}
                      className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-1.5 text-xs"
                    >
                      <span className="font-mono text-slate-300">{t.date}</span>
                      <span className="font-mono font-semibold text-sky-300">
                        {t.distinct_events} kejadian
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* 4. Alliance Distribution & Issue Distribution */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-3">
              <div>
                <h2 className="text-sm font-bold text-white">Distribusi Aliansi</h2>
                <p className="text-xs text-slate-400">
                  Jumlah kejadian unik dan total keterlibatan per kategori aliansi.
                </p>
              </div>
              <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                {g.alliance_distribution.map((item) => {
                  const widthPct = Math.round(
                    (item.distinct_events / maxAllianceEvents) * 100
                  );
                  return (
                    <div key={item.kategori_aliansi} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-200 font-medium truncate pr-2">
                          {item.kategori_aliansi}
                        </span>
                        <span className="font-mono text-slate-300 shrink-0">
                          <strong className="text-white">
                            {item.distinct_events}
                          </strong>{" "}
                          kejadian
                          <span className="text-slate-500">
                            {" "}
                            ({item.row_count} partisipasi)
                          </span>
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-sky-500"
                          style={{ width: `${Math.max(3, widthPct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-3">
              <div>
                <h2 className="text-sm font-bold text-white">Distribusi Isu</h2>
                <p className="text-xs text-slate-400">
                  Perbandingan{" "}
                  <span className="text-indigo-300 font-medium">
                    Jumlah Butir Isu
                  </span>{" "}
                  dan{" "}
                  <span className="text-emerald-300 font-medium">
                    Kejadian Unik
                  </span>
                  .
                </p>
              </div>
              <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                {g.issue_distribution.map((item) => {
                  const widthPct = Math.round(
                    (item.detail_count / maxIssueDetails) * 100
                  );
                  return (
                    <div key={item.kategori_isu} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="text-slate-200 font-medium truncate">
                          {item.kategori_isu}
                        </span>
                        <span className="font-mono shrink-0 text-[11px]">
                          <strong className="text-indigo-300">
                            {item.detail_count}
                          </strong>{" "}
                          butir ·{" "}
                          <strong className="text-emerald-300">
                            {item.unique_event_count}
                          </strong>{" "}
                          kejadian unik
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-indigo-500"
                          style={{ width: `${Math.max(3, widthPct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 5. Regional and Provincial Distribution */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-3">
              <h2 className="text-sm font-bold text-white">
                Distribusi Regional
              </h2>
              <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
                {g.regional_distribution.map((r, idx) => (
                  <div
                    key={`${r.regional ?? idx}`}
                    className="flex justify-between rounded-lg bg-slate-950/60 border border-slate-800/80 px-3 py-2"
                  >
                    <span className="text-slate-200">{r.regional}</span>
                    <span className="font-mono text-sky-300 font-semibold">
                      {r.distinct_events} kejadian
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-3">
              <h2 className="text-sm font-bold text-white">
                Distribusi Provinsi
              </h2>
              <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
                {g.provincial_distribution.slice(0, 12).map((p, idx) => (
                  <div
                    key={`${p.provinsi ?? idx}`}
                    className="flex justify-between rounded-lg bg-slate-950/60 border border-slate-800/80 px-3 py-2"
                  >
                    <span className="text-slate-200">{p.provinsi}</span>
                    <span className="font-mono text-slate-100 font-semibold">
                      {p.distinct_events} kejadian
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 6. Issue Characteristics per Period */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-4">
            <div>
              <h2 className="text-sm font-bold text-white">
                Pergeseran Karakteristik Isu Sepanjang Tahun
              </h2>
              <p className="text-xs text-slate-400">
                {OFFICIAL_UNRAS_2026_NARRATIVE.referencePeriodLabel}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {OFFICIAL_UNRAS_2026_NARRATIVE.issueCharacteristics.map((item) => (
                <div
                  key={item.period}
                  className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-1.5"
                >
                  <p className="text-[11px] font-mono font-semibold uppercase tracking-wider text-sky-400">
                    {item.period}
                  </p>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* 7. Analytical Conclusion & Monitoring Priorities */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-sky-400" />
                <h2 className="text-sm font-bold text-white">
                  Kesimpulan Analitis
                </h2>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                {OFFICIAL_UNRAS_2026_NARRATIVE.conclusion}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Compass className="w-4 h-4 text-emerald-400" />
                <h2 className="text-sm font-bold text-white">Arah Pemantauan</h2>
              </div>
              <ul className="space-y-2 text-xs text-slate-200">
                {OFFICIAL_UNRAS_2026_NARRATIVE.monitoringDirections.map(
                  (dir) => (
                    <li
                      key={dir}
                      className="flex items-center gap-2 rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
                      <span>{dir}</span>
                    </li>
                  )
                )}
              </ul>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
