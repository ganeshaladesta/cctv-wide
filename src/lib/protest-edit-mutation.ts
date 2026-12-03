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
        credentials: "same-origin",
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

export interface SummaryFormInput {
  situation_summary: string;
  actual_crowd_size: string;
  validated_lat: string;
  validated_lng: string;
}

export interface ValidatedSummaryPayload {
  situation_summary: string;
  actual_crowd_size: number | null;
  validated_lat: number | null;
  validated_lng: number | null;
}

export function validateProtestSummaryInput(
  input: SummaryFormInput
): { ok: true; payload: ValidatedSummaryPayload } | { ok: false; error: string } {
  const crowdRaw = input.actual_crowd_size.trim();
  let parsedCrowd: number | null = null;
  if (crowdRaw.length > 0) {
    if (!/^\d+$/.test(crowdRaw)) {
      return { ok: false, error: "Jumlah massa terverifikasi harus berupa angka bulat non-negatif." };
    }
    parsedCrowd = Number.parseInt(crowdRaw, 10);
  }

  const latRaw = input.validated_lat.trim();
  const lngRaw = input.validated_lng.trim();
  if ((latRaw.length > 0) !== (lngRaw.length > 0)) {
    return { ok: false, error: "Koordinat latitude dan longitude harus diisi keduanya atau dikosongkan keduanya." };
  }

  let parsedLat: number | null = null;
  let parsedLng: number | null = null;
  if (latRaw.length > 0 && lngRaw.length > 0) {
    parsedLat = Number(latRaw);
    parsedLng = Number(lngRaw);
    if (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90) {
      return { ok: false, error: "Latitude geospasial tidak valid (harus di antara -90 dan 90)." };
    }
    if (!Number.isFinite(parsedLng) || parsedLng < -180 || parsedLng > 180) {
      return { ok: false, error: "Longitude geospasial tidak valid (harus di antara -180 dan 180)." };
    }
  }

  return {
    ok: true,
    payload: {
      situation_summary: input.situation_summary,
      actual_crowd_size: parsedCrowd,
      validated_lat: parsedLat,
      validated_lng: parsedLng
    }
  };
}

export async function executeProtestSummarySave(options: {
  protestId: string;
  input: SummaryFormInput;
  fetcher?: (input: string, init?: RequestInit) => Promise<Response>;
  onSuccess?: (updated: ProtestEvent, outboundSync?: OutboundSyncSummary | null) => void;
  onError?: (errorMessage: string) => void;
}): Promise<{ ok: boolean; error?: string }> {
  const { protestId, input, fetcher = fetch, onSuccess, onError } = options;

  const validated = validateProtestSummaryInput(input);
  if (!validated.ok) {
    onError?.(validated.error);
    return { ok: false, error: validated.error };
  }

  if (!protestId || inFlightEditIds.has(protestId)) {
    return { ok: false };
  }

  inFlightEditIds.add(protestId);
  try {
    const res = await fetcher(`/api/protests/${protestId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(validated.payload)
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.success) {
      const msg = json?.error || "Gagal memperbarui ringkasan.";
      onError?.(msg);
      return { ok: false, error: msg };
    }

    onSuccess?.(json.data as ProtestEvent, (json.outbound_sync ?? null) as OutboundSyncSummary | null);
    return { ok: true };
  } catch (err: unknown) {
    const msg =
      err instanceof Error && err.message
        ? err.message
        : "Gagal memperbarui ringkasan.";
    onError?.(msg);
    return { ok: false, error: msg };
  } finally {
    inFlightEditIds.delete(protestId);
  }
}


