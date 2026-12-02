import type { ProtestCameraLink } from "@/lib/types/protests";

export function addLinkingCameraId(prev: Set<string>, cameraId: string): Set<string> {
  if (prev.has(cameraId)) return prev;
  const next = new Set(prev);
  next.add(cameraId);
  return next;
}

export function removeLinkingCameraId(prev: Set<string>, cameraId: string): Set<string> {
  if (!prev.has(cameraId)) return prev;
  const next = new Set(prev);
  next.delete(cameraId);
  return next;
}

export function mergeLinkedCamera(
  prev: ProtestCameraLink[],
  createdLink: ProtestCameraLink
): ProtestCameraLink[] {
  if (prev.some((l) => l.camera_id === createdLink.camera_id)) {
    return prev;
  }
  return [...prev, createdLink];
}

export interface ConcurrentCameraLinkParams {
  protestId: string;
  cameraId: string;
  inFlightRef: { current: Set<string> };
  setLinkingCameraIds: (updater: (prev: Set<string>) => Set<string>) => void;
  requestLink: (protestId: string, cameraId: string) => Promise<ProtestCameraLink>;
  onSuccess: (link: ProtestCameraLink) => void;
  onError: (cameraId: string, message: string) => void;
}

/**
 * Executes an independent per-camera link request without blocking other cameras.
 * Duplicate in-flight requests for the same cameraId are ignored synchronously.
 */
export async function linkCameraConcurrently({
  protestId,
  cameraId,
  inFlightRef,
  setLinkingCameraIds,
  requestLink,
  onSuccess,
  onError
}: ConcurrentCameraLinkParams): Promise<boolean> {
  if (!cameraId || inFlightRef.current.has(cameraId)) {
    return false;
  }

  inFlightRef.current.add(cameraId);
  setLinkingCameraIds((prev) => addLinkingCameraId(prev, cameraId));

  try {
    const createdLink = await requestLink(protestId, cameraId);
    onSuccess(createdLink);
    return true;
  } catch (err) {
    const message =
      err instanceof Error && err.message
        ? err.message
        : "Gagal menautkan CCTV.";
    onError(cameraId, message);
    return false;
  } finally {
    inFlightRef.current.delete(cameraId);
    setLinkingCameraIds((prev) => removeLinkingCameraId(prev, cameraId));
  }
}

