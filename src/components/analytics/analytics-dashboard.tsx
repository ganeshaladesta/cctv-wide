"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Upload,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Check,
  RotateCcw,
  Filter,
  Calendar,
  Layers,
  ShieldAlert,
  Loader2,
  TrendingUp,
  FileText,
  Compass
} from "lucide-react";
import type { UserRole } from "@/lib/types/protests";
import {
  EMPTY_ANALYTICS_FILTERS,
  OFFICIAL_UNRAS_2026_NARRATIVE,
  buildTwelveMonthSeries,
  canImportAnalytics,
  canRollbackAnalytics,
  computeWavePeak,
  formatShortHash,
  mapAnalyticsApiError,
  type AnalyticsFilterState,
  type AnalyticsInfographicsData,
  type AnalyticsPublicationHistoryItem
} from "@/lib/analytics-ui";
import { MonthlyTrendChart } from "@/components/analytics/analytics-charts";
import { AnalyticsImportModal } from "@/components/analytics/analytics-import-modal";
import {
  AnalyticsApiError,
  fetchAuthMeWithCache,
  fetchInfographicsWithCache,
  fetchPublicationsWithCache,
  getAuthMeCacheState,
  getInfographicsCacheState,
  getPublicationsCacheState,
  invalidateAnalyticsDataCache
} from "@/lib/analytics-cache";

