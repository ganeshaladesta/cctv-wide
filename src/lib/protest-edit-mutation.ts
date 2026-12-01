import type { ProtestEvent } from "./types/protests";

export interface OutboundSyncSummary {
  status?: string;
  job_id?: string | null;
  attempts?: number;
}

export interface SubmitProtestEditParams {
  protestId: string;
  payload: Record<string, any>;
  optimisticPatch?: Partial<ProtestEvent>;
  userRole?: string;
  onOptimistic?: () => void;
  onSuccess?: (updated: ProtestEvent, outboundSync?: OutboundSyncSummary | null) => void;
  onError?: (errorMessage: string) => void;
}

const inFlightEditIds = new Set<string>();
const failedDrafts = new Map<string, Partial<ProtestEvent>>();

export function isProtestEditInFlight(protestId?: string | null): boolean {
  return Boolean(protestId && inFlightEditIds.has(protestId));
}

export function getFailedProtestEditDraft(protestId?: string | null): Partial<ProtestEvent> | null {
  if (!protestId) return null;
  return failedDrafts.get(protestId) || null;
}

export function clearFailedProtestEditDraft(protestId?: string | null): void {
  if (!protestId) return;
  failedDrafts.delete(protestId);
}

/**
 * Executes a protest PATCH mutation outside React modal component lifecycles.
 * Guarantees the HTTP request continues even if Edit Data Unras modal unmounts immediately.
 */
export function submitProtestEditInBackground(params: SubmitProtestEditParams): {
  accepted: boolean;
  promise: Promise<ProtestEvent | null>;
} {
  const { protestId, payload, optimisticPatch, userRole = "operator", onOptimistic, onSuccess, onError } = params;

  if (!protestId || inFlightEditIds.has(protestId)) {
    return {
      accepted: false,
      promise: Promise.resolve(null)
    };
  }

  inFlightEditIds.add(protestId);
  const frozenPayload = JSON.stringify(payload);
  onOptimistic?.();

  const promise = (async (): Promise<ProtestEvent | null> => {
    try {
      const res = await fetch(`/api/protests/${protestId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-scc-user-role": userRole
        },
        body: frozenPayload
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success || !json?.data) {
        throw new Error(json?.error || "Gagal menyimpan data aksi unjuk rasa ke Supabase.");
      }

      failedDrafts.delete(protestId);
      inFlightEditIds.delete(protestId);

      const updated: ProtestEvent = json.data;
      const outboundSync: OutboundSyncSummary | null = json.outbound_sync || null;

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("scc-protest-updated"));
      }

      onSuccess?.(updated, outboundSync);
      return updated;
    } catch (err: any) {
      inFlightEditIds.delete(protestId);
      if (optimisticPatch) {
        failedDrafts.set(protestId, { ...optimisticPatch });
      }
      const message = err?.message || "Terjadi kesalahan saat menyimpan perubahan.";
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("scc-protest-edit-failed", {
            detail: { protestId, error: message }
          })
        );
      }
      onError?.(message);
      return null;
    }
  })();

  return { accepted: true, promise };
}

