"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  Building2,
  Calendar,
  Compass,
  Database,
  FileText,
  HardHat,
  Info,
  Layers,
  Leaf,
  RefreshCw,
  Scale,
  ShieldAlert,
  Target,
  Users
} from "lucide-react";
import type { UserRole } from "@/lib/types/protests";
import {
  OFFICIAL_UNRAS_2026_NARRATIVE,
  buildTwelveMonthSeries,
  canImportAnalytics,
  computeWavePeak,
  getDefaultExecutiveAnalyticsFilters,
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

const MONTH_NAMES_ID = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember"
];

function formatDatasetPeriodLabel(
  period:
    | {
        start_date: string | null;
        end_date: string | null;
        years: number[];
      }
    | undefined,
  fallbackYear: string
): string {
  if (period?.start_date && period?.end_date) {
    const startMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period.start_date);
    const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period.end_date);
    if (startMatch && endMatch) {
      const sYear = startMatch[1];
      const sMonth = MONTH_NAMES_ID[Number(startMatch[2]) - 1];
      const eYear = endMatch[1];
      const eMonth = MONTH_NAMES_ID[Number(endMatch[2]) - 1];
      if (sMonth && eMonth) {
        if (sYear === eYear) {
          return sMonth === eMonth ? `${sMonth} ${sYear}` : `${sMonth}–${eMonth} ${sYear}`;
        }
        return `${sMonth} ${sYear}–${eMonth} ${eYear}`;
      }
    }
    return `${period.start_date} s/d ${period.end_date}`;
  }
  if (period?.years && period.years.length > 0) {
    return period.years.join(", ");
  }
  return fallbackYear;
}

const TIMELINE_ICONS = [Calendar, Scale, Users, Leaf] as const;
const MONITORING_ICONS = [Building2, HardHat, Layers, Leaf, Users] as const;

