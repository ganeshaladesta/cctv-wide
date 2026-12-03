"use client";

import { useState, useEffect, useCallback, useRef } from "react";

export interface FavoriteRecord {
  cameraId: string;
  addedAt: string;
}

const FAVORITES_STORAGE_PREFIX = "scc_eagle_eyes_favorites";
const FAVORITES_SYNC_EVENT = "scc-eagle-eyes-favorites-sync";
const FIRST_LOAD_SESSION_KEY = "scc_eagle_eyes_first_load_done";

let cachedUserKey: string | null | undefined = undefined;
let inFlightUserPromise: Promise<string | null> | null = null;

export function clearFavoritesUserCache(): void {
  cachedUserKey = undefined;
  inFlightUserPromise = null;
}

async function resolveFavoritesUserKey(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  if (cachedUserKey !== undefined) return cachedUserKey;
  if (inFlightUserPromise) return inFlightUserPromise;

  inFlightUserPromise = fetch("/api/auth/me", {
    credentials: "same-origin",
    cache: "no-store"
  })
    .then(async (res) => {
      if (!res.ok) {
        cachedUserKey = null;
        return null;
      }
      const json = await res.json();
      const rawId = json?.user?.id ?? json?.user?.email;
      const resolved =
        typeof rawId === "string" && rawId.trim().length > 0
          ? rawId.trim()
          : null;
      cachedUserKey = resolved;
      return resolved;
    })
    .catch(() => {
      cachedUserKey = null;
      return null;
    })
    .finally(() => {
      inFlightUserPromise = null;
    });

  return inFlightUserPromise;
}

function getFavoritesStorageKey(userKey: string | null): string | null {
  if (!userKey) return null;
  return `${FAVORITES_STORAGE_PREFIX}:${userKey}`;
}

function readFavoritesFromStorage(userKey: string | null): FavoriteRecord[] {
  if (typeof window === "undefined") return [];
  const storageKey = getFavoritesStorageKey(userKey);
  if (!storageKey) return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const valid: FavoriteRecord[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === "object" &&
        typeof item.cameraId === "string" &&
        item.cameraId.trim().length > 0 &&
        !seen.has(item.cameraId)
      ) {
        seen.add(item.cameraId);
        valid.push({
          cameraId: item.cameraId,
          addedAt:
            typeof item.addedAt === "string"
              ? item.addedAt
              : new Date().toISOString()
        });
      }
    }
    return valid;
  } catch {
    return [];
  }
}

function writeFavoritesToStorage(
  userKey: string | null,
  records: FavoriteRecord[]
): void {
  if (typeof window === "undefined") return;
  const storageKey = getFavoritesStorageKey(userKey);
  if (!storageKey) return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(records));
    window.dispatchEvent(new CustomEvent(FAVORITES_SYNC_EVENT));
  } catch {}
}

export function useFavorites() {
  const [favorites, setFavorites] = useState<FavoriteRecord[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const userKeyRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    resolveFavoritesUserKey().then((userKey) => {
      if (cancelled) return;
      userKeyRef.current = userKey;
      setFavorites(readFavoritesFromStorage(userKey));
      setHydrated(true);
    });

    const handleSync = () => {
      const activeKey = userKeyRef.current ?? cachedUserKey ?? null;
      if (activeKey === null && cachedUserKey === undefined) return;
      setFavorites(readFavoritesFromStorage(activeKey));
    };
    window.addEventListener(FAVORITES_SYNC_EVENT, handleSync);
    window.addEventListener("storage", handleSync);
    return () => {
      cancelled = true;
      window.removeEventListener(FAVORITES_SYNC_EVENT, handleSync);
      window.removeEventListener("storage", handleSync);
    };
  }, []);

  const isFavorite = useCallback(
    (cameraId: string): boolean => {
      return favorites.some((f) => f.cameraId === cameraId);
    },
    [favorites]
  );

  const addFavorite = useCallback((cameraId: string) => {
    const activeKey = userKeyRef.current ?? cachedUserKey ?? null;
    if (!cameraId || !activeKey) return;
    const current = readFavoritesFromStorage(activeKey);
    if (current.some((f) => f.cameraId === cameraId)) return;
    const next: FavoriteRecord[] = [
      { cameraId, addedAt: new Date().toISOString() },
      ...current
    ];
    writeFavoritesToStorage(activeKey, next);
    setFavorites(next);
  }, []);

  const removeFavorite = useCallback((cameraId: string) => {
    const activeKey = userKeyRef.current ?? cachedUserKey ?? null;
    if (!activeKey) return;
    const current = readFavoritesFromStorage(activeKey);
    const next = current.filter((f) => f.cameraId !== cameraId);
    writeFavoritesToStorage(activeKey, next);
    setFavorites(next);
  }, []);

  const toggleFavorite = useCallback((cameraId: string) => {
    const activeKey = userKeyRef.current ?? cachedUserKey ?? null;
    if (!cameraId || !activeKey) return;
    const current = readFavoritesFromStorage(activeKey);
    const exists = current.some((f) => f.cameraId === cameraId);
    const next = exists
      ? current.filter((f) => f.cameraId !== cameraId)
      : [{ cameraId, addedAt: new Date().toISOString() }, ...current];
    writeFavoritesToStorage(activeKey, next);
    setFavorites(next);
  }, []);

  return {
    favorites,
    hydrated,
    isFavorite,
    addFavorite,
    removeFavorite,
    toggleFavorite
  };
}

