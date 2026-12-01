import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import type { UserRole } from "@/lib/types/protests";

const VALID_ROLES = new Set<UserRole>(["admin", "operator", "viewer"]);

export interface MiddlewareRoleStatus {
  authorized: boolean;
  role: UserRole | null;
}

export interface MiddlewareSessionResult {
  response: NextResponse;
  user: User | null;
  roleStatus: MiddlewareRoleStatus;
  configured: boolean;
}

/**
 * Refreshes the Supabase Auth session cookies on incoming requests and
 * verifies the user server-side via supabase.auth.getUser().
 * When `validateRole` is true, also checks public.user_roles via the authenticated SSR client
 * (using RLS user_roles_select_own) and fails closed on any error or inactive/missing role.
 */
export async function updateSupabaseSession(
  request: NextRequest,
  options?: { validateRole?: boolean }
): Promise<MiddlewareSessionResult> {
  let response = NextResponse.next({ request });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey || url.includes("your-project") || anonKey.includes("your-anon")) {
    return {
      response,
      user: null,
      roleStatus: { authorized: false, role: null },
      configured: false
    };
  }

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options: cookieOpts } of cookiesToSet) {
          response.cookies.set(name, value, cookieOpts);
        }
      }
    }
  });

  const {
    data: { user },
    error
  } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      response,
      user: null,
      roleStatus: { authorized: false, role: null },
      configured: true
    };
  }

  if (!options?.validateRole) {
    return {
      response,
      user,
      roleStatus: { authorized: false, role: null },
      configured: true
    };
  }

  try {
    const { data: roleRow, error: roleError } = await supabase
      .from("user_roles")
      .select("role, is_active")
      .eq("user_id", user.id)
      .maybeSingle();

    if (
      roleError ||
      !roleRow ||
      roleRow.is_active !== true ||
      !VALID_ROLES.has(roleRow.role as UserRole)
    ) {
      return {
        response,
        user,
        roleStatus: { authorized: false, role: null },
        configured: true
      };
    }

    return {
      response,
      user,
      roleStatus: { authorized: true, role: roleRow.role as UserRole },
      configured: true
    };
  } catch {
    return {
      response,
      user,
      roleStatus: { authorized: false, role: null },
      configured: true
    };
  }
}
