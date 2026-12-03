"use client";

import React, { useMemo } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Calendar,
  Compass,
  Layers,
  Maximize2,
  Radio,
  RefreshCw,
  ShieldAlert,
  Video
} from "lucide-react";
import { Camera, DashboardStats } from "@/lib/types";
import {
  DailyUnrasSituationOverview,
  ProtestEvent,
  ProtestStats
} from "@/lib/types/protests";
import { normalizeProtestStatus } from "@/lib/unras-helpers";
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
  previewCameras: Camera[];
  mapElement: React.ReactNode;
  onSelectTab: (tab: DashboardTab) => void;
  onSelectProtest: (protestId: string) => void;
  onRefresh?: () => void;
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
  previewCameras,
  mapElement,
  onSelectTab,
  onSelectProtest,
  onRefresh
}: SecurityIntelligenceOverviewProps) {
  const totalPoints = dailyOverview ? dailyOverview.total_points : protestEvents.length;
  const ongoingCount = dailyOverview
    ? dailyOverview.ongoing_points_count
    : protestEvents.filter((p) => normalizeProtestStatus(p.status) === "ongoing").length;
  const monitoringCount = dailyOverview
    ? dailyOverview.monitoring_points_count
    : protestEvents.filter((p) => normalizeProtestStatus(p.status) === "monitoring").length;
  const scheduledCount = dailyOverview
    ? dailyOverview.scheduled_points_count
    : protestEvents.filter((p) => normalizeProtestStatus(p.status) === "scheduled").length;

  const totalCrowd = dailyOverview
    ? dailyOverview.total_estimated_crowd
    : protestEvents.reduce(
        (acc, p) => acc + (p.actual_crowd_size || p.estimasi_massa_source || 0),
        0
      );

  const affectedProvincesCount = dailyOverview
    ? dailyOverview.affected_provinces_count
    : new Set(protestEvents.map((p) => p.provinsi).filter(Boolean)).size;

  const uptimePct =
    cctvStats.total_cameras > 0
      ? ((cctvStats.online_cameras / cctvStats.total_cameras) * 100).toFixed(1)
      : "0.0";

  const alertLevel =
    ongoingCount > 0
      ? { label: "KRITIS", bars: 5, color: "text-red-400", barColor: "bg-red-400" }
      : monitoringCount > 0 || scheduledCount > 0
        ? { label: "ELEVATED", bars: 3, color: "text-amber-400", barColor: "bg-amber-400" }
        : { label: "NORMAL", bars: 1, color: "text-emerald-400", barColor: "bg-emerald-400" };

  const feedEvents = useMemo(() => {
    return [...protestEvents]
      .sort((a, b) => {
        const pa = STATUS_PRIORITY[normalizeProtestStatus(a.status)] ?? 9;
        const pb = STATUS_PRIORITY[normalizeProtestStatus(b.status)] ?? 9;
        if (pa !== pb) return pa - pb;
        return (b.tanggal || "").localeCompare(a.tanggal || "");
      })
      .slice(0, 4);
  }, [protestEvents]);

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
      className="px-2.5 sm:px-4 lg:px-6 py-3 space-y-4 max-w-[1600px] mx-auto w-full"
    >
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
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/25 bg-[#091428]/90 hover:bg-[#0d1b34] px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-sky-400" />
              <span>Muat Ulang</span>
            </button>
          )}
        </div>
      </div>

      {/* Row 1: 4 Operational KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {/* 1. PEMANTAUAN UNJUK RASA */}
        <ProgramsCard
          index={0}
          enableShimmer
          onClick={() => onSelectTab("protests")}
          className="rounded-2xl ee-tech-panel p-4 cursor-pointer hover:border-sky-400/50 transition-all"
        >
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-sky-300">
            <span>PEMANTAUAN UNJUK RASA</span>
            <ShieldAlert className="w-4 h-4 text-sky-400" />
          </div>
          <div className="mt-2 flex items-end justify-between gap-2">
            <div>
              <p className="text-3xl font-extrabold font-mono tabular-nums text-white leading-none">
                {totalPoints}
              </p>
              <p className="mt-1.5 text-[11px] font-mono text-slate-400">
                {ongoingCount} Berlangsung • {monitoringCount} Dalam Pemantauan • {scheduledCount} Terjadwal
              </p>
            </div>
            <svg viewBox="0 0 64 24" className="w-16 h-6 shrink-0" aria-hidden="true">
              <path
                d="M2 20 L16 14 L28 16 L44 6 L62 12"
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </ProgramsCard>

        {/* 2. MONITORING CCTV */}
        <ProgramsCard
          index={1}
          enableShimmer
          onClick={() => onSelectTab("directory")}
          className="rounded-2xl ee-tech-panel p-4 cursor-pointer hover:border-emerald-400/50 transition-all"
        >
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-sky-300">
            <span>MONITORING CCTV</span>
            <Video className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-end justify-between gap-2">
            <div>
              <p className="text-3xl font-extrabold font-mono tabular-nums text-white leading-none">
                {cctvStats.online_cameras.toLocaleString("id-ID")}
                <span className="text-sm font-normal text-slate-400">
                  {" "}
                  / {cctvStats.total_cameras.toLocaleString("id-ID")}
                </span>
              </p>
              <p className="mt-1.5 text-[11px] font-mono text-emerald-400">
                Uptime {uptimePct}% • {cctvStats.offline_cameras.toLocaleString("id-ID")} Offline
              </p>
            </div>
            <svg viewBox="0 0 64 24" className="w-16 h-6 shrink-0" aria-hidden="true">
              <path
                d="M2 18 L18 15 L34 11 L48 8 L62 5"
                fill="none"
                stroke="#34d399"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </ProgramsCard>

        {/* 3. REGIONS MONITORED */}
        <ProgramsCard
          index={2}
          enableShimmer
          onClick={() => onSelectTab("provinces")}
          className="rounded-2xl ee-tech-panel p-4 cursor-pointer hover:border-sky-400/50 transition-all"
        >
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-sky-300">
            <span>REGIONS MONITORED</span>
            <Layers className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="mt-2 flex items-end justify-between gap-2">
            <div>
              <p className="text-3xl font-extrabold font-mono tabular-nums text-white leading-none">
                {cctvStats.total_provinces}
              </p>
              <p className="mt-1.5 text-[11px] font-mono text-slate-400">
                {cctvStats.total_cities.toLocaleString("id-ID")} Kota/Kab • {affectedProvincesCount} Terdampak
              </p>
            </div>
            <svg viewBox="0 0 64 24" className="w-16 h-6 shrink-0" aria-hidden="true">
              <path
                d="M2 16 L20 14 L38 14 L52 9 L62 7"
                fill="none"
                stroke="#22d3ee"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </ProgramsCard>

        {/* 4. ALERT LEVEL */}
        <ProgramsCard
          index={3}
          enableShimmer
          onClick={() => onSelectTab("protests")}
          className="rounded-2xl ee-tech-panel p-4 cursor-pointer border-amber-500/35 hover:border-amber-400/60 transition-all"
        >
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-amber-300">
            <span>ALERT LEVEL</span>
            <Activity className={`w-4 h-4 ${alertLevel.color}`} />
          </div>
          <div className="mt-2 flex items-end justify-between gap-2">
            <div className="min-w-0">
              <p className={`text-2xl font-extrabold font-mono tracking-wide leading-none ${alertLevel.color}`}>
                {alertLevel.label}
              </p>
              <p className="mt-1.5 text-[11px] text-slate-300 truncate">
                {totalCrowd > 0
                  ? `±${totalCrowd.toLocaleString("id-ID")} estimasi massa`
                  : "Situasi nasional terpantau kondusif"}
              </p>
            </div>
            <div className="flex items-end gap-1 shrink-0 pb-0.5" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((lvl) => (
                <span
                  key={lvl}
                  className={`w-1.5 rounded-sm ${
                    lvl <= alertLevel.bars ? alertLevel.barColor : "bg-slate-700/80"
                  }`}
                  style={{ height: `${8 + lvl * 3}px` }}
                />
              ))}
            </div>
          </div>
        </ProgramsCard>
      </div>

      {/* Row 2 & 3: Asymmetric 12-Column Intelligence Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start xl:items-stretch">
        {/* Left 8 Columns: Live Situational Map + Live CCTV Monitoring */}
        <div className="xl:col-span-8 flex flex-col gap-4 min-w-0">
          {/* LIVE SITUATIONAL MAP */}
          <div className="rounded-2xl ee-tech-panel p-4 flex flex-col gap-3 xl:flex-1 xl:min-h-0">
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition-colors cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Peta Penuh</span>
              </button>
            </div>

            <div className="rounded-xl overflow-hidden border border-sky-500/20 h-[300px] sm:h-[340px] xl:h-auto xl:min-h-[280px] xl:flex-1">
              {mapElement}
            </div>
          </div>

          {/* LIVE CCTV MONITORING */}
          <div className="rounded-2xl ee-tech-panel p-4 space-y-3 shrink-0">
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

            {previewCameras.length === 0 ? (
              <div className="rounded-xl border border-sky-500/15 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
                Belum ada kamera pratinjau aktif. Buka Multi-View untuk memilih kamera.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 w-full">
                {previewCameras.slice(0, 4).map((cam) => (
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
                    <div className="w-full min-w-0 box-border px-2.5 py-2 border-t border-sky-500/15 bg-[#070d18] overflow-hidden">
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
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right 4 Columns: Intelligence Feed + Incident Activity + System Health */}
        <div className="xl:col-span-4 flex flex-col gap-4 min-w-0">
          {/* INTELLIGENCE FEED */}
          <div className="rounded-2xl ee-tech-panel p-4 space-y-3">
            <div className="flex items-center gap-2.5">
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

            <div className="space-y-2.5">
              {feedEvents.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">
                  Tidak ada pembaruan UNRAS aktif pada hari operasional ini.
                </p>
              ) : (
                feedEvents.map((ev) => {
                  const badge = getStatusBadge(ev.status);
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => onSelectProtest(ev.id)}
                      className="w-full text-left rounded-xl border border-sky-500/15 bg-slate-950/60 hover:bg-slate-900/80 hover:border-sky-400/40 p-3 transition-colors cursor-pointer space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className={`h-2 w-2 rounded-full ${badge.dotClass} shrink-0`} />
                          <span className="text-[10px] font-mono text-slate-400">
                            {ev.waktu_mulai || ev.tanggal}
                          </span>
                        </div>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase ${badge.badgeClass}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-white truncate">
                        {ev.kota_kabupaten || ev.provinsi || ev.lokasi}
                      </p>
                      <p className="text-[11px] text-slate-300 line-clamp-2 leading-relaxed">
                        {ev.isu_tuntutan}
                      </p>
                    </button>
                  );
                })
              )}
            </div>

            <div className="pt-1 text-right">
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
          <div className="rounded-2xl ee-tech-panel p-4 space-y-3">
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
                <span className="text-xl font-extrabold font-mono text-white leading-none block">
                  {protestEvents.length}
                </span>
                <span className="text-[10px] text-[#98A4B8]">Total Kegiatan UNRAS</span>
              </div>
            </div>

            <svg
              viewBox="0 0 280 80"
              className="w-full h-20 select-none"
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
          </div>

          {/* SYSTEM HEALTH */}
          <div className="rounded-2xl ee-tech-panel p-4 space-y-3">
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
    </section>
  );
}

