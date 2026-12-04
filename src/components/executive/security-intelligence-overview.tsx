"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Calendar,
  CheckCircle2,
  Compass,
  Heart,
  Layers,
  Radio,
  RefreshCw,
  ShieldAlert,
  Users,
  Video
} from "lucide-react";
import { Camera, DashboardStats } from "@/lib/types";
import {
  DailyUnrasSituationOverview,
  ProtestEvent,
  ProtestStats
} from "@/lib/types/protests";
import { normalizeProtestStatus } from "@/lib/unras-helpers";
import { useFavorites } from "@/lib/hooks";
import { DashboardTab } from "@/components/branding";
import { ProgramsCard } from "@/components/motion-ui";
import CCTVPlayer from "@/components/cctv-player";

interface SecurityIntelligenceOverviewProps {
  cctvStats: DashboardStats;
  unrasStats: ProtestStats | null;
  protestEvents: ProtestEvent[];
  dailyOverview?: DailyUnrasSituationOverview | null;
  operationalDate: string;
  totalSources: number;
  mapElement: React.ReactNode;
  onSelectTab: (tab: DashboardTab) => void;
  onSelectProtest: (protestId: string) => void;
  onSelectCamera?: (camera: Camera) => void;
  isInitialUnrasLoading?: boolean;
  isInitialSourcesLoading?: boolean;
}

const STATUS_PRIORITY: Record<string, number> = {
  ongoing: 0,
  monitoring: 1,
  scheduled: 2,
  completed: 3
};

function getStatusBadge(status: string) {
  const norm = normalizeProtestStatus(status);
  if (norm === "ongoing") {
    return {
      label: "BERLANGSUNG",
      dotClass: "bg-red-400",
      badgeClass: "ee-badge-critical"
    };
  }
  if (norm === "monitoring") {
    return {
      label: "DALAM PEMANTAUAN",
      dotClass: "bg-amber-400",
      badgeClass: "ee-badge-warning"
    };
  }
  if (norm === "scheduled") {
    return {
      label: "TERJADWAL",
      dotClass: "bg-sky-400",
      badgeClass: "bg-sky-500/15 border border-sky-400/40 text-sky-300"
    };
  }
  return {
    label: "SELESAI",
    dotClass: "bg-emerald-400",
    badgeClass: "ee-badge-healthy"
  };
}

