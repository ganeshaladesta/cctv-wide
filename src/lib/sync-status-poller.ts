export const SYNC_STATUS_POLL_INTERVAL_MS = 8000;
export const COMMAND_CENTER_POLL_INTERVAL_MS = 180000;
export const CCTV_SNAPSHOT_POLL_INTERVAL_MS = 15000;
export const MANUAL_SYNC_POLL_INTERVAL_MS = 5000;

export function isTerminalSyncStatus(status?: string | null): boolean {
  return status !== "pending" && status !== "processing";
}

export function shouldPollSyncStatus(
  status?: string | null,
  visibilityState: string = typeof document !== "undefined" ? document.visibilityState : "visible"
): boolean {
  if (visibilityState !== "visible") return false;
  return !isTerminalSyncStatus(status);
}

const inFlightSyncStatusRequests = new Map<string, Promise<any>>();

/**
 * Deduplicates concurrent GET /api/protests/[id]/sync-status calls for the same protest ID
 * across Dashboard cards and Detail Modal.
 */
export function fetchSyncStatusDeduped(protestId: string): Promise<any> {
  const existing = inFlightSyncStatusRequests.get(protestId);
  if (existing) return existing;

  const req = (async () => {
    try {
      const res = await fetch(`/api/protests/${protestId}/sync-status`, { cache: "no-store" });
      const json = await res.json();
      return { ok: res.ok, json };
    } finally {
      inFlightSyncStatusRequests.delete(protestId);
    }
  })();

  inFlightSyncStatusRequests.set(protestId, req);
  return req;
}

let inFlightStatsRequest: Promise<any> | null = null;
let lastStatsFetchedAt = 0;
let lastStatsResult: any = null;
const STATS_COALESCE_WINDOW_MS = 1500;

/**
 * Coalesces simultaneous GET /api/protests/stats calls (e.g. CommandCenter + ProtestDashboard
 * reacting to the same scc-protest-updated event) into a single network request.
 */
export function fetchProtestStatsCoalesced(force = false): Promise<any> {
  if (inFlightStatsRequest) {
    return inFlightStatsRequest;
  }
  if (!force && lastStatsResult && Date.now() - lastStatsFetchedAt < STATS_COALESCE_WINDOW_MS) {
    return Promise.resolve(lastStatsResult);
  }

  const req = (async () => {
    try {
      const res = await fetch("/api/protests/stats", { cache: "no-store" });
      const json = await res.json();
      const result = { ok: res.ok, json };
      if (res.ok && json?.success) {
        lastStatsResult = result;
        lastStatsFetchedAt = Date.now();
      }
      return result;
    } finally {
      inFlightStatsRequest = null;
    }
  })();

  inFlightStatsRequest = req;
  return req;
}

export function resetPollerStateForTest(): void {
  inFlightSyncStatusRequests.clear();
  inFlightStatsRequest = null;
  lastStatsFetchedAt = 0;
  lastStatsResult = null;
}

