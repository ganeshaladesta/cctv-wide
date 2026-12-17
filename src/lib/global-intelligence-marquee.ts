/**
 * Shared adapter, priority sorter, WIB formatter, and deduplication engine
 * for the Command Center Global Intelligence Marquee.
 */

import type { BIOffice } from "./types/bi-offices";
import type { ProtestEvent, ProtestSyncLog } from "./types/protests";
import { calculateHaversineDistanceMeters } from "@/components/tactical-geoint-hud";

export type IntelligencePriority = "CRITICAL" | "HIGH" | "MEDIUM" | "INFO";

export type IntelligenceCategory =
  | "UNRAS"
  | "CCTV"
  | "GEOINT"
  | "SYSTEM HEALTH"
  | "OPERATIONAL ACTIVITY";

export interface GlobalIntelligenceEvent {
  id: string;
  priority: IntelligencePriority;
  category: IntelligenceCategory;
  summary: string;
  source: string;
  occurredAt: string;
  receivedAt?: string | null;
  href?: string | null;
  protestId?: string | null;
  cameraId?: string | null;
}

export type TelemetryGroup = "cctv" | "region" | "system";

export interface MarqueeTelemetryItem {
  id: string;
  group: TelemetryGroup;
  label: string;
  summary: string;
  detail: string;
  tabTarget?: "directory";
  href?: string;
}

export function buildTelemetrySummaryItems(input: {
  totalCameras: number;
  onlineCameras: number;
  offlineCameras: number;
  totalProvinces: number;
  totalCities: number;
  totalSources: number;
  syncStatusLabel: string;
}): MarqueeTelemetryItem[] {
  const uptimePct =
    input.totalCameras > 0
      ? ((input.onlineCameras / input.totalCameras) * 100).toFixed(1)
      : "0.0";

  return [
    {
      id: "telemetry-cctv",
      group: "cctv",
      label: "MONITORING CCTV",
      summary: `${input.onlineCameras.toLocaleString("id-ID")} / ${input.totalCameras.toLocaleString("id-ID")} Online`,
      detail: `${uptimePct}% Availability • ${input.offlineCameras.toLocaleString("id-ID")} Offline`,
      tabTarget: "directory"
    },
    {
      id: "telemetry-region",
      group: "region",
      label: "WILAYAH TERPANTAU",
      summary: `${input.totalProvinces} Provinsi • ${input.totalCities.toLocaleString("id-ID")} Kota/Kab`,
      detail: "Cakupan",
      href: "/kamera"
    },
    {
      id: "telemetry-system",
      group: "system",
      label: "SYSTEM HEALTH",
      summary: `${input.totalSources} Sumber • ${uptimePct}% Kesiapan`,
      detail: input.syncStatusLabel,
      href: "/unras"
    }
  ];
}

export const GLOBAL_MARQUEE_EMPTY_TEXT = "Tidak ada pembaruan operasional";
export const GLOBAL_MARQUEE_MAX_AGE_MS = 60 * 60 * 1000; // 60 minutes
export const SYNC_LOG_MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes
export const GLOBAL_MARQUEE_MAX_ITEMS = 12;

export const INTELLIGENCE_PRIORITY_WEIGHT: Record<IntelligencePriority, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  INFO: 1
};

export function formatWibTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "--:-- WIB";
  try {
    const formatted = new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(date);
    return `${formatted.replace(".", ":")} WIB`;
  } catch {
    return "--:-- WIB";
  }
}

export function diffUnrasEventsToMarquee(
  prevEvents: ReadonlyArray<ProtestEvent>,
  nextEvents: ReadonlyArray<ProtestEvent>,
  nowIso = new Date().toISOString()
): GlobalIntelligenceEvent[] {
  if (prevEvents.length === 0) {
    // Do not promote initial snapshot load as brand-new events
    return [];
  }

  const prevMap = new Map<string, ProtestEvent>();
  for (const ev of prevEvents) {
    if (ev?.id) prevMap.set(ev.id, ev);
  }

  const events: GlobalIntelligenceEvent[] = [];
  for (const next of nextEvents) {
    if (!next?.id) continue;
    const prev = prevMap.get(next.id);
    const label = next.kode_unras || next.id_kejadian || "UNRAS";
    const occurredAt = next.updated_at || next.created_at || nowIso;

    if (!prev) {
      events.push({
        id: `unras-new:${next.id}:${occurredAt}`,
        priority: next.status === "ongoing" || next.urgency === "critical" ? "CRITICAL" : "HIGH",
        category: "UNRAS",
        summary: `Kejadian baru ${label}: ${next.isu_tuntutan || next.lokasi}`,
        source: "UNRAS Monitor",
        occurredAt,
        receivedAt: nowIso,
        href: "/unras",
        protestId: next.id
      });
      continue;
    }

    if (prev.status !== next.status) {
      events.push({
        id: `unras-status:${next.id}:${next.status}:${occurredAt}`,
        priority: next.status === "ongoing" ? "CRITICAL" : "HIGH",
        category: "UNRAS",
        summary: `Status ${label} berubah (${prev.status} → ${next.status})`,
        source: "UNRAS Monitor",
        occurredAt,
        receivedAt: nowIso,
        href: "/unras",
        protestId: next.id
      });
    } else if (
      prev.tanggal !== next.tanggal ||
      (prev.waktu_mulai || "") !== (next.waktu_mulai || "")
    ) {
      events.push({
        id: `unras-sched:${next.id}:${next.tanggal}:${next.waktu_mulai || ""}`,
        priority: "MEDIUM",
        category: "UNRAS",
        summary: `Jadwal ${label} diperbarui (${next.tanggal}${next.waktu_mulai ? ` ${next.waktu_mulai}` : ""})`,
        source: "UNRAS Monitor",
        occurredAt,
        receivedAt: nowIso,
        href: "/unras",
        protestId: next.id
      });
    }
  }

  return events;
}

