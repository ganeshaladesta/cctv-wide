import type { UserRole } from "@/lib/types/protests";
import {
  buildAnalyticsInfographicsUrl,
  mapAnalyticsApiError,
  type AnalyticsFilterState,
  type AnalyticsInfographicsData,
  type AnalyticsPublicationHistoryItem
} from "@/lib/analytics-ui";

export const ANALYTICS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

export type CacheStatus = "miss" | "fresh" | "stale";

export interface CacheLookupResult<T> {
  key: string;
  status: CacheStatus;
  data: T | null;
}

export interface AuthMeUser {
  id: string;
  email?: string | null;
  name?: string | null;
  role: UserRole | null;
}

export type AnalyticsFetcher = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

interface InflightEntry<T> {
  epoch: number;
  promise: Promise<T>;
  controller: AbortController;
  subscribers: number;
}

export class AnalyticsApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "AnalyticsApiError";
    this.status = status;
  }
}

const FILTER_KEYS: Array<keyof AnalyticsFilterState> = [
  "tahun",
  "urutan_bulan",
  "regional",
  "provinsi",
  "kp_kpw",
  "kategori_aliansi",
  "kategori_isu"
];

// Application-memory only (no localStorage / sessionStorage).
const infographicsCache = new Map<string, CacheEntry<AnalyticsInfographicsData>>();
const publicationsCache = new Map<string, CacheEntry<AnalyticsPublicationHistoryItem[]>>();
const inflightInfographics = new Map<string, InflightEntry<AnalyticsInfographicsData>>();
const inflightPublications = new Map<string, InflightEntry<AnalyticsPublicationHistoryItem[]>>();

let authMeCache: CacheEntry<AuthMeUser> | null = null;
let inflightAuthMe: InflightEntry<AuthMeUser> | null = null;

let activeUserKey: string | null = null;
let cacheEpoch = 0;

function defaultFetcher(input: string, init?: RequestInit): Promise<Response> {
  return fetch(input, init);
}

export function normalizeAnalyticsFilterKey(
  filters?: Partial<AnalyticsFilterState>
): string {
  if (!filters) return "";
  const params = new URLSearchParams();
  const sortedKeys = [...FILTER_KEYS].sort();
  for (const key of sortedKeys) {
    const raw = filters[key];
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed.length > 0) {
        params.set(key, trimmed);
      }
    }
  }
  return params.toString();
}

export function normalizePublicationsKey(page = 1, limit = 20): string {
  return `page=${page}&limit=${limit}`;
}

function getCacheStatus<T>(
  entry: CacheEntry<T> | null | undefined,
  now = Date.now(),
  ttlMs = ANALYTICS_CACHE_TTL_MS
): CacheStatus {
  if (!entry) return "miss";
  return now - entry.fetchedAt < ttlMs ? "fresh" : "stale";
}

function abortInflightMap<T>(map: Map<string, InflightEntry<T>>): void {
  for (const entry of map.values()) {
    try {
      entry.controller.abort();
    } catch {
      // ignore abort errors
    }
  }
  map.clear();
}

/**
 * Clears cached analytics datasets and publication history while preserving user identity.
 * Used on publication, rollback, and explicit user reload ("Muat Ulang").
 */
export function invalidateAnalyticsDataCache(): void {
  cacheEpoch += 1;
  infographicsCache.clear();
  publicationsCache.clear();
  abortInflightMap(inflightInfographics);
  abortInflightMap(inflightPublications);
}

/**
 * Clears all analytics and auth-me caches (e.g. on logout or 401/403).
 */
export function clearAnalyticsCache(): void {
  invalidateAnalyticsDataCache();
  authMeCache = null;
  if (inflightAuthMe) {
    try {
      inflightAuthMe.controller.abort();
    } catch {}
    inflightAuthMe = null;
  }
  activeUserKey = null;
}

/**
 * Ensures cached analytics data is never shared across different authenticated users or roles.
 */