export function usePrefersReducedMotion(): boolean {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPrefersReducedMotion(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  return prefersReducedMotion;
}

export function useFirstLoad(durationMs = 5000) {
  const [isFirstLoad, setIsFirstLoad] = useState(false);
  const [minDurationDone, setMinDurationDone] = useState(false);
  const [appReady, setAppReady] = useState(false);
  const prefersReducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    if (typeof window === "undefined") return;

    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let alreadyLoaded = false;
    try {
      alreadyLoaded = Boolean(
        window.sessionStorage.getItem(FIRST_LOAD_SESSION_KEY)
      );
    } catch {}

    if (alreadyLoaded) {
      setIsFirstLoad(false);
      setMinDurationDone(true);
      setAppReady(true);
      return;
    }

    setIsFirstLoad(true);

    // Track actual document / initialization readiness
    const markReady = () => setAppReady(true);
    if (document.readyState === "complete") {
      markReady();
    } else {
      window.addEventListener("load", markReady, { once: true });
    }

    // Safety readiness timeout in case an external subresource stalls window.load indefinitely
    const fallbackReadyTimer = window.setTimeout(
      markReady,
      Math.max(durationMs + 4000, 9000)
    );

    const effectiveMinDuration = reduced ? 450 : durationMs;
    const minTimer = window.setTimeout(() => {
      setMinDurationDone(true);
    }, effectiveMinDuration);

    return () => {
      window.removeEventListener("load", markReady);
      window.clearTimeout(fallbackReadyTimer);
      window.clearTimeout(minTimer);
    };
  }, [durationMs]);

  // Dismiss only once BOTH minimum initial display duration AND app initialization are complete
  useEffect(() => {
    if (!isFirstLoad || !minDurationDone || !appReady) return;
    try {
      window.sessionStorage.setItem(FIRST_LOAD_SESSION_KEY, "1");
    } catch {}
    setIsFirstLoad(false);
  }, [isFirstLoad, minDurationDone, appReady]);

  const dismissFirstLoad = useCallback(() => {
    try {
      window.sessionStorage.setItem(FIRST_LOAD_SESSION_KEY, "1");
    } catch {}
    setMinDurationDone(true);
    setAppReady(true);
    setIsFirstLoad(false);
  }, []);

  return {
    isFirstLoad,
    appReady,
    minDurationDone,
    prefersReducedMotion,
    dismissFirstLoad
  };
}

export function useDropdown<T extends HTMLElement = HTMLDivElement>(
  itemCount = 0,
  onSelectIndex?: (index: number) => void
) {
  const [isOpen, setIsOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState<number>(-1);
  const containerRef = useRef<T | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const close = useCallback(() => {
    setIsOpen(false);
    setFocusedIndex(-1);
  }, []);

  const toggle = useCallback(() => {
    setIsOpen((prev) => !prev);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      const inContainer =
        containerRef.current && containerRef.current.contains(target);
      const inMenu = menuRef.current && menuRef.current.contains(target);
      if (!inContainer && !inMenu) {
        close();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "ArrowDown" && itemCount > 0) {
        e.preventDefault();
        setFocusedIndex((prev) => (prev + 1) % itemCount);
      } else if (e.key === "ArrowUp" && itemCount > 0) {
        e.preventDefault();
        setFocusedIndex((prev) => (prev - 1 + itemCount) % itemCount);
      } else if (e.key === "Enter" && focusedIndex >= 0 && onSelectIndex) {
        e.preventDefault();
        onSelectIndex(focusedIndex);
        close();
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, itemCount, focusedIndex, onSelectIndex, close]);

  return {
    isOpen,
    setIsOpen,
    focusedIndex,
    setFocusedIndex,
    containerRef,
    menuRef,
    close,
    toggle
  };
}