export function buildGeointProximityAlerts(
  protestEvents: ReadonlyArray<ProtestEvent>,
  biOffices: ReadonlyArray<BIOffice>,
  nowIso = new Date().toISOString()
): GlobalIntelligenceEvent[] {
  const alerts: GlobalIntelligenceEvent[] = [];

  for (const p of protestEvents) {
    if (
      p.deleted_at ||
      (p.status !== "ongoing" && p.status !== "monitoring") ||
      p.validated_lat === null ||
      p.validated_lat === undefined ||
      p.validated_lng === null ||
      p.validated_lng === undefined
    ) {
      continue;
    }

    for (const office of biOffices) {
      if (
        office.latitude === null ||
        office.latitude === undefined ||
        office.longitude === null ||
        office.longitude === undefined ||
        office.validation_status !== "verified"
      ) {
        continue;
      }

      const dist = calculateHaversineDistanceMeters(
        p.validated_lat,
        p.validated_lng,
        office.latitude,
        office.longitude
      );
      if (dist <= 1000) {
        const label = p.kode_unras || p.id_kejadian || "UNRAS";
        alerts.push({
          id: `geoint-ring1:${p.id}:${office.id}`,
          priority: "CRITICAL",
          category: "GEOINT",
          summary: `Ring 1 (${dist}m): ${label} dekat ${office.short_name || office.office_name}`,
          source: "GeoINT Perimeter",
          occurredAt: p.updated_at || nowIso,
          receivedAt: nowIso,
          href: "/?view=map",
          protestId: p.id
        });
        break;
      }
    }
  }

  return alerts;
}

export function buildSyncHealthMarqueeEvents(
  logs: ReadonlyArray<ProtestSyncLog>,
  nowMs = Date.now()
): GlobalIntelligenceEvent[] {
  const items: GlobalIntelligenceEvent[] = [];

  for (const log of logs) {
    if (!log?.id) continue;
    const rawTs = log.completed_at || log.started_at;
    if (!rawTs) continue;
    const tsMs = new Date(rawTs).getTime();
    if (!Number.isFinite(tsMs) || nowMs - tsMs > SYNC_LOG_MAX_AGE_MS) {
      continue;
    }

    const created = log.records_created ?? 0;
    const updated = log.records_updated ?? 0;
    const failed = log.records_failed ?? 0;

    if (log.status === "failed") {
      items.push({
        id: `sys-sync-fail:${log.id}`,
        priority: "CRITICAL",
        category: "SYSTEM HEALTH",
        summary: "Sinkronisasi Excel UNRAS gagal — cek integrasi",
        source: "System Health",
        occurredAt: rawTs,
        href: "/unras"
      });
    } else if (log.status === "partial" || failed > 0) {
      items.push({
        id: `sys-sync-partial:${log.id}:${failed}`,
        priority: "HIGH",
        category: "SYSTEM HEALTH",
        summary: `Sinkronisasi Excel parsial (${failed} baris gagal)`,
        source: "System Health",
        occurredAt: rawTs,
        href: "/unras"
      });
    } else if (log.status === "success" && (created > 0 || updated > 0)) {
      items.push({
        id: `sys-sync-ok:${log.id}:${created}:${updated}`,
        priority: "INFO",
        category: "SYSTEM HEALTH",
        summary: `Sinkronisasi Excel selesai (${created} baru, ${updated} diperbarui)`,
        source: "System Health",
        occurredAt: rawTs,
        href: "/unras"
      });
    }
  }

  return items;
}

export function mergeAndSortIntelligenceEvents(
  existing: ReadonlyArray<GlobalIntelligenceEvent>,
  incoming: ReadonlyArray<GlobalIntelligenceEvent>,
  nowMs = Date.now(),
  maxItems = GLOBAL_MARQUEE_MAX_ITEMS
): GlobalIntelligenceEvent[] {
  const byId = new Map<string, GlobalIntelligenceEvent>();
  const seenContent = new Set<string>();

  for (const item of [...incoming, ...existing]) {
    if (!item?.id || !item.summary?.trim()) continue;
    const tsMs = new Date(item.occurredAt).getTime();
    if (Number.isFinite(tsMs) && nowMs - tsMs > GLOBAL_MARQUEE_MAX_AGE_MS) {
      continue;
    }
    if (byId.has(item.id)) continue;
    const contentKey = `${item.category}@@${item.summary.trim()}@@${item.occurredAt}`;
    if (seenContent.has(contentKey)) continue;
    seenContent.add(contentKey);
    byId.set(item.id, item);
  }

  return Array.from(byId.values())
    .sort((a, b) => {
      const pDiff =
        INTELLIGENCE_PRIORITY_WEIGHT[b.priority] -
        INTELLIGENCE_PRIORITY_WEIGHT[a.priority];
      if (pDiff !== 0) return pDiff;
      return new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime();
    })
    .slice(0, maxItems);
}