export function syncAnalyticsCacheUser(
  user: { id?: string | null; role?: UserRole | null } | null
): void {
  if (!user || !user.id) {
    if (activeUserKey !== null) {
      clearAnalyticsCache();
    }
    return;
  }
  const nextKey = `${user.id}:${user.role ?? ""}`;
  if (activeUserKey !== null && activeUserKey !== nextKey) {
    invalidateAnalyticsDataCache();
  }
  activeUserKey = nextKey;
}

export function getAnalyticsCacheEpoch(): number {
  return cacheEpoch;
}

export function getInfographicsCacheState(
  filters: Partial<AnalyticsFilterState>,
  now = Date.now(),
  ttlMs = ANALYTICS_CACHE_TTL_MS
): CacheLookupResult<AnalyticsInfographicsData> {
  const key = normalizeAnalyticsFilterKey(filters);
  const entry = infographicsCache.get(key);
  return {
    key,
    status: getCacheStatus(entry, now, ttlMs),
    data: entry?.data ?? null
  };
}

export function getPublicationsCacheState(
  page = 1,
  limit = 20,
  now = Date.now(),
  ttlMs = ANALYTICS_CACHE_TTL_MS
): CacheLookupResult<AnalyticsPublicationHistoryItem[]> {
  const key = normalizePublicationsKey(page, limit);
  const entry = publicationsCache.get(key);
  return {
    key,
    status: getCacheStatus(entry, now, ttlMs),
    data: entry?.data ?? null
  };
}

export function getAuthMeCacheState(
  now = Date.now(),
  ttlMs = ANALYTICS_CACHE_TTL_MS
): CacheLookupResult<AuthMeUser> {
  return {
    key: "auth:me",
    status: getCacheStatus(authMeCache, now, ttlMs),
    data: authMeCache?.data ?? null
  };
}

function attachCallerSignal<T>(
  entry: InflightEntry<T>,
  map: Map<string, InflightEntry<T>> | null,
  key: string,
  signal?: AbortSignal
): Promise<T> {
  entry.subscribers += 1;
  let released = false;

  const release = () => {
    if (released) return;
    released = true;
    entry.subscribers = Math.max(0, entry.subscribers - 1);
    if (entry.subscribers === 0 && !entry.controller.signal.aborted) {
      entry.controller.abort();
      if (map && map.get(key) === entry) {
        map.delete(key);
      }
    }
  };

  if (signal) {
    if (signal.aborted) {
      release();
      return Promise.reject(new DOMException("Aborted", "AbortError"));
    }
    signal.addEventListener("abort", release, { once: true });
  }

  return entry.promise.finally(() => {
    if (signal) {
      signal.removeEventListener("abort", release);
    }
    released = true;
  });
}

export async function fetchInfographicsWithCache(options: {
  filters: Partial<AnalyticsFilterState>;
  forceRefresh?: boolean;
  signal?: AbortSignal;
  fetcher?: AnalyticsFetcher;
  now?: number;
  ttlMs?: number;
}): Promise<AnalyticsInfographicsData> {
  const {
    filters,
    forceRefresh = false,
    signal,
    fetcher = defaultFetcher,
    now = Date.now(),
    ttlMs = ANALYTICS_CACHE_TTL_MS
  } = options;

  const key = normalizeAnalyticsFilterKey(filters);

  if (!forceRefresh) {
    const cached = infographicsCache.get(key);
    if (cached && getCacheStatus(cached, now, ttlMs) === "fresh") {
      return cached.data;
    }
  }

  const existing = inflightInfographics.get(key);
  if (existing && existing.epoch === cacheEpoch && !forceRefresh) {
    return attachCallerSignal(existing, inflightInfographics, key, signal);
  }

  const requestEpoch = cacheEpoch;
  const controller = new AbortController();
  const url = buildAnalyticsInfographicsUrl(filters);

  const promise = (async () => {
    try {
      const res = await fetcher(url, {
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          clearAnalyticsCache();
        }
        throw new AnalyticsApiError(res.status, mapAnalyticsApiError(res.status, json.error));
      }
      const data = (json.data ?? null) as AnalyticsInfographicsData;
      // Only commit to cache if no invalidation/logout happened while in flight
      if (requestEpoch === cacheEpoch) {
        infographicsCache.set(key, { data, fetchedAt: now });
      }
      return data;
    } finally {
      const current = inflightInfographics.get(key);
      if (current?.controller === controller) {
        inflightInfographics.delete(key);
      }
    }
  })();

  const entry: InflightEntry<AnalyticsInfographicsData> = {
    epoch: requestEpoch,
    promise,
    controller,
    subscribers: 0
  };
  inflightInfographics.set(key, entry);

  return attachCallerSignal(entry, inflightInfographics, key, signal);
}

