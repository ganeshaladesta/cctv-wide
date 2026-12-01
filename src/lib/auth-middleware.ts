import { NextRequest, NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { updateSupabaseSession, type MiddlewareSessionResult } from "@/lib/supabase/middleware";
import { sanitizeRedirectPath } from "@/lib/auth-redirect";

const PUBLIC_PAGE_PREFIXES = ["/login", "/auth/callback", "/access-denied"];
const PUBLIC_API_EXACT = new Set([
  "/api/health",
  "/api/auth/logout",
  "/api/integrations/unras/sync",
  "/api/integrations/unras/outbound-worker",
  "/api/integrations/unras/outbound-callback"
]);

export function isPublicMiddlewarePath(pathname: string): boolean {
  if (PUBLIC_API_EXACT.has(pathname)) return true;
  return PUBLIC_PAGE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export interface MiddlewareDeps {
  resolveSession?: (
    request: NextRequest,
    options: { validateRole: boolean }
  ) => Promise<MiddlewareSessionResult>;
}

function copyCookies(source: NextResponse, target: NextResponse): NextResponse {
  for (const cookie of source.cookies.getAll()) {
    target.cookies.set(cookie);
  }
  return target;
}

export async function handleAuthMiddleware(
  request: NextRequest,
  deps?: MiddlewareDeps
): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const publicRoute = isPublicMiddlewarePath(pathname);

  const resolve = deps?.resolveSession ?? updateSupabaseSession;
  const { response, user, roleStatus } = await resolve(request, {
    validateRole: !publicRoute
  });

  if (publicRoute) {
    return response;
  }

  if (!user) {
    if (pathname.startsWith("/api/")) {
      return copyCookies(
        response,
        NextResponse.json(
          {
            success: false,
            error: "Otentikasi diperlukan: silakan login kembali.",
            code: "UNAUTHENTICATED"
          },
          { status: 401 }
        )
      );
    }

    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    const safeNext = sanitizeRedirectPath(`${pathname}${search}`, "/");
    loginUrl.search = safeNext !== "/" ? `?next=${encodeURIComponent(safeNext)}` : "";
    return copyCookies(response, NextResponse.redirect(loginUrl));
  }

  if (!roleStatus.authorized) {
    if (pathname.startsWith("/api/")) {
      return copyCookies(
        response,
        NextResponse.json(
          {
            success: false,
            error: "Akses ditolak.",
            code: "FORBIDDEN"
          },
          { status: 403 }
        )
      );
    }

    const deniedUrl = request.nextUrl.clone();
    deniedUrl.pathname = "/access-denied";
    deniedUrl.search = "";
    return copyCookies(response, NextResponse.redirect(deniedUrl));
  }

  return response;
}