export function AnalyticsDashboard() {
  const [filters] = useState<AnalyticsFilterState>(() =>
    getDefaultExecutiveAnalyticsFilters()
  );
  const initialInfographics = getInfographicsCacheState(filters);
  const initialAuthMe = getAuthMeCacheState();

  const [userRole, setUserRole] = useState<UserRole | null>(
    initialAuthMe.data?.role ?? null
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
      const reqSeq = ++infographicsSeqRef.current;

      const cacheState = forceRefresh
        ? { status: "miss" as const, data: null }
        : getInfographicsCacheState(activeFilters);

      if (cacheState.status === "fresh" && cacheState.data) {
        setInfographicsData(cacheState.data);
        setLoadingInfographics(false);
        setErrorMsg(null);
        return;
      }

      if (cacheState.status === "stale" && cacheState.data) {
        setInfographicsData(cacheState.data);
        setLoadingInfographics(false);
        setErrorMsg(null);
      } else {
        setLoadingInfographics(true);
        setErrorMsg(null);
      }

      try {
        const res = await fetchInfographicsWithCache({
          filters: activeFilters,
          forceRefresh: forceRefresh || cacheState.status === "stale",
          signal: controller.signal
        });
        if (!controller.signal.aborted && reqSeq === infographicsSeqRef.current) {
          setInfographicsData(res);
        }
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        if (err instanceof AnalyticsApiError && (err.status === 401 || err.status === 403)) {
          setErrorMsg(err.message);
          return;
        }
        if (cacheState.status !== "stale") {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Gagal memuat data analisis & infografis."
          );
        }
      } finally {
        if (!controller.signal.aborted && reqSeq === infographicsSeqRef.current) {
          setLoadingInfographics(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    void fetchUserRole();
    return () => {
      authAbortRef.current?.abort();
      abortRef.current?.abort();
    };
  }, [fetchUserRole]);

  useEffect(() => {
    void fetchInfographics(filters);
  }, [filters, fetchInfographics]);

  const refreshExecutive = useCallback(() => {
    invalidateAnalyticsDataCache();
    void fetchInfographics(filters, true);
  }, [fetchInfographics, filters]);

  const g = infographicsData?.infographics ?? null;

  const twelveMonthSeries = useMemo(
    () => buildTwelveMonthSeries(g?.monthly_events ?? []),
    [g?.monthly_events]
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

  const activePeriodLabel = useMemo(
    () => formatDatasetPeriodLabel(g?.dataset_period, filters.tahun),
    [g?.dataset_period, filters.tahun]
  );

  const maxAllianceCount = Math.max(
    1,
    ...(g?.alliance_distribution ?? []).map((a) => a.row_count)
  );
  const maxIssueDetails = Math.max(
    1,
    ...(g?.issue_distribution ?? []).map((i) => i.detail_count)
  );

  const wave1Heading =
    wave1Peak.available && !wave1Peak.isTie
      ? `PUNCAK ${wave1Peak.peakMonths[0].toUpperCase()}`
      : "PUNCAK JUNI";
  const wave2Heading =
    wave2Peak.available && !wave2Peak.isTie
      ? `PUNCAK ${wave2Peak.peakMonths[0].toUpperCase()}`
      : "PUNCAK OKTOBER";

  const hasPublishedDataForYear =
    Boolean(g) &&
    ((g?.totals.total_distinct_events ?? 0) > 0 ||
      (g?.totals.total_alliance_rows ?? 0) > 0 ||
      (g?.totals.total_issue_details ?? 0) > 0);

  return (
    <div className="space-y-4">
      {/* A. Report Header */}
      <div className="rounded-2xl border border-sky-500/25 bg-gradient-to-r from-[#091326] via-[#0b1830] to-[#0d203d] px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shadow-[0_8px_30px_rgba(2,12,27,0.5)]">
        <div className="min-w-0 space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-sky-400">
            ANALYTICAL INTELLIGENCE
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
            ANALISIS DINAMIKA UNJUK RASA 2026
          </h1>
          <p className="text-xs sm:text-sm text-slate-300">
            Tren kejadian, karakteristik aliansi, dan distribusi isu.
            {g && (
              <>
                {" | "}
                <span className="text-slate-200 font-medium">{activePeriodLabel}</span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={refreshExecutive}
            disabled={loadingInfographics}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-slate-900/80 hover:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 disabled:opacity-50 transition-colors"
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
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors"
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

      {/* Loading Skeleton */}
      {loadingInfographics && !g && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-3 h-44 rounded-2xl border border-sky-500/20 bg-slate-900/70 animate-pulse" />
          <div className="xl:col-span-3 h-44 rounded-2xl border border-sky-500/20 bg-slate-900/70 animate-pulse" />
          <div className="md:col-span-2 xl:col-span-6 h-44 rounded-2xl border border-sky-500/20 bg-slate-900/70 animate-pulse" />
        </div>
      )}

      {/* Empty State: No active publication */}
      {!loadingInfographics && !g && (
        <div className="rounded-2xl border border-sky-500/25 bg-[#091326]/90 p-10 text-center space-y-3">
          <Layers className="w-8 h-8 text-slate-500 mx-auto" />
          <h2 className="text-base font-semibold text-white">
            Data Analisis Belum Tersedia
          </h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Belum ada laporan analisis yang dipublikasikan untuk ditampilkan pada dashboard eksekutif.
          </p>
        </div>
      )}

      {/* Empty State: Active publication has no data for current WIB year */}
      {!loadingInfographics && g && !hasPublishedDataForYear && (
        <div
          data-testid="analytics-empty-year-state"
          className="rounded-2xl border border-sky-500/25 bg-[#091326]/90 p-10 text-center space-y-3"
        >
          <Layers className="w-8 h-8 text-slate-500 mx-auto" />
          <h2 className="text-base font-semibold text-white">
            Data Analisis Tahun {filters.tahun} Belum Tersedia
          </h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Belum ada data unjuk rasa terealisasi yang dipublikasikan untuk tahun {filters.tahun}.
          </p>
        </div>
      )}

      {/* Executive Analytical Layout */}
      {g && hasPublishedDataForYear && (
        <>
          {/* B. Two Mobilization Wave Panels + C. Monthly Event Trend */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-4">
            {/* Wave I: Puncak Juni */}
            <div
              data-testid="analytics-wave-1"
              className="xl:col-span-3 rounded-2xl border border-sky-500/30 bg-[#091326]/95 p-5 flex flex-col justify-between gap-3"
            >
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sky-400">
                  <Calendar className="w-4 h-4 shrink-0" />
                  <h2 className="text-xs font-bold uppercase tracking-wider text-sky-300">
                    {wave1Heading}
                  </h2>
                </div>

                <div className="flex items-end justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <span className="text-4xl font-extrabold font-mono text-white leading-none">
                      {wave1Peak.available ? wave1Peak.eventCount : 0}
                    </span>
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                      KEJADIAN
                    </span>
                  </div>
                  <svg
                    viewBox="0 0 80 32"
                    className="w-20 h-8 shrink-0"
                    aria-hidden="true"
                  >
                    <defs>
                      <linearGradient id="wave1Grad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.35" />
                        <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    <path
                      d="M2 26 L22 20 L40 23 L58 6 L78 16 L78 32 L2 32 Z"
                      fill="url(#wave1Grad)"
                    />
                    <path
                      d="M2 26 L22 20 L40 23 L58 6 L78 16"
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>

                <div>
                  <span className="inline-flex items-center rounded-full border border-sky-400/50 bg-sky-500/15 px-3 py-1 text-[11px] font-semibold text-sky-300">
                    Gelombang Pertama
                  </span>
                </div>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">
                Didominasi isu ekonomi, ketenagakerjaan, dan kebijakan pemerintah.
              </p>
            </div>

            {/* Wave II: Puncak Oktober */}
            <div
              data-testid="analytics-wave-2"
              className="xl:col-span-3 rounded-2xl border border-amber-500/35 bg-[#091326]/95 p-5 flex flex-col justify-between gap-3"
            >
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-amber-400">
                  <Calendar className="w-4 h-4 shrink-0" />
                  <h2 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                    {wave2Heading}
                  </h2>
                </div>

                <div className="flex items-end justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <span className="text-4xl font-extrabold font-mono text-white leading-none">
                      {wave2Peak.available ? wave2Peak.eventCount : 0}
                    </span>
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                      KEJADIAN
                    </span>
                  </div>
                  <svg
                    viewBox="0 0 80 32"
                    className="w-20 h-8 shrink-0"
                    aria-hidden="true"
                  >
                    <defs>
                      <linearGradient id="wave2Grad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.35" />
                        <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    <path
                      d="M2 28 L20 22 L38 24 L58 6 L78 14 L78 32 L2 32 Z"
                      fill="url(#wave2Grad)"
                    />
                    <path
                      d="M2 28 L20 22 L38 24 L58 6 L78 14"
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>

                <div>
                  <span className="inline-flex items-center rounded-full border border-amber-400/50 bg-amber-500/15 px-3 py-1 text-[11px] font-semibold text-amber-300">
                    Gelombang Kedua
                  </span>
                </div>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">
                Didominasi isu politik, pemilu, demokrasi, dan tata kelola pemerintahan.
              </p>
            </div>

            {/* C. Monthly Event Trend */}
            <div className="md:col-span-2 xl:col-span-6 rounded-2xl border border-sky-500/25 bg-[#091326]/95 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-sky-400 shrink-0" />
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                      TREN KEJADIAN TEREALISASI
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      {activePeriodLabel}
                    </p>
                  </div>
                </div>
              </div>
              <MonthlyTrendChart
                series={twelveMonthSeries}
                wave1PeakMonths={wave1Peak.peakMonths}
                wave2PeakMonths={wave2Peak.peakMonths}
              />
            </div>
          </div>

          {/* D. Alliance Distribution & E. Issue Distribution */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* D. Karakteristik Aliansi */}
            <div className="rounded-2xl border border-sky-500/25 bg-[#091326]/95 p-5 space-y-4">
              <div className="flex items-start gap-2.5">
                <Users className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                    KARAKTERISTIK ALIANSI
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Jumlah keterlibatan dalam kejadian unjuk rasa ({filters.tahun}).
                  </p>
                </div>
              </div>

              <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                {g.alliance_distribution.map((item) => {
                  const widthPct = Math.round(
                    (item.row_count / maxAllianceCount) * 100
                  );
                  return (
                    <div
                      key={item.kategori_aliansi}
                      title={`${item.kategori_aliansi}: ${item.row_count} keterlibatan (${item.distinct_events} kejadian unik)`}
                      className="grid grid-cols-12 items-center gap-3 text-xs"
                    >
                      <span className="col-span-5 sm:col-span-5 text-slate-200 font-medium truncate text-right">
                        {item.kategori_aliansi}
                      </span>
                      <div className="col-span-7 sm:col-span-7 flex items-center gap-2.5">
                        <div className="flex-1 h-3.5 rounded bg-slate-800/80 overflow-hidden">
                          <div
                            className="h-full rounded bg-gradient-to-r from-sky-600 to-cyan-400"
                            style={{ width: `${Math.max(4, widthPct)}%` }}
                          />
                        </div>
                        <span className="font-mono font-bold text-white w-9 text-right shrink-0">
                          {item.row_count}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* E. Distribusi Isu */}
            <div className="rounded-2xl border border-sky-500/25 bg-[#091326]/95 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-start gap-2.5">
                  <Target className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                      DISTRIBUSI ISU
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      Jumlah kemunculan isu dalam kejadian unjuk rasa ({filters.tahun}).
                    </p>
                  </div>
                </div>

                <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                  {g.issue_distribution.map((item) => {
                    const widthPct = Math.round(
                      (item.detail_count / maxIssueDetails) * 100
                    );
                    return (
                      <div
                        key={item.kategori_isu}
                        title={`${item.kategori_isu}: ${item.detail_count} detail isu (${item.unique_event_count} kejadian unik)`}
                        className="grid grid-cols-12 items-center gap-3 text-xs"
                      >
                        <span className="col-span-6 text-slate-200 font-medium truncate text-right">
                          {item.kategori_isu}
                        </span>
                        <div className="col-span-6 flex items-center gap-2.5">
                          <div className="flex-1 h-3.5 rounded bg-slate-800/80 overflow-hidden">
                            <div
                              className="h-full rounded bg-gradient-to-r from-sky-600 to-cyan-400"
                              style={{ width: `${Math.max(4, widthPct)}%` }}
                            />
                          </div>
                          <span className="font-mono font-bold text-white w-9 text-right shrink-0">
                            {item.detail_count}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-center gap-1.5 pt-2 border-t border-slate-800/80 text-[11px] text-slate-400">
                <Info className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>Jumlah detail isu, bukan jumlah kejadian unik</span>
              </div>
            </div>
          </div>

          {/* F. Issue Characteristics Timeline */}
          <div className="rounded-2xl border border-sky-500/25 bg-[#091326]/95 p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-400 shrink-0" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                PERGESERAN KARAKTERISTIK ISU
              </h2>
            </div>

            {/* Horizontal timeline connector line */}
            <div className="relative hidden lg:grid lg:grid-cols-4 gap-3.5 pt-1">
              <div
                aria-hidden="true"
                className="absolute left-[12.5%] right-[12.5%] top-2.5 h-0.5 bg-sky-500/40"
              />
              {OFFICIAL_UNRAS_2026_NARRATIVE.issueCharacteristics.map((item) => (
                <div key={item.period} className="relative flex justify-center">
                  <span className="h-3 w-3 rounded-full bg-sky-400 ring-4 ring-[#091326]" />
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {OFFICIAL_UNRAS_2026_NARRATIVE.issueCharacteristics.map((item, idx) => {
                const IconComp = TIMELINE_ICONS[idx % TIMELINE_ICONS.length];
                return (
                  <div
                    key={item.period}
                    className="rounded-xl border border-sky-500/20 bg-slate-950/60 p-4 space-y-2"
                  >
                    <div className="flex items-start gap-2">
                      <IconComp className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
                      <p className="text-[11px] font-bold uppercase tracking-wider text-sky-300 leading-snug">
                        {item.period}
                      </p>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* G. Conclusion and Monitoring */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 rounded-2xl border border-sky-500/25 bg-[#091326]/95 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                  KESIMPULAN ANALISIS
                </h2>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                {OFFICIAL_UNRAS_2026_NARRATIVE.conclusion}
              </p>
            </div>

            <div className="lg:col-span-5 rounded-2xl border border-sky-500/25 bg-[#091326]/95 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Compass className="w-4 h-4 text-sky-400 shrink-0" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                  ARAH PEMANTAUAN
                </h2>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2.5">
                {OFFICIAL_UNRAS_2026_NARRATIVE.monitoringDirections.map(
                  (dir, idx) => {
                    const IconComp = MONITORING_ICONS[idx % MONITORING_ICONS.length];
                    return (
                      <div
                        key={dir}
                        className="rounded-xl border border-sky-500/20 bg-slate-950/60 p-3 flex flex-col items-center text-center justify-center gap-2"
                      >
                        <IconComp className="w-4 h-4 text-sky-400 shrink-0" />
                        <span className="text-[11px] font-medium text-slate-200 leading-snug">
                          {dir}.
                        </span>
                      </div>
                    );
                  }
                )}
              </div>
            </div>
          </div>

          {/* H. Source Footer */}
          <div className="text-right text-[11px] italic text-slate-400 px-1">
            Sumber: Data kejadian unjuk rasa terealisasi, {activePeriodLabel}
          </div>
        </>
      )}
    </div>
  );
}