export async function fetchPublicationsWithCache(options: {
  page?: number;
  limit?: number;
  forceRefresh?: boolean;
  signal?: AbortSignal;
  fetcher?: AnalyticsFetcher;
  now?: number;
  ttlMs?: number;
} = {}): Promise<AnalyticsPublicationHistoryItem[]> {
  const {
    page = 1,
    limit = 20,
    forceRefresh = false,
    signal,
    fetcher = defaultFetcher,
    now = Date.now(),
    ttlMs = ANALYTICS_CACHE_TTL_MS
  } = options;

  const key = normalizePublicationsKey(page, limit);

  if (!forceRefresh) {
    const cached = publicationsCache.get(key);
    if (cached && getCacheStatus(cached, now, ttlMs) === "fresh") {
      return cached.data;
    }
  }

  const existing = inflightPublications.get(key);
  if (existing && existing.epoch === cacheEpoch && !forceRefresh) {
    return attachCallerSignal(existing, inflightPublications, key, signal);
  }

  const requestEpoch = cacheEpoch;
  const controller = new AbortController();
  const url = `/api/analytics/publications?page=${page}&limit=${limit}`;

  const promise = (async () => {
    try {
      const res = await fetcher(url, {
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          clearAnalyticsCache();
        }
        throw new AnalyticsApiError(res.status, mapAnalyticsApiError(res.status, json.error));
      }
      const list = (json.data?.publications ?? []) as AnalyticsPublicationHistoryItem[];
      if (requestEpoch === cacheEpoch) {
        publicationsCache.set(key, { data: list, fetchedAt: now });
      }
      return list;
    } finally {
      const current = inflightPublications.get(key);
      if (current?.controller === controller) {
        inflightPublications.delete(key);
      }
    }
  })();

  const entry: InflightEntry<AnalyticsPublicationHistoryItem[]> = {
    epoch: requestEpoch,
    promise,
    controller,
    subscribers: 0
  };
  inflightPublications.set(key, entry);

  return attachCallerSignal(entry, inflightPublications, key, signal);
}

export async function fetchAuthMeWithCache(options: {
  forceRefresh?: boolean;
  signal?: AbortSignal;
  fetcher?: AnalyticsFetcher;
  now?: number;
  ttlMs?: number;
} = {}): Promise<AuthMeUser> {
  const {
    forceRefresh = false,
    signal,
    fetcher = defaultFetcher,
    now = Date.now(),
    ttlMs = ANALYTICS_CACHE_TTL_MS
  } = options;

  if (!forceRefresh && authMeCache && getCacheStatus(authMeCache, now, ttlMs) === "fresh") {
    return authMeCache.data;
  }

  if (inflightAuthMe && inflightAuthMe.epoch === cacheEpoch && !forceRefresh) {
    return attachCallerSignal(inflightAuthMe, null, "auth:me", signal);
  }

  const requestEpoch = cacheEpoch;
  const controller = new AbortController();

  const promise = (async () => {
    try {
      const res = await fetcher("/api/auth/me", {
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          clearAnalyticsCache();
        }
        throw new AnalyticsApiError(res.status, mapAnalyticsApiError(res.status, json.error));
      }
      const user = (json.user ?? {}) as AuthMeUser;
      if (requestEpoch === cacheEpoch) {
        syncAnalyticsCacheUser({ id: user.id, role: user.role ?? null });
        authMeCache = { data: user, fetchedAt: now };
      }
      return user;
    } finally {
      if (inflightAuthMe?.controller === controller) {
        inflightAuthMe = null;
      }
    }
  })();

  inflightAuthMe = {
    epoch: requestEpoch,
    promise,
    controller,
    subscribers: 0
  };

  return attachCallerSignal(inflightAuthMe, null, "auth:me", signal);
}