export function AnalyticsDashboard() {
  const initialInfographics = getInfographicsCacheState(EMPTY_ANALYTICS_FILTERS);
  const initialPublications = getPublicationsCacheState(1, 20);
  const initialAuthMe = getAuthMeCacheState();

  const [userRole, setUserRole] = useState<UserRole | null>(
    initialAuthMe.data?.role ?? null
  );
  const [filters, setFilters] = useState<AnalyticsFilterState>(EMPTY_ANALYTICS_FILTERS);
  const [infographicsData, setInfographicsData] = useState<AnalyticsInfographicsData | null>(
    initialInfographics.data
  );
  const [publications, setPublications] = useState<AnalyticsPublicationHistoryItem[]>(
    initialPublications.data ?? []
  );
  const [loadingInfographics, setLoadingInfographics] = useState(
    initialInfographics.status === "miss"
  );
  const [loadingHistory, setLoadingHistory] = useState(
    initialPublications.status === "miss"
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState<AnalyticsPublicationHistoryItem | null>(null);
  const [rollingBack, setRollingBack] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const publicationsAbortRef = useRef<AbortController | null>(null);
  const authAbortRef = useRef<AbortController | null>(null);
  const infographicsSeqRef = useRef(0);
  const publicationsSeqRef = useRef(0);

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
        // Render stale cache immediately and revalidate in the background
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

  const fetchPublications = useCallback(async (forceRefresh = false) => {
    publicationsAbortRef.current?.abort();
    const controller = new AbortController();
    publicationsAbortRef.current = controller;
    const seq = ++publicationsSeqRef.current;

    const cached = forceRefresh ? null : getPublicationsCacheState(1, 20);

    if (cached && cached.status === "fresh" && cached.data) {
      setPublications(cached.data);
      setLoadingHistory(false);
      return;
    }

    const staleList = cached?.status === "stale" ? cached.data : null;
    const isStaleRevalidation = Boolean(staleList);
    if (staleList) {
      setPublications(staleList);
      setLoadingHistory(false);
    } else {
      setLoadingHistory(true);
    }

    try {
      const list = await fetchPublicationsWithCache({
        page: 1,
        limit: 20,
        forceRefresh: forceRefresh || isStaleRevalidation,
        signal: controller.signal
      });
      if (controller.signal.aborted || seq !== publicationsSeqRef.current) return;
      setPublications(list);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (controller.signal.aborted || seq !== publicationsSeqRef.current) return;
      if (err instanceof AnalyticsApiError) {
        setErrorMsg((prev) => prev || err.message);
      } else {
        setErrorMsg((prev) => prev || "Gagal memuat riwayat publikasi.");
      }
    } finally {
      if (
        publicationsAbortRef.current === controller &&
        seq === publicationsSeqRef.current
      ) {
        setLoadingHistory(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchUserRole();
    fetchPublications(false);
    return () => {
      abortRef.current?.abort();
      publicationsAbortRef.current?.abort();
      authAbortRef.current?.abort();
    };
  }, [fetchUserRole, fetchPublications]);

  useEffect(() => {
    fetchInfographics(filters, false);
  }, [filters, fetchInfographics]);

  const refreshAll = useCallback(async () => {
    invalidateAnalyticsDataCache();
    await Promise.all([fetchInfographics(filters, true), fetchPublications(true)]);
  }, [filters, fetchInfographics, fetchPublications]);

  async function handleCopyHash(hash: string) {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHash(hash);
      setTimeout(() => setCopiedHash((prev) => (prev === hash ? null : prev)), 1500);
    } catch {}
  }

  async function confirmRollback() {
    if (!rollbackTarget || rollingBack) return;
    setRollingBack(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/analytics/publications/${rollbackTarget.publication_id}/activate`,
        {
          method: "POST",
          credentials: "same-origin"
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(mapAnalyticsApiError(res.status, json.error));
        return;
      }
      setRollbackTarget(null);
      await refreshAll();
    } catch {
      setErrorMsg("Gagal mengaktifkan publikasi sebelumnya.");
    } finally {
      setRollingBack(false);
    }
  }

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
    () => computeWavePeak(twelveMonthSeries, OFFICIAL_UNRAS_2026_NARRATIVE.waves[0].months),
    [twelveMonthSeries]
  );
  const wave2Peak = useMemo(
    () => computeWavePeak(twelveMonthSeries, OFFICIAL_UNRAS_2026_NARRATIVE.waves[1].months),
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
      {/* Page Header */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-sky-400">
              {OFFICIAL_UNRAS_2026_NARRATIVE.mainTitle}
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-0.5">
              <h1 className="text-lg font-bold text-white">
                {OFFICIAL_UNRAS_2026_NARRATIVE.mainTheme}
              </h1>
              {pub && (
                <span className="rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-0.5 text-[11px] font-mono font-semibold text-emerald-300">
                  Versi Aktif v{pub.version_number}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              {OFFICIAL_UNRAS_2026_NARRATIVE.subtitle}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              {OFFICIAL_UNRAS_2026_NARRATIVE.referencePeriodLabel}
              {g?.dataset_period?.start_date && g?.dataset_period?.end_date && (
                <>
                  {" · "}
                  Cakupan Data Aktif:{" "}
                  <span className="font-mono text-slate-200">
                    {g.dataset_period.start_date} s/d {g.dataset_period.end_date}
                  </span>
                </>
              )}
              {pub && (
                <>
                  {" · "}
                  Dipublikasikan {new Date(pub.published_at).toLocaleString("id-ID")} oleh{" "}
                  <span className="text-slate-200">{pub.published_by_name}</span>.
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={refreshAll}
            disabled={loadingInfographics}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingInfographics ? "animate-spin" : ""}`} />
            <span>Muat Ulang</span>
          </button>

          {canImportAnalytics(userRole) && (
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              data-testid="analytics-open-import"
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-semibold text-white"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Dataset</span>
            </button>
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
              <span>Filter Infografis</span>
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
              onChange={(e) => setFilters((f) => ({ ...f, urutan_bulan: e.target.value }))}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-200"
            >
              <option value="">Semua Bulan</option>
              {g.available_filters.bulan.map((m) => (
                <option key={`${m.urutan_bulan}-${m.bulan}`} value={String(m.urutan_bulan)}>
                  {m.bulan}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter Regional"
              value={filters.regional}
              onChange={(e) => setFilters((f) => ({ ...f, regional: e.target.value }))}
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
              onChange={(e) => setFilters((f) => ({ ...f, provinsi: e.target.value }))}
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
              onChange={(e) => setFilters((f) => ({ ...f, kp_kpw: e.target.value }))}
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
              onChange={(e) => setFilters((f) => ({ ...f, kategori_aliansi: e.target.value }))}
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
              onChange={(e) => setFilters((f) => ({ ...f, kategori_isu: e.target.value }))}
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
            Belum Ada Publikasi Analytics Aktif
          </h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Unggah dan publikasikan pasangan file aliansi.csv dan isu.csv untuk menampilkan infografis UNRAS.
          </p>
        </div>
      )}

      {/* Main Dashboard Sections */}
      {g && (
        <>
          {/* A. KPI Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Total Kejadian UNRAS
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono text-white">
                {g.totals.total_distinct_events.toLocaleString("id-ID")}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">COUNT(DISTINCT ID UNRAS)</p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Total Baris Aliansi
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono text-sky-300">
                {g.totals.total_alliance_rows.toLocaleString("id-ID")}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Baris pada aliansi.csv</p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Total Butir Isu
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono text-indigo-300">
                {g.totals.total_issue_details.toLocaleString("id-ID")}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Baris detail pada isu.csv</p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Bulan Mengandung Kejadian
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono text-emerald-300">
                {activeMonthsCount} / 12
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Cakupan Januari–Desember</p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Periode Pelaporan Dataset
              </p>
              <p className="mt-1.5 text-sm font-semibold font-mono text-slate-100">
                {g.dataset_period.start_date && g.dataset_period.end_date
                  ? `${g.dataset_period.start_date} s/d ${g.dataset_period.end_date}`
                  : g.dataset_period.years.join(", ") || "—"}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Berdasarkan tanggal dataset</p>
            </div>
          </div>

          {/* Two Major Mobilization Waves (Dynamic Peaks + Official PDF Narrative) */}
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

          {/* B. Monthly Event Trend + E. Event Timeline */}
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
                  <p className="text-xs text-slate-500">Tidak ada tanggal valid pada filter aktif.</p>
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

          {/* C. Alliance Distribution & D. Issue Distribution */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-3">
              <div>
                <h2 className="text-sm font-bold text-white">Distribusi Aliansi</h2>
                <p className="text-xs text-slate-400">
                  Jumlah kejadian unik (ID UNRAS) dan total baris per kategori aliansi.
                </p>
              </div>
              <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                {g.alliance_distribution.map((item) => {
                  const widthPct = Math.round((item.distinct_events / maxAllianceEvents) * 100);
                  return (
                    <div key={item.kategori_aliansi} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-200 font-medium truncate pr-2">
                          {item.kategori_aliansi}
                        </span>
                        <span className="font-mono text-slate-300 shrink-0">
                          <strong className="text-white">{item.distinct_events}</strong> kejadian
                          <span className="text-slate-500"> ({item.row_count} baris)</span>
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
                  Membedakan <span className="text-indigo-300 font-medium">Jumlah Butir Isu</span>{" "}
                  dengan <span className="text-emerald-300 font-medium">Kejadian UNRAS Unik</span>.
                </p>
              </div>
              <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                {g.issue_distribution.map((item) => {
                  const widthPct = Math.round((item.detail_count / maxIssueDetails) * 100);
                  return (
                    <div key={item.kategori_isu} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="text-slate-200 font-medium truncate">
                          {item.kategori_isu}
                        </span>
                        <span className="font-mono shrink-0 text-[11px]">
                          <strong className="text-indigo-300">{item.detail_count}</strong> butir ·{" "}
                          <strong className="text-emerald-300">{item.unique_event_count}</strong>{" "}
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

          {/* Regional, Provincial, KP/KPw + F. Data Quality */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-3">
              <h2 className="text-sm font-bold text-white">Distribusi Wilayah (Regional &amp; KP/KPw)</h2>
              <div className="space-y-2 max-h-60 overflow-y-auto text-xs">
                {g.regional_distribution.map((r, idx) => (
                  <div
                    key={`${r.regional ?? idx}`}
                    className="flex justify-between rounded-lg bg-slate-950/60 border border-slate-800/80 px-3 py-1.5"
                  >
                    <span className="text-slate-200">{r.regional}</span>
                    <span className="font-mono text-sky-300 font-semibold">{r.distinct_events}</span>
                  </div>
                ))}
              </div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 pt-1">
                Top Provinsi
              </p>
              <div className="space-y-1.5 max-h-36 overflow-y-auto text-xs">
                {g.provincial_distribution.slice(0, 8).map((p, idx) => (
                  <div key={`${p.provinsi ?? idx}`} className="flex justify-between text-slate-300">
                    <span>{p.provinsi}</span>
                    <span className="font-mono text-slate-100">{p.distinct_events}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-4">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400" />
                <h2 className="text-sm font-bold text-white">Indikator Kualitas Data</h2>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <p className="text-slate-400">Record Sumber</p>
                  <p className="mt-1 text-lg font-mono font-bold text-white">
                    {g.data_quality.total_source_records ??
                      g.totals.total_alliance_rows + g.totals.total_issue_details}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <p className="text-slate-400">Record Memenuhi Syarat</p>
                  <p className="mt-1 text-lg font-mono font-bold text-emerald-300">
                    {g.data_quality.eligible_records ??
                      g.totals.total_alliance_rows + g.totals.total_issue_details}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <p className="text-slate-400">Record Dikecualikan</p>
                  <p className="mt-1 text-lg font-mono font-bold text-rose-300">
                    {g.data_quality.excluded_records ?? 0}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <p className="text-slate-400">Event Dikecualikan</p>
                  <p className="mt-1 text-lg font-mono font-bold text-amber-300">
                    {g.data_quality.excluded_distinct_event_ids ?? 0}
                  </p>
                </div>
              </div>

              {g.data_quality.excluded_by_status &&
                Object.keys(g.data_quality.excluded_by_status).length > 0 && (
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                    <p className="font-semibold text-slate-300 mb-1.5">
                      Record Aliansi Dikecualikan per Status:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {Object.entries(g.data_quality.excluded_by_status).map(([st, count]) => (
                        <span
                          key={st}
                          className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-rose-200"
                        >
                          {st}: {count}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <p className="text-slate-400">ID Unik Aliansi</p>
                  <p className="mt-1 text-lg font-mono font-bold text-white">
                    {g.totals.distinct_alliance_events}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <p className="text-slate-400">ID Unik Isu</p>
                  <p className="mt-1 text-lg font-mono font-bold text-white">
                    {g.totals.distinct_issue_events}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <p className="text-slate-400">Hanya di Aliansi</p>
                  <p className="mt-1 text-lg font-mono font-bold text-amber-300">
                    {g.data_quality.unmatched_in_alliance_count}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <p className="text-slate-400">Hanya di Isu</p>
                  <p className="mt-1 text-lg font-mono font-bold text-amber-300">
                    {g.data_quality.unmatched_in_issue_count}
                  </p>
                </div>
              </div>

              {(g.data_quality.unmatched_in_alliance.length > 0 ||
                g.data_quality.unmatched_in_issue.length > 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-amber-500/25 bg-amber-950/20 p-3">
                    <p className="font-semibold text-amber-300 mb-1">
                      ID UNRAS hanya di aliansi.csv:
                    </p>
                    <p className="font-mono text-slate-300 break-all">
                      {g.data_quality.unmatched_in_alliance.join(", ") || "—"}
                    </p>
                  </div>
                  <div className="rounded-lg border border-amber-500/25 bg-amber-950/20 p-3">
                    <p className="font-semibold text-amber-300 mb-1">
                      ID UNRAS hanya di isu.csv:
                    </p>
                    <p className="font-mono text-slate-300 break-all">
                      {g.data_quality.unmatched_in_issue.join(", ") || "—"}
                    </p>
                  </div>
                </div>
              )}

              {g.data_quality.warnings.length > 0 && (
                <div className="max-h-36 overflow-y-auto space-y-1 text-xs">
                  {g.data_quality.warnings.slice(0, 20).map((w, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-slate-300"
                    >
                      <span className="font-mono text-amber-300">[{w.code}]</span> {w.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Issue Characteristics per Period (Official PDF Structure) */}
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

          {/* Analytical Conclusion & Monitoring Directions */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-sky-400" />
                <h2 className="text-sm font-bold text-white">Kesimpulan Analitis</h2>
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
                {OFFICIAL_UNRAS_2026_NARRATIVE.monitoringDirections.map((dir) => (
                  <li
                    key={dir}
                    className="flex items-center gap-2 rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span>{dir}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}

      {/* Publication History */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white">Riwayat Publikasi Analytics</h2>
            <p className="text-xs text-slate-400">
              Seluruh versi terpublikasi beserta hash SHA-256 sumber CSV.
            </p>
          </div>
        </div>

        {loadingHistory ? (
          <div className="h-24 rounded-xl bg-slate-800/40 animate-pulse" />
        ) : publications.length === 0 ? (
          <p className="text-xs text-slate-500">Belum ada riwayat publikasi.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 uppercase tracking-wider text-[11px]">
                  <th className="py-2.5 pr-4">Versi</th>
                  <th className="py-2.5 pr-4">Waktu Publikasi</th>
                  <th className="py-2.5 pr-4">Publisher</th>
                  <th className="py-2.5 pr-4">Periode</th>
                  <th className="py-2.5 pr-4">Jumlah Record</th>
                  <th className="py-2.5 pr-4">Hash File (SHA-256)</th>
                  <th className="py-2.5 pr-4">Status</th>
                  {canRollbackAnalytics(userRole) && <th className="py-2.5 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-slate-200">
                {publications.map((item) => (
                  <tr key={item.publication_id}>
                    <td className="py-3 pr-4 font-mono font-bold text-white">
                      v{item.version_number}
                    </td>
                    <td className="py-3 pr-4 font-mono text-slate-300">
                      {new Date(item.published_at).toLocaleString("id-ID")}
                    </td>
                    <td className="py-3 pr-4">{item.published_by.name}</td>
                    <td className="py-3 pr-4 font-mono text-slate-300">
                      {item.dataset_period?.start_date && item.dataset_period?.end_date
                        ? `${item.dataset_period.start_date} – ${item.dataset_period.end_date}`
                        : "—"}
                    </td>
                    <td className="py-3 pr-4 font-mono">
                      {item.record_counts.total_distinct_events} kejadian ·{" "}
                      {item.record_counts.alliance_rows} aliansi ·{" "}
                      {item.record_counts.issue_details} isu
                    </td>
                    <td className="py-3 pr-4 font-mono text-[11px] space-y-1">
                      {item.file_hashes.alliance_sha256 && (
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-400">A:</span>
                          <span>{formatShortHash(item.file_hashes.alliance_sha256)}</span>
                          <button
                            type="button"
                            onClick={() => handleCopyHash(item.file_hashes.alliance_sha256!)}
                            aria-label="Salin hash aliansi"
                            className="text-slate-400 hover:text-sky-300"
                          >
                            {copiedHash === item.file_hashes.alliance_sha256 ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      )}
                      {item.file_hashes.issue_sha256 && (
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-400">I:</span>
                          <span>{formatShortHash(item.file_hashes.issue_sha256)}</span>
                          <button
                            type="button"
                            onClick={() => handleCopyHash(item.file_hashes.issue_sha256!)}
                            aria-label="Salin hash isu"
                            className="text-slate-400 hover:text-sky-300"
                          >
                            {copiedHash === item.file_hashes.issue_sha256 ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      {item.is_active ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                          <CheckCircle2 className="w-3 h-3" />
                          Aktif
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] text-slate-400">
                          Arsip
                        </span>
                      )}
                    </td>
                    {canRollbackAnalytics(userRole) && (
                      <td className="py-3 text-right">
                        {!item.is_active && (
                          <button
                            type="button"
                            onClick={() => setRollbackTarget(item)}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-300"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Aktifkan
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Admin/Operator Import Modal */}
      {canImportAnalytics(userRole) && (
        <AnalyticsImportModal
          isOpen={importOpen}
          onClose={() => setImportOpen(false)}
          onPublished={refreshAll}
        />
      )}

      {/* Admin Rollback Confirmation Modal */}
      {rollbackTarget && canRollbackAnalytics(userRole) && (
        <div
          className="fixed inset-0 z-[750] bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4 text-slate-100 shadow-2xl">
            <h3 className="text-base font-bold text-white">
              Konfirmasi Rollback Publikasi
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Aktifkan kembali publikasi{" "}
              <strong className="font-mono text-amber-300">
                v{rollbackTarget.version_number}
              </strong>{" "}
              (dipublikasikan oleh {rollbackTarget.published_by.name})? Riwayat publikasi lainnya tetap tersimpan.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRollbackTarget(null)}
                disabled={rollingBack}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs text-slate-300"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={confirmRollback}
                disabled={rollingBack}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {rollingBack && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Ya, Aktifkan Versi Ini
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