export function SecurityIntelligenceOverview({
  cctvStats,
  protestEvents,
  dailyOverview,
  operationalDate,
  totalSources,
  mapElement,
  onSelectTab,
  onSelectProtest,
  onSelectCamera,
  isInitialUnrasLoading = false,
  isInitialSourcesLoading = false
}: SecurityIntelligenceOverviewProps) {
  const { favorites, hydrated: favoritesHydrated } = useFavorites();
  const [favoriteCameras, setFavoriteCameras] = useState<Camera[]>([]);
  const [loadingFavorites, setLoadingFavorites] = useState(false);
  const [favoritesError, setFavoritesError] = useState<string | null>(null);
  const [favoritesRetryTick, setFavoritesRetryTick] = useState(0);
  const [isCompactFullscreen, setIsCompactFullscreen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const evaluateViewport = () => {
      const isDesktop = window.innerWidth >= 1280;
      const isFullViewportHeight =
        Boolean(document.fullscreenElement) ||
        window.innerHeight >= window.screen.height - 6 ||
        window.innerHeight >= 1000;
      setIsCompactFullscreen(isDesktop && isFullViewportHeight);
    };
    evaluateViewport();
    window.addEventListener("resize", evaluateViewport);
    document.addEventListener("fullscreenchange", evaluateViewport);
    return () => {
      window.removeEventListener("resize", evaluateViewport);
      document.removeEventListener("fullscreenchange", evaluateViewport);
    };
  }, []);

  const topFavoriteIds = useMemo(
    () => favorites.slice(0, 4).map((f) => f.cameraId),
    [favorites]
  );
  const topFavoriteIdsKey = topFavoriteIds.join(",");

  useEffect(() => {
    if (!favoritesHydrated) return;
    if (!topFavoriteIdsKey) {
      setFavoriteCameras([]);
      setLoadingFavorites(false);
      setFavoritesError(null);
      return;
    }

    const controller = new AbortController();
    setLoadingFavorites(true);
    setFavoritesError(null);

    fetch(
      `/api/cameras?ids=${encodeURIComponent(topFavoriteIdsKey)}&limit=all`,
      { signal: controller.signal }
    )
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        const list: Camera[] = Array.isArray(json?.data) ? json.data : [];
        const byId = new Map(list.map((c) => [c.id, c]));
        const ordered = topFavoriteIdsKey
          .split(",")
          .map((id) => byId.get(id))
          .filter((cam): cam is Camera => Boolean(cam));
        setFavoriteCameras(ordered);
        setLoadingFavorites(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setFavoritesError(
          err instanceof Error ? err.message : "Gagal memuat kamera favorit."
        );
        setLoadingFavorites(false);
      });

    return () => controller.abort();
  }, [favoritesHydrated, topFavoriteIdsKey, favoritesRetryTick]);
  // Deduplicate authoritative UNRAS events by canonical event id
  const distinctEvents = useMemo(() => {
    const byId = new Map<string, ProtestEvent>();
    for (const ev of protestEvents) {
      if (ev.id && !byId.has(ev.id)) {
        byId.set(ev.id, ev);
      }
    }
    return Array.from(byId.values());
  }, [protestEvents]);

  const totalEventsCount = dailyOverview ? dailyOverview.total_events : distinctEvents.length;
  const ongoingCount = distinctEvents.filter(
    (p) => normalizeProtestStatus(p.status) === "ongoing"
  ).length;
  const monitoringCount = distinctEvents.filter(
    (p) => normalizeProtestStatus(p.status) === "monitoring"
  ).length;
  const scheduledCount = distinctEvents.filter(
    (p) => normalizeProtestStatus(p.status) === "scheduled"
  ).length;
  const completedCount = distinctEvents.filter(
    (p) => normalizeProtestStatus(p.status) === "completed"
  ).length;

  // Aggregate authoritative crowd estimates (never treat null as zero)
  const crowdStats = useMemo(() => {
    let total = 0;
    let validCount = 0;
    for (const ev of distinctEvents) {
      const val = ev.actual_crowd_size ?? ev.estimasi_massa_source;
      if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
        total += val;
        validCount += 1;
      }
    }
    if (validCount === 0 && distinctEvents.length === 0 && dailyOverview && dailyOverview.total_estimated_crowd > 0) {
      return { hasEstimate: true, total: dailyOverview.total_estimated_crowd };
    }
    return { hasEstimate: validCount > 0, total };
  }, [distinctEvents, dailyOverview]);

  const estimatedCrowdDisplay = crowdStats.hasEstimate
    ? `±${crowdStats.total.toLocaleString("id-ID")}`
    : "—";

  const uptimePct =
    cctvStats.total_cameras > 0
      ? ((cctvStats.online_cameras / cctvStats.total_cameras) * 100).toFixed(1)
      : "0.0";

  const feedEvents = useMemo(() => {
    return [...distinctEvents].sort((a, b) => {
      const pa = STATUS_PRIORITY[normalizeProtestStatus(a.status)] ?? 9;
      const pb = STATUS_PRIORITY[normalizeProtestStatus(b.status)] ?? 9;
      if (pa !== pb) return pa - pb;
      return (b.tanggal || "").localeCompare(a.tanggal || "");
    });
  }, [distinctEvents]);

  // Real time-of-day distribution of active protestEvents (06:00 - 21:00 WIB in 3h buckets)
  const activityBuckets = useMemo(() => {
    const labels = ["06", "09", "12", "15", "18", "21"];
    const counts = [0, 0, 0, 0, 0, 0];
    for (const p of protestEvents) {
      const m = /(\d{1,2})[:.]\d{2}/.exec(p.waktu_mulai || "");
      const hour = m ? Number(m[1]) : 9;
      const idx = Math.min(5, Math.max(0, Math.floor((hour - 6) / 3)));
      counts[idx] += 1;
    }
    return labels.map((label, i) => ({ label, count: counts[i] }));
  }, [protestEvents]);

  const activityMax = Math.max(1, ...activityBuckets.map((b) => b.count));
  const activityPoints = activityBuckets.map((b, idx) => {
    const x = 16 + (idx * 248) / Math.max(1, activityBuckets.length - 1);
    const y = 62 - (b.count / activityMax) * 44;
    return { x, y, ...b };
  });
  const activityLinePath = activityPoints
    .map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");
  const activityAreaPath =
    activityPoints.length > 0
      ? `${activityLinePath} L ${activityPoints[activityPoints.length - 1].x.toFixed(1)} 64 L ${activityPoints[0].x.toFixed(1)} 64 Z`
      : "";

  const syncedCount = protestEvents.filter((p) => Boolean(p.status_sumber)).length;

  return (
    <section
      data-testid="security-intelligence-overview"
      data-compact-fullscreen={isCompactFullscreen ? "true" : "false"}
      className={`w-full px-2.5 sm:px-4 lg:px-6 ${isCompactFullscreen ? "py-1.5" : "py-3"}`}
    >
      <div className={`max-w-[1600px] w-full mx-auto ${isCompactFullscreen ? "space-y-2" : "space-y-3.5"}`}>
      {/* Top Overview Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="hidden sm:flex items-center gap-1 pt-1 shrink-0" aria-hidden="true">
            <span className="h-6 w-1.5 -skew-x-12 rounded-sm bg-sky-400" />
            <span className="h-6 w-1.5 -skew-x-12 rounded-sm bg-cyan-300/80" />
            <span className="h-6 w-1.5 -skew-x-12 rounded-sm bg-blue-500/70" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-white">
              SITUASI UNJUK RASA
            </h1>
            <p className="text-xs text-[#98A4B8]">
              Pemantauan Unjuk Rasa • Monitoring CCTV • Intelijen Situasional
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/25 bg-[#091428]/90 px-3 py-1.5 text-xs font-mono text-slate-200">
            <Calendar className="w-3.5 h-3.5 text-sky-400" />
            <span>{operationalDate} WIB</span>
          </span>
        </div>
      </div>

      {/* Row 1: Primary UNRAS Operational KPI Strip */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 ${isCompactFullscreen ? "gap-2" : "gap-3"}`}>
        {/* KPI 1: TOTAL KEGIATAN UNRAS */}
        <ProgramsCard
          index={0}
          enableShimmer
          onClick={() => onSelectTab("protests")}
          className={`rounded-2xl ee-tech-panel border-sky-400/35 ${isCompactFullscreen ? "p-2.5" : "p-3.5"} cursor-pointer hover:border-sky-400/65 transition-all`}
        >
          <div className="flex items-center justify-between text-[11px] font-mono font-bold uppercase tracking-wider text-sky-300">
            <span>TOTAL KEGIATAN UNRAS</span>
            <ShieldAlert className="w-4 h-4 text-sky-400 shrink-0" />
          </div>
          <div className={`${isCompactFullscreen ? "mt-1" : "mt-2"} flex items-end justify-between gap-2`}>
            <div className="min-w-0">
              {isInitialUnrasLoading ? (
                <>
                  <div className="h-[26px] w-14 rounded bg-slate-800/85 animate-pulse" />
                  <div className="mt-1 h-[15px] w-36 rounded bg-slate-800/60 animate-pulse" />
                </>
              ) : (
                <>
                  <p className={`${isCompactFullscreen ? "text-2xl" : "text-3xl"} font-extrabold font-mono tabular-nums text-white leading-none`}>
                    {totalEventsCount}
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-slate-300 truncate">
                    {monitoringCount} Pemantauan • {completedCount} Selesai
                  </p>
                </>
              )}
            </div>
            <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/30 text-sky-300 shrink-0">
              UNRAS
            </span>
          </div>
        </ProgramsCard>

        {/* KPI 2: UNRAS BERLANGSUNG */}
        <ProgramsCard
          index={1}
          enableShimmer
          onClick={() => onSelectTab("protests")}
          className={`rounded-2xl ee-tech-panel ${isCompactFullscreen ? "p-2.5" : "p-3.5"} cursor-pointer transition-all ${
            ongoingCount > 0
              ? "border-red-500/45 bg-red-950/20 hover:border-red-400/70"
              : "border-sky-500/25 hover:border-sky-400/50"
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-mono font-bold uppercase tracking-wider text-red-300">
            <span>UNRAS BERLANGSUNG</span>
            <Radio className={`w-4 h-4 shrink-0 ${ongoingCount > 0 ? "text-red-400 animate-pulse" : "text-slate-400"}`} />
          </div>
          <div className={`${isCompactFullscreen ? "mt-1" : "mt-2"} flex items-end justify-between gap-2`}>
            <div className="min-w-0">
              {isInitialUnrasLoading ? (
                <>
                  <div className="h-[26px] w-14 rounded bg-slate-800/85 animate-pulse" />
                  <div className="mt-1 h-[15px] w-36 rounded bg-slate-800/60 animate-pulse" />
                </>
              ) : (
                <>
                  <p className={`${isCompactFullscreen ? "text-2xl" : "text-3xl"} font-extrabold font-mono tabular-nums leading-none ${ongoingCount > 0 ? "text-red-400" : "text-white"}`}>
                    {ongoingCount}
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-slate-300 truncate">
                    Sedang berlangsung saat ini
                  </p>
                </>
              )}
            </div>
            <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded-md border shrink-0 ${
              ongoingCount > 0
                ? "bg-red-500/15 border-red-400/40 text-red-300"
                : "bg-slate-800/70 border-slate-700 text-slate-400"
            }`}>
              AKTIF
            </span>
          </div>
        </ProgramsCard>

        {/* KPI 3: UNRAS TERJADWAL */}
        <ProgramsCard
          index={2}
          enableShimmer
          onClick={() => onSelectTab("protests")}
          className={`rounded-2xl ee-tech-panel border-amber-500/30 ${isCompactFullscreen ? "p-2.5" : "p-3.5"} cursor-pointer hover:border-amber-400/60 transition-all`}
        >
          <div className="flex items-center justify-between text-[11px] font-mono font-bold uppercase tracking-wider text-amber-300">
            <span>UNRAS TERJADWAL</span>
            <Calendar className="w-4 h-4 text-amber-400 shrink-0" />
          </div>
          <div className={`${isCompactFullscreen ? "mt-1" : "mt-2"} flex items-end justify-between gap-2`}>
            <div className="min-w-0">
              {isInitialUnrasLoading ? (
                <>
                  <div className="h-[26px] w-14 rounded bg-slate-800/85 animate-pulse" />
                  <div className="mt-1 h-[15px] w-36 rounded bg-slate-800/60 animate-pulse" />
                </>
              ) : (
                <>
                  <p className={`${isCompactFullscreen ? "text-2xl" : "text-3xl"} font-extrabold font-mono tabular-nums text-amber-300 leading-none`}>
                    {scheduledCount}
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-slate-300 truncate">
                    Rencana aksi {operationalDate}
                  </p>
                </>
              )}
            </div>
            <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/30 text-amber-300 shrink-0">
              JADWAL
            </span>
          </div>
        </ProgramsCard>

        {/* KPI 4: UNRAS SELESAI */}
        <ProgramsCard
          index={3}
          enableShimmer
          onClick={() => onSelectTab("protests")}
          className={`rounded-2xl ee-tech-panel border-emerald-500/30 ${isCompactFullscreen ? "p-2.5" : "p-3.5"} cursor-pointer hover:border-emerald-400/60 transition-all`}
        >
          <div className="flex items-center justify-between text-[11px] font-mono font-bold uppercase tracking-wider text-emerald-300">
            <span>UNRAS SELESAI</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          </div>
          <div className={`${isCompactFullscreen ? "mt-1" : "mt-2"} flex items-end justify-between gap-2`}>
            <div className="min-w-0">
              {isInitialUnrasLoading ? (
                <>
                  <div className="h-[26px] w-14 rounded bg-slate-800/85 animate-pulse" />
                  <div className="mt-1 h-[15px] w-36 rounded bg-slate-800/60 animate-pulse" />
                </>
              ) : (
                <>
                  <p className={`${isCompactFullscreen ? "text-2xl" : "text-3xl"} font-extrabold font-mono tabular-nums text-emerald-300 leading-none`}>
                    {completedCount}
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-slate-300 truncate">
                    Kegiatan telah selesai
                  </p>
                </>
              )}
            </div>
            <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 shrink-0">
              SELESAI
            </span>
          </div>
        </ProgramsCard>

        {/* KPI 5: ESTIMASI MASSA */}
        <ProgramsCard
          index={4}
          enableShimmer
          onClick={() => onSelectTab("protests")}
          className={`rounded-2xl ee-tech-panel border-cyan-500/30 ${isCompactFullscreen ? "p-2.5" : "p-3.5"} cursor-pointer hover:border-cyan-400/60 transition-all`}
        >
          <div className="flex items-center justify-between text-[11px] font-mono font-bold uppercase tracking-wider text-cyan-300">
            <span>ESTIMASI MASSA</span>
            <Users className="w-4 h-4 text-cyan-400 shrink-0" />
          </div>
          <div className={`${isCompactFullscreen ? "mt-1" : "mt-2"} flex items-end justify-between gap-2`}>
            <div className="min-w-0">
              {isInitialUnrasLoading ? (
                <>
                  <div className="h-[26px] w-20 rounded bg-slate-800/85 animate-pulse" />
                  <div className="mt-1 h-[15px] w-44 rounded bg-slate-800/60 animate-pulse" />
                </>
              ) : (
                <>
                  <p className={`${isCompactFullscreen ? "text-2xl" : "text-3xl"} font-extrabold font-mono tabular-nums text-white leading-none truncate`}>
                    {estimatedCrowdDisplay}
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-slate-300 truncate">
                    Akumulasi estimasi massa kegiatan UNRAS
                  </p>
                </>
              )}
            </div>
            <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 shrink-0">
              ESTIMASI
            </span>
          </div>
        </ProgramsCard>
      </div>

      {/* Secondary Infrastructure Strip */}
      <div className={`grid grid-cols-1 md:grid-cols-3 ${isCompactFullscreen ? "gap-2" : "gap-2.5"}`}>
        <button
          type="button"
          onClick={() => onSelectTab("directory")}
          className={`rounded-xl border border-sky-500/15 bg-[#071122]/80 hover:border-sky-400/35 px-3.5 ${isCompactFullscreen ? "py-1.5" : "py-2.5"} flex items-center justify-between gap-3 text-left transition-colors cursor-pointer`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Video className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                MONITORING CCTV
              </p>
              <p className="text-xs font-mono font-semibold text-slate-200 truncate">
                {cctvStats.online_cameras.toLocaleString("id-ID")} / {cctvStats.total_cameras.toLocaleString("id-ID")} Online
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono text-emerald-400 shrink-0">
            {uptimePct}% • {cctvStats.offline_cameras.toLocaleString("id-ID")} Offline
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab("provinces")}
          className={`rounded-xl border border-sky-500/15 bg-[#071122]/80 hover:border-sky-400/35 px-3.5 ${isCompactFullscreen ? "py-1.5" : "py-2.5"} flex items-center justify-between gap-3 text-left transition-colors cursor-pointer`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Layers className="w-4 h-4 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                WILAYAH TERPANTAU
              </p>
              <p className="text-xs font-mono font-semibold text-slate-200 truncate">
                {cctvStats.total_provinces} Provinsi • {cctvStats.total_cities.toLocaleString("id-ID")} Kota/Kab
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono text-sky-300 shrink-0">
            Cakupan
          </span>
        </button>

        <div className={`rounded-xl border border-sky-500/15 bg-[#071122]/80 px-3.5 ${isCompactFullscreen ? "py-1.5" : "py-2.5"} flex items-center justify-between gap-3`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                SYSTEM HEALTH
              </p>
              <p className="text-xs font-mono font-semibold text-slate-200 truncate">
                {isInitialSourcesLoading ? (
                  <span className="inline-block h-3.5 w-16 align-middle rounded bg-slate-800/80 animate-pulse" />
                ) : (
                  `${totalSources} Sumber`
                )}{" "}
                • {uptimePct}% Kesiapan
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono text-emerald-400 shrink-0">
            {distinctEvents.length === 0 || syncedCount > 0 ? "Tersinkronisasi" : "Aktif"}
          </span>
        </div>
      </div>

      {/* Row 2 & 3: Asymmetric 12-Column Intelligence Grid */}
      <div className={`grid grid-cols-1 xl:grid-cols-12 ${isCompactFullscreen ? "gap-2 items-start" : "gap-3.5 items-start xl:items-stretch"}`}>
        {/* Left 8 Columns: Live Situational Map + Live CCTV Monitoring */}
        <div className={`xl:col-span-8 flex flex-col ${isCompactFullscreen ? "gap-2" : "gap-3.5"} min-w-0`}>
          {/* LIVE SITUATIONAL MAP */}
          <div className={`rounded-2xl ee-tech-panel ${isCompactFullscreen ? "p-2.5 gap-1.5" : "p-3.5 gap-2.5 xl:flex-1 xl:min-h-0"} flex flex-col`}>
            <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5">
                <Compass className="w-4 h-4 text-sky-400 shrink-0" />
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                    PETA SITUASI UNJUK RASA
                  </h2>
                  <p className="text-[11px] text-[#98A4B8]">
                    Sebaran lokasi kegiatan UNRAS dan titik CCTV secara real-time
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSelectTab("map")}
                title="Buka tampilan ruang kerja Peta Interaktif"
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition-colors cursor-pointer"
              >
                <span>Buka Peta Interaktif</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className={`rounded-xl overflow-hidden border border-sky-500/20 ee-map-frame-overview ${isCompactFullscreen ? "" : "xl:flex-1"}`}>
              {mapElement}
            </div>
          </div>

          {/* LIVE CCTV MONITORING */}
          <div className={`rounded-2xl ee-tech-panel ${isCompactFullscreen ? "p-2.5 space-y-1.5" : "p-4 space-y-3"} shrink-0`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Video className="w-4 h-4 text-sky-400 shrink-0" />
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                    MONITORING CCTV
                  </h2>
                  <p className="text-[11px] text-[#98A4B8]">
                    Pantauan langsung titik-titik strategis
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSelectTab("multiview")}
                className="inline-flex items-center gap-1 text-xs font-semibold text-sky-400 hover:text-cyan-300 transition-colors cursor-pointer"
              >
                <span>Lihat Multi-View</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {!favoritesHydrated || loadingFavorites ? (
              <div
                data-testid="overview-cctv-skeleton"
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 w-full"
              >
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="w-full min-w-0 box-border rounded-xl border border-sky-500/20 bg-[#050a14] overflow-hidden flex flex-col"
                  >
                    <div className="w-full aspect-video bg-slate-900/75 animate-pulse" />
                    <div className="w-full px-2.5 py-2 border-t border-sky-500/15 bg-[#070d18] space-y-1.5">
                      <div className="h-[14px] w-3/4 rounded bg-slate-800/80 animate-pulse" />
                      <div className="h-[12px] w-1/2 rounded bg-slate-800/60 animate-pulse" />
                    </div>
                  </div>
                ))}
              </div>
            ) : favoritesError ? (
              <div
                data-testid="overview-cctv-error"
                className="rounded-xl border border-red-500/25 bg-red-950/20 px-4 py-6 text-center space-y-2.5"
              >
                <div className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-red-500/15 border border-red-500/25 text-red-400">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <p className="text-xs font-semibold text-white">
                  Gagal memuat kamera CCTV favorit ({favoritesError})
                </p>
                <button
                  type="button"
                  onClick={() => setFavoritesRetryTick((t) => t + 1)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-300 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Coba Lagi</span>
                </button>
              </div>
            ) : favoriteCameras.length === 0 ? (
              <div
                data-testid="overview-cctv-empty"
                className="rounded-xl border border-sky-500/15 bg-[#050a14]/70 px-4 py-6 text-center space-y-2.5"
              >
                <div className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-sky-500/10 border border-sky-500/20 text-sky-400">
                  <Heart className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-white">
                    Belum ada CCTV favorit yang dipilih
                  </p>
                  <p className="text-[11px] text-[#98A4B8]">
                    Tambahkan kamera ke Favorite CCTV untuk memantau hingga 4 kamera default di Overview.
                  </p>
                </div>
                <Link
                  href="/favorites"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-300 transition-colors"
                >
                  <span>Buka Favorite CCTV</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            ) : (
              <div
                data-testid="overview-cctv-grid"
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 w-full"
              >
                {favoriteCameras.map((cam) => (
                  <div
                    key={cam.id}
                    className="w-full min-w-0 box-border rounded-xl border border-sky-500/20 bg-[#050a14] overflow-hidden flex flex-col shadow-[0_8px_24px_-14px_rgba(0,0,0,0.75)]"
                  >
                    <div className="w-full min-w-0 aspect-video overflow-hidden">
                      <CCTVPlayer
                        camera={cam}
                        compact
                        autoPlay
                        className="rounded-none border-0 shadow-none min-h-0"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectCamera?.(cam)}
                      className="w-full min-w-0 box-border px-2.5 py-2 border-t border-sky-500/15 bg-[#070d18] hover:bg-[#0b1526] text-left transition-colors cursor-pointer overflow-hidden"
                    >
                      <p
                        title={cam.name}
                        className="w-full text-[11px] font-mono font-semibold text-slate-200 truncate"
                      >
                        {cam.name}
                      </p>
                      <p
                        title={`${cam.city_name} • ${cam.province_name}`}
                        className="w-full text-[10px] text-[#98A4B8] truncate mt-0.5"
                      >
                        {cam.city_name} • {cam.province_name}
                      </p>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right 4 Columns: Intelligence Feed + Incident Activity + System Health */}
        <div className={`xl:col-span-4 flex flex-col ${isCompactFullscreen ? "gap-2" : "gap-3.5"} min-w-0`}>
          {/* INTELLIGENCE FEED */}
          <div className={`rounded-2xl ee-tech-panel ${isCompactFullscreen ? "p-2.5 gap-1.5" : "p-4 gap-2.5"} flex flex-col`}>
            <div className="flex items-center gap-2.5 shrink-0">
              <Radio className="w-4 h-4 text-sky-400 shrink-0" />
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                  LAPORAN KEGIATAN UNRAS
                </h2>
                <p className="text-[11px] text-[#98A4B8]">
                  Pembaruan situasi, lokasi kegiatan UNRAS, dan informasi penting
                </p>
              </div>
            </div>

            <div
              data-testid="overview-unras-report-list"
              className="space-y-2 ee-unras-report-list overflow-y-auto overscroll-contain pr-1"
            >
              {isInitialUnrasLoading ? (
                [0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    data-testid="overview-unras-report-skeleton"
                    className="w-full rounded-xl border border-sky-500/15 bg-slate-950/60 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="h-3 w-20 rounded bg-slate-800/80 animate-pulse" />
                      <div className="h-4 w-20 rounded bg-slate-800/75 animate-pulse" />
                    </div>
                    <div className="h-3.5 w-3/4 rounded bg-slate-800/85 animate-pulse" />
                    <div className="h-3 w-full rounded bg-slate-800/60 animate-pulse" />
                    <div className="h-2.5 w-1/3 rounded bg-slate-800/50 animate-pulse" />
                  </div>
                ))
              ) : feedEvents.length === 0 ? (
                <div className="h-full flex items-center justify-center py-4 text-center">
                  <p className="text-xs text-slate-400">
                    Tidak ada pembaruan UNRAS aktif pada hari operasional ini.
                  </p>
                </div>
              ) : (
                feedEvents.map((ev) => {
                  const badge = getStatusBadge(ev.status);
                  const primaryVenue =
                    (ev.lokasi || "").trim() ||
                    (ev.titik_kumpul || "").trim() ||
                    "Lokasi belum ditentukan";
                  const allianceName = (ev.organisasi_kelompok || "").trim() || "-";
                  const adminParts = [ev.kota_kabupaten, ev.provinsi]
                    .map((v) => (v || "").trim())
                    .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);
                  const adminRegion = adminParts.join(" • ");
                  const timeLabel = ev.waktu_mulai
                    ? ev.waktu_mulai.toUpperCase().includes("WIB")
                      ? ev.waktu_mulai
                      : `${ev.waktu_mulai} WIB`
                    : ev.tanggal;

                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => onSelectProtest(ev.id)}
                      className="w-full text-left rounded-xl border border-sky-500/15 bg-slate-950/60 hover:bg-slate-900/80 hover:border-sky-400/40 p-3 transition-colors cursor-pointer space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`h-2 w-2 rounded-full ${badge.dotClass} shrink-0`} />
                          <span className="text-[10px] font-mono text-slate-400 truncate">
                            {timeLabel}
                          </span>
                        </div>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase shrink-0 ${badge.badgeClass}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <p
                        title={primaryVenue}
                        className="text-xs font-bold text-white truncate"
                      >
                        {primaryVenue}
                      </p>
                      <p
                        title={allianceName}
                        data-testid="overview-unras-alliance"
                        className="text-[11px] font-medium text-sky-300/90 truncate"
                      >
                        {allianceName}
                      </p>
                      <p className="text-[11px] text-slate-300 line-clamp-2 leading-relaxed">
                        {ev.isu_tuntutan}
                      </p>
                      {adminRegion && (
                        <p
                          title={adminRegion}
                          className="text-[10px] font-mono text-slate-400 truncate"
                        >
                          {adminRegion}
                        </p>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="pt-1 text-right shrink-0 border-t border-sky-500/10">
              <button
                type="button"
                onClick={() => onSelectTab("protests")}
                className="inline-flex items-center gap-1 text-xs font-semibold text-sky-400 hover:text-cyan-300 transition-colors cursor-pointer"
              >
                <span>Lihat Semua Pembaruan</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* INCIDENT ACTIVITY */}
          <div className={`rounded-2xl ee-tech-panel ${isCompactFullscreen ? "p-2.5 space-y-1.5" : "p-4 space-y-3"} shrink-0`}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-sky-400 shrink-0" />
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                    AKTIVITAS TERKINI
                  </h2>
                  <p className="text-[11px] text-[#98A4B8]">
                    Sebaran jadwal kegiatan UNRAS per rentang jam (WIB)
                  </p>
                </div>
              </div>
              <div className="text-right shrink-0">
                {isInitialUnrasLoading ? (
                  <div className="h-5 w-8 ml-auto rounded bg-slate-800/80 animate-pulse" />
                ) : (
                  <span className="text-xl font-extrabold font-mono text-white leading-none block">
                    {protestEvents.length}
                  </span>
                )}
                <span className="text-[10px] text-[#98A4B8]">Total Kegiatan UNRAS</span>
              </div>
            </div>

            {isInitialUnrasLoading ? (
              <div
                data-testid="overview-activity-chart-skeleton"
                className={`w-full ${isCompactFullscreen ? "h-14" : "h-20"} rounded-xl bg-slate-900/70 animate-pulse`}
              />
            ) : (
              <svg
              viewBox="0 0 280 80"
              className={`w-full ${isCompactFullscreen ? "h-14" : "h-20"} select-none`}
              role="img"
              aria-label="Grafik aktivitas kejadian UNRAS berdasarkan jam WIB"
            >
              <defs>
                <linearGradient id="overviewActivityGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
                </linearGradient>
              </defs>
              {activityAreaPath && (
                <path d={activityAreaPath} fill="url(#overviewActivityGrad)" />
              )}
              {activityLinePath && (
                <path
                  d={activityLinePath}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              )}
              {activityPoints.map((pt) => (
                <g key={pt.label}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r="3"
                    fill="#38bdf8"
                    stroke="#050a14"
                    strokeWidth="1.5"
                  />
                  <text
                    x={pt.x}
                    y={76}
                    textAnchor="middle"
                    className="fill-slate-400 text-[9px] font-mono"
                  >
                    {pt.label}:00
                  </text>
                </g>
              ))}
            </svg>
            )}
          </div>

          {/* SYSTEM HEALTH */}
          <div className={`rounded-2xl ee-tech-panel ${isCompactFullscreen ? "p-2.5 space-y-1.5" : "p-4 space-y-3"} shrink-0`}>
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-400 shrink-0" />
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                  SYSTEM HEALTH
                </h2>
                <p className="text-[11px] text-[#98A4B8]">
                  Status layanan dan integrasi sistem
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-sky-500/15 bg-slate-950/60 p-2.5 space-y-1.5">
                <p className="text-[10px] text-[#98A4B8]">CCTV Uptime</p>
                <p className="text-sm font-bold font-mono text-white">{uptimePct}%</p>
                <div className="h-1 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-400"
                    style={{ width: `${Math.min(100, Number(uptimePct))}%` }}
                  />
                </div>
              </div>

              <div className="rounded-xl border border-sky-500/15 bg-slate-950/60 p-2.5 space-y-1.5">
                <p className="text-[10px] text-[#98A4B8]">Sumber Aktif</p>
                <p className="text-sm font-bold font-mono text-sky-300">{totalSources}</p>
                <div className="h-1 rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full rounded-full bg-sky-400 w-full" />
                </div>
              </div>

              <div className="rounded-xl border border-sky-500/15 bg-slate-950/60 p-2.5 space-y-1.5">
                <p className="text-[10px] text-[#98A4B8]">Sync Status</p>
                <p className="text-[11px] font-bold text-emerald-400 truncate">
                  {protestEvents.length === 0 || syncedCount > 0
                    ? "Tersinkronisasi"
                    : "Aktif"}
                </p>
                <div className="h-1 rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full rounded-full bg-emerald-400 w-full" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      </div>
    </section>
  );
}

