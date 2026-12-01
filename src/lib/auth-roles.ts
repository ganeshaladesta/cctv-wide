/**
 * SCC - EAGLE EYES — Role-Based Access Control (RBAC) & Server-Verified Authentication
 * Copyright: Developed by Ganesha Ladesta
 */

import type { DatabaseSync } from "node:sqlite";
import { NextRequest, NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import type { UserProfile, UserRole } from "@/lib/types/protests";
import { getSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface UserRoleRecord {
  user_id: string;
  role: UserRole;
  is_active: boolean;
}

export interface AuthResolverDeps {
  /**
   * Test-only / DI override for verifying the Supabase Auth user from the request.
   */
  verifyUser?: (req?: NextRequest | Request) => Promise<User | null>;
  /**
   * Test-only / DI override for looking up the authoritative role record.
   */
  lookupRole?: (userId: string) => Promise<UserRoleRecord | null>;
  /**
   * Optional isolated SQLite DB for Safe Local Test Mode role lookups.
   */
  sqliteDb?: DatabaseSync;
}

export type AuthFailureReason =
  | "unauthenticated"
  | "invalid_session"
  | "missing_role"
  | "inactive_account"
  | "forbidden"
  | "auth_unavailable";

export type AuthGuardResult =
  | { ok: true; user: UserProfile }
  | { ok: false; status: 401 | 403 | 503; reason: AuthFailureReason; error: string };

const VALID_ROLES = new Set<UserRole>(["admin", "operator", "viewer"]);

/**
 * Ensures any input ID string is converted to a valid PostgreSQL UUID.
 */
export function ensureValidUuid(id?: string | null): string {
  if (!id) return "00000000-0000-0000-0000-000000000000";
  const trimmed = id.trim();
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRegex.test(trimmed)) return trimmed.toLowerCase();

  let hash1 = 0x811c9dc5;
  let hash2 = 0x41c64e6d;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed.charCodeAt(i);
    hash1 = Math.imul(hash1 ^ ch, 0x01000193);
    hash2 = Math.imul(hash2 ^ ch, 0x5bd1e995);
  }
  const h1 = (hash1 >>> 0).toString(16).padStart(8, "0");
  const h2 = (hash2 >>> 0).toString(16).padStart(8, "0");
  const combined = (h1 + h2 + h1 + h2).slice(0, 32);
  return `${combined.slice(0, 8)}-${combined.slice(8, 12)}-4${combined.slice(13, 16)}-a${combined.slice(17, 20)}-${combined.slice(20, 32)}`;
}

/**
 * Sanitizes redirect targets so only safe relative paths are allowed (prevents open redirects).
 */
export function sanitizeRedirectPath(rawPath?: string | null, fallback = "/"): string {
  if (!rawPath) return fallback;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed, "http://localhost");
    if (parsed.origin !== "http://localhost") return fallback;
    if (parsed.pathname.startsWith("/login")) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

function extractBearerToken(req?: NextRequest | Request): string | null {
  if (!req) return null;
  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

async function defaultVerifyUser(req?: NextRequest | Request): Promise<User | null> {
  // 1. If a Bearer token is explicitly provided, verify it server-side with Supabase Auth
  const bearerToken = extractBearerToken(req);
  if (bearerToken) {
    const adminClient = getSupabaseAdminClient();
    if (!adminClient) return null;
    const { data, error } = await adminClient.auth.getUser(bearerToken);
    if (error || !data?.user) return null;
    return data.user;
  }

  // 2. Otherwise verify the HTTP-only SSR session cookie via supabase.auth.getUser()
  const serverClient = await createSupabaseServerClient();
  if (!serverClient) return null;
  const { data, error } = await serverClient.auth.getUser();
  if (error || !data?.user) return null;
  return data.user;
}

async function defaultLookupRole(
  userId: string,
  sqliteDb?: DatabaseSync
): Promise<UserRoleRecord | null> {
  if (sqliteDb) {
    const row = sqliteDb
      .prepare(`SELECT user_id, role, is_active FROM user_roles WHERE user_id = ?`)
      .get(userId) as { user_id: string; role: string; is_active: number | boolean } | undefined;
    if (!row || !VALID_ROLES.has(row.role as UserRole)) return null;
    return {
      user_id: row.user_id,
      role: row.role as UserRole,
      is_active: Boolean(row.is_active)
    };
  }

  const adminClient = getSupabaseAdminClient();
  if (!adminClient) return null;

  const { data, error } = await adminClient
    .from("user_roles")
    .select("user_id, role, is_active")
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !data || !VALID_ROLES.has(data.role as UserRole)) {
    return null;
  }

  return {
    user_id: data.user_id,
    role: data.role as UserRole,
    is_active: Boolean(data.is_active)
  };
}

/**
 * Resolves the currently authenticated user and authoritative server-side role.
 * Never trusts x-scc-user-* headers, user_metadata, unverified JWTs, or default fallbacks.
 */
