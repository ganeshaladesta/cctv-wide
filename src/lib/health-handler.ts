import { NextRequest, NextResponse } from "next/server";
import { getDataStore } from "@/lib/data-store";
import { probeStreamUrl } from "@/lib/providers";
import { requireRole, type AuthResolverDeps } from "@/lib/auth-roles";

export const PUBLIC_HEALTH_PAYLOAD = {
  status: "ok",
  service: "SCC - EAGLE EYES"
} as const;

export async function handleHealthGet(
  req: NextRequest,
  deps?: { authDeps?: AuthResolverDeps; probeFn?: typeof probeStreamUrl }
) {
  const sp = req.nextUrl.searchParams;
  const id = sp.get("id");
  const urlParam = sp.get("url");

  if (!id && !urlParam) {
    return NextResponse.json(PUBLIC_HEALTH_PAYLOAD, {
      status: 200,
      headers: { "Cache-Control": "no-store" }
    });
  }

  const auth = await requireRole(["admin", "operator"], req, deps?.authDeps);
  if (!auth.ok) {
    // Unauthenticated/unauthorized callers get minimal public response only; never probe or mutate.
    return NextResponse.json(PUBLIC_HEALTH_PAYLOAD, {
      status: 200,
      headers: { "Cache-Control": "no-store" }
    });
  }

  const store = getDataStore();
  let targetUrl = urlParam || "";
  if (id) {
    const cam = store.getCameraById(id);
    if (!cam) {
      return NextResponse.json({ error: "Camera not found" }, { status: 404 });
    }
    targetUrl = cam.stream_url;
  }

  const probeFn = deps?.probeFn ?? probeStreamUrl;
  const probe = await probeFn(targetUrl);
  if (id) {
    store.updateCameraStatus(id, probe.status);
  }

  return NextResponse.json(
    {
      id: id || null,
      stream_url: targetUrl,
      ...probe,
      checked_at: new Date().toISOString()
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

