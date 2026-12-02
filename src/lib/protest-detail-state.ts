export interface StaleContextCheck {
  mounted: boolean;
  requestSeq: number;
  currentSeq: number;
  requestProtestId: string;
  currentProtestId: string | null;
  aborted?: boolean;
}

/**
 * Returns true when an async protest response or mutation callback is stale
 * (unmounted, aborted, superseded by a newer request, or targeting a different protestId).
 */
export function isStaleProtestContext({
  mounted,
  requestSeq,
  currentSeq,
  requestProtestId,
  currentProtestId,
  aborted = false
}: StaleContextCheck): boolean {
  if (!mounted || aborted) return true;
  if (requestSeq !== currentSeq) return true;
  if (!currentProtestId || requestProtestId !== currentProtestId) return true;
  return false;
}

export interface GuardedDetailFetchParams<T> {
  protestId: string;
  requestSeq: number;
  signal: AbortSignal;
  isCurrent: () => boolean;
  fetcher: (id: string, signal: AbortSignal) => Promise<T>;
  onStart: () => void;
  onSuccess: (data: T) => void;
  onError: (message: string) => void;
  onFinally: () => void;
}

/**
 * Executes a protest detail fetch with AbortController and request-identity guarding.
 * Stale or aborted responses are completely ignored.
 */
export async function executeGuardedProtestFetch<T>({
  protestId,
  signal,
  isCurrent,
  fetcher,
  onStart,
  onSuccess,
  onError,
  onFinally
}: GuardedDetailFetchParams<T>): Promise<boolean> {
  onStart();
  try {
    const data = await fetcher(protestId, signal);
    if (signal.aborted || !isCurrent()) {
      return false;
    }
    onSuccess(data);
    return true;
  } catch (err) {
    if (
      signal.aborted ||
      (err instanceof Error && err.name === "AbortError") ||
      !isCurrent()
    ) {
      return false;
    }
    const message =
      err instanceof Error && err.message
        ? err.message
        : "Terjadi kesalahan saat memuat data.";
    onError(message);
    return false;
  } finally {
    if (!signal.aborted && isCurrent()) {
      onFinally();
    }
  }
}