export async function getCurrentUser(
  req?: NextRequest | Request,
  deps?: AuthResolverDeps
): Promise<AuthGuardResult> {
  const hasCustomVerifier = Boolean(deps?.verifyUser);
  if (!hasCustomVerifier && !isSupabaseConfigured()) {
    return {
      ok: false,
      status: 401,
      reason: "unauthenticated",
      error: "Otentikasi diperlukan: sesi pengguna tidak tersedia."
    };
  }

  const verifiedUser = deps?.verifyUser
    ? await deps.verifyUser(req)
    : await defaultVerifyUser(req);

  if (!verifiedUser || !verifiedUser.id) {
    return {
      ok: false,
      status: 401,
      reason: "unauthenticated",
      error: "Otentikasi diperlukan: silakan login kembali."
    };
  }

  const roleRecord = deps?.lookupRole
    ? await deps.lookupRole(verifiedUser.id)
    : await defaultLookupRole(verifiedUser.id, deps?.sqliteDb);

  if (!roleRecord) {
    return {
      ok: false,
      status: 403,
      reason: "missing_role",
      error: "Akses ditolak: akun belum memiliki peran (role) yang terdaftar."
    };
  }

  if (!roleRecord.is_active) {
    return {
      ok: false,
      status: 403,
      reason: "inactive_account",
      error: "Akses ditolak: akun pengguna tidak aktif."
    };
  }

  const displayName =
    (typeof verifiedUser.user_metadata?.name === "string" &&
      verifiedUser.user_metadata.name.trim()) ||
    verifiedUser.email ||
    "Pengguna SCC";

  return {
    ok: true,
    user: {
      id: ensureValidUuid(verifiedUser.id),
      email: verifiedUser.email || "",
      name: displayName,
      role: roleRecord.role,
      agency:
        (typeof verifiedUser.user_metadata?.agency === "string" &&
          verifiedUser.user_metadata.agency.trim()) ||
        "SCC Eagle Eyes"
    }
  };
}

export async function requireAuthenticatedUser(
  req?: NextRequest | Request,
  deps?: AuthResolverDeps
): Promise<AuthGuardResult> {
  return getCurrentUser(req, deps);
}

export async function requireRole(
  allowedRoles: UserRole[],
  req?: NextRequest | Request,
  deps?: AuthResolverDeps
): Promise<AuthGuardResult> {
  const auth = await getCurrentUser(req, deps);
  if (!auth.ok) return auth;

  if (!allowedRoles.includes(auth.user.role)) {
    return {
      ok: false,
      status: 403,
      reason: "forbidden",
      error: `Akses ditolak: peran '${auth.user.role}' tidak memiliki izin untuk operasi ini.`
    };
  }

  return auth;
}

/**
 * Convenience helper for Next.js API route handlers.
 */
export function authErrorResponse(result: Extract<AuthGuardResult, { ok: false }>): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: result.error,
      code: result.reason.toUpperCase()
    },
    { status: result.status }
  );
}

function extractRole(userOrRole: UserProfile | UserRole): UserRole {
  return typeof userOrRole === "string" ? userOrRole : userOrRole.role;
}

export function canCreateProtest(userOrRole: UserProfile | UserRole): boolean {
  const role = extractRole(userOrRole);
  return role === "admin" || role === "operator";
}

export function canEditProtest(userOrRole: UserProfile | UserRole): boolean {
  const role = extractRole(userOrRole);
  return role === "admin" || role === "operator";
}

export function canUpdateStatus(userOrRole: UserProfile | UserRole): boolean {
  const role = extractRole(userOrRole);
  return role === "admin" || role === "operator";
}

export function canLinkCCTV(userOrRole: UserProfile | UserRole): boolean {
  const role = extractRole(userOrRole);
  return role === "admin" || role === "operator";
}

export function canDeleteProtest(userOrRole: UserProfile | UserRole): boolean {
  return extractRole(userOrRole) === "admin";
}

export function canTriggerSync(userOrRole: UserProfile | UserRole): boolean {
  const role = extractRole(userOrRole);
  return role === "admin" || role === "operator";
}

export function canTriggerManualSync(userOrRole: UserProfile | UserRole): boolean {
  const role = extractRole(userOrRole);
  return role === "admin" || role === "operator";
}

export function canViewSyncLogs(userOrRole: UserProfile | UserRole): boolean {
  const role = extractRole(userOrRole);
  return role === "admin" || role === "operator" || role === "viewer";
}

export function canManageUsers(userOrRole: UserProfile | UserRole): boolean {
  return extractRole(userOrRole) === "admin";
}

export function canStageAnalytics(userOrRole: UserProfile | UserRole): boolean {
  const role = extractRole(userOrRole);
  return role === "admin" || role === "operator";
}

export function canPublishAnalytics(userOrRole: UserProfile | UserRole): boolean {
  return extractRole(userOrRole) === "admin";
}

export function canViewInfographics(userOrRole: UserProfile | UserRole): boolean {
  const role = extractRole(userOrRole);
  return role === "admin" || role === "operator" || role === "viewer";
}
