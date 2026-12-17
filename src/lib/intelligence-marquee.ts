/**
 * Pure helper for Sidebar Global Intelligence Marquee.
 * Enforces anti-redundancy, strict deduplication by event ID/timestamp,
 * staleness filtering, and zero synthetic/dummy events.
 */

import type { ProtestSyncLog } from "./types/protests";

export type MarqueeSeverity = "critical" | "warning" | "info";

export interface MarqueeItem {
  id: string;
  severity: MarqueeSeverity;
  message: string;
  timestamp: string;
}

export const MARQUEE_EMPTY_TEXT = "Tidak ada pembaruan operasional";
export const MARQUEE_MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes
export const MARQUEE_MAX_ITEMS = 6;

/**
 * Extracts only recent, actionable integration/system events from sync logs.
 * Old events (> 30 min) and no-op runs are excluded so stale data is never promoted.
 */
export function buildMarqueeItemsFromSyncLogs(
  logs: ReadonlyArray<ProtestSyncLog>,
  nowMs = Date.now()
): MarqueeItem[] {
  const items: MarqueeItem[] = [];

  for (const log of logs) {
    if (!log?.id) continue;
    const rawTs = log.completed_at || log.started_at;
    if (!rawTs) continue;
    const tsMs = new Date(rawTs).getTime();
    if (!Number.isFinite(tsMs) || nowMs - tsMs > MARQUEE_MAX_AGE_MS) {
      continue;
    }

    if (log.status === "failed") {
      items.push({
        id: `sync-failed:${log.id}`,
        severity: "critical",
        message: "Gangguan sinkronisasi Excel UNRAS perlu perhatian operator",
        timestamp: rawTs
      });
      continue;
    }

    const created = log.records_created ?? 0;
    const updated = log.records_updated ?? 0;
    const failed = log.records_failed ?? 0;

    if (log.status === "partial" || failed > 0) {
      items.push({
        id: `sync-partial:${log.id}:${failed}`,
        severity: "warning",
        message: `Sinkronisasi Excel parsial (${failed} gagal)`,
        timestamp: rawTs
      });
      continue;
    }

    if (log.status === "success" && (created > 0 || updated > 0)) {
      items.push({
        id: `sync-ok:${log.id}:${created}:${updated}`,
        severity: "info",
        message: `Sinkronisasi Excel: ${created} baru, ${updated} diperbarui`,
        timestamp: rawTs
      });
    }
  }

  return items;
}

/**
 * Deduplicates marquee items by unique id and (message + timestamp),
 * keeping newest items first up to maxItems.
 */
export function mergeMarqueeItems(
  existing: ReadonlyArray<MarqueeItem>,
  incoming: ReadonlyArray<MarqueeItem>,
  maxItems = MARQUEE_MAX_ITEMS
): MarqueeItem[] {
  const byId = new Map<string, MarqueeItem>();
  const seenContent = new Set<string>();

  for (const item of [...incoming, ...existing]) {
    if (!item?.id || !item.message?.trim()) continue;
    if (byId.has(item.id)) continue;
    const contentKey = `${item.message.trim()}@@${item.timestamp}`;
    if (seenContent.has(contentKey)) continue;
    seenContent.add(contentKey);
    byId.set(item.id, item);
  }

  return Array.from(byId.values())
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, maxItems);
}
