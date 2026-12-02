import { CCTV_SNAPSHOT_POLL_INTERVAL_MS } from "@/lib/sync-status-poller";

export interface CameraSnapshotState {
  snapshotUrl: string | null;
  loading: boolean;
  error: string | null;
}

export type SnapshotSubscriber = (state: CameraSnapshotState) => void;

interface SnapshotEntry {
  cameraId: string;
  url: string;
  subscribers: Set<SnapshotSubscriber>;
  snapshotUrl: string | null;
  loading: boolean;
  error: string | null;
  lastFetchedAt: number;
  requestSeq: number;
  inFlightController: AbortController | null;
  intervalId: ReturnType<typeof setInterval> | null;
}

export interface CameraSnapshotPollerDeps {
  intervalMs?: number;
  now?: () => number;
  fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
  isDocumentVisible?: () => boolean;
  addVisibilityListener?: (cb: () => void) => void;
  removeVisibilityListener?: (cb: () => void) => void;
}

export function createCameraSnapshotPoller(deps: CameraSnapshotPollerDeps = {}) {
  const intervalMs = deps.intervalMs ?? CCTV_SNAPSHOT_POLL_INTERVAL_MS;
  const now = deps.now ?? (() => Date.now());
  const fetchFn =
    deps.fetchFn ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const createObjectURL =
    deps.createObjectURL ??
    ((blob: Blob) =>
      typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(blob)
        : "");
  const revokeObjectURL =
    deps.revokeObjectURL ??
    ((url: string) => {
      if (url && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(url);
      }
    });
  const isDocumentVisible =
    deps.isDocumentVisible ??
    (() => (typeof document === "undefined" ? true : document.visibilityState === "visible"));
  const addVisibilityListener =
    deps.addVisibilityListener ??
    ((cb: () => void) => {
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", cb);
      }
    });
  const removeVisibilityListener =
    deps.removeVisibilityListener ??
    ((cb: () => void) => {
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", cb);
      }
    });

  const entries = new Map<string, SnapshotEntry>();
  let visibilityAttached = false;

  const emit = (entry: SnapshotEntry) => {
    const snapshot: CameraSnapshotState = {
      snapshotUrl: entry.snapshotUrl,
      loading: entry.loading,
      error: entry.error
    };
    for (const cb of entry.subscribers) {
      cb(snapshot);
    }
  };

  const fetchForEntry = async (entry: SnapshotEntry) => {
    if (
      !isDocumentVisible() ||
      entry.inFlightController ||
      entry.subscribers.size === 0 ||
      entries.get(entry.cameraId) !== entry
    ) {
      return;
    }

    const controller = new AbortController();
    entry.inFlightController = controller;
    const reqSeq = ++entry.requestSeq;

    try {
      const res = await fetchFn(entry.url, {
        credentials: "same-origin",
        signal: controller.signal
      });

      if (
        controller.signal.aborted ||
        reqSeq !== entry.requestSeq ||
        entries.get(entry.cameraId) !== entry ||
        entry.subscribers.size === 0
      ) {
        return;
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const blob = await res.blob();

      if (
        controller.signal.aborted ||
        reqSeq !== entry.requestSeq ||
        entries.get(entry.cameraId) !== entry ||
        entry.subscribers.size === 0
      ) {
        return;
      }

      const nextUrl = createObjectURL(blob);
      const prevUrl = entry.snapshotUrl;
      entry.snapshotUrl = nextUrl;
      entry.loading = false;
      entry.error = null;
      entry.lastFetchedAt = now();
      emit(entry);
      if (prevUrl && prevUrl !== nextUrl) {
        revokeObjectURL(prevUrl);
      }
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof Error && err.name === "AbortError") ||
        reqSeq !== entry.requestSeq ||
        entries.get(entry.cameraId) !== entry ||
        entry.subscribers.size === 0
      ) {
        return;
      }
      entry.loading = false;
      entry.error = "Gagal memuat frame Snapshot";
      entry.lastFetchedAt = now();
      emit(entry);
    } finally {
      if (entry.inFlightController === controller) {
        entry.inFlightController = null;
      }
    }
  };

  const handleVisibilityChange = () => {
    if (!isDocumentVisible()) {
      for (const entry of entries.values()) {
        if (entry.inFlightController) {
          entry.requestSeq += 1;
          entry.inFlightController.abort();
          entry.inFlightController = null;
        }
      }
      return;
    }

    const t = now();
    for (const entry of entries.values()) {
      if (entry.subscribers.size > 0 && t - entry.lastFetchedAt >= intervalMs) {
        void fetchForEntry(entry);
      }
    }
  };

  const ensureVisibilityListener = () => {
    if (!visibilityAttached && entries.size > 0) {
      addVisibilityListener(handleVisibilityChange);
      visibilityAttached = true;
    }
  };

  const cleanupVisibilityListenerIfIdle = () => {
    if (visibilityAttached && entries.size === 0) {
      removeVisibilityListener(handleVisibilityChange);
      visibilityAttached = false;
    }
  };

  const destroyEntry = (entry: SnapshotEntry) => {
    if (entry.intervalId !== null) {
      clearInterval(entry.intervalId);
      entry.intervalId = null;
    }
    if (entry.inFlightController) {
      entry.requestSeq += 1;
      entry.inFlightController.abort();
      entry.inFlightController = null;
    } else {
      entry.requestSeq += 1;
    }
    if (entry.snapshotUrl) {
      revokeObjectURL(entry.snapshotUrl);
      entry.snapshotUrl = null;
    }
    entries.delete(entry.cameraId);
    cleanupVisibilityListenerIfIdle();
  };

  const subscribe = (
    cameraId: string,
    url: string,
    subscriber: SnapshotSubscriber
  ): (() => void) => {
    let entry = entries.get(cameraId);

    if (entry && entry.url !== url) {
      // Stream URL changed for the same camera ID: reset previous URL & abort stale fetch
      if (entry.inFlightController) {
        entry.inFlightController.abort();
        entry.inFlightController = null;
      }
      entry.requestSeq += 1;
      if (entry.snapshotUrl) {
        revokeObjectURL(entry.snapshotUrl);
        entry.snapshotUrl = null;
      }
      entry.url = url;
      entry.loading = true;
      entry.error = null;
      entry.lastFetchedAt = 0;
    }

    if (!entry) {
      entry = {
        cameraId,
        url,
        subscribers: new Set(),
        snapshotUrl: null,
        loading: true,
        error: null,
        lastFetchedAt: 0,
        requestSeq: 0,
        inFlightController: null,
        intervalId: null
      };
      entries.set(cameraId, entry);
      const createdEntry = entry;
      createdEntry.intervalId = setInterval(() => {
        if (entries.get(cameraId) === createdEntry) {
          void fetchForEntry(createdEntry);
        }
      }, intervalMs);
      ensureVisibilityListener();
    }

    entry.subscribers.add(subscriber);
    subscriber({
      snapshotUrl: entry.snapshotUrl,
      loading: entry.loading,
      error: entry.error
    });

    const isStaleOrMissing =
      !entry.snapshotUrl || now() - entry.lastFetchedAt >= intervalMs;
    if (isStaleOrMissing && !entry.inFlightController && isDocumentVisible()) {
      void fetchForEntry(entry);
    }

    return () => {
      const current = entries.get(cameraId);
      if (!current) return;
      current.subscribers.delete(subscriber);
      if (current.subscribers.size === 0) {
        destroyEntry(current);
      }
    };
  };

  const refresh = (cameraId: string) => {
    const entry = entries.get(cameraId);
    if (!entry || entry.subscribers.size === 0) return;
    entry.loading = true;
    entry.error = null;
    emit(entry);
    void fetchForEntry(entry);
  };

  const getActiveCameraCount = () => entries.size;
  const getSubscriberCount = (cameraId: string) =>
    entries.get(cameraId)?.subscribers.size ?? 0;

  return {
    subscribe,
    refresh,
    getActiveCameraCount,
    getSubscriberCount
  };
}

export const sharedCameraSnapshotPoller = createCameraSnapshotPoller();
