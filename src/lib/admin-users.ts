import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { UserProfile, UserRole } from "@/lib/types/protests";
import { getSupabaseAdminClient } from "@/lib/supabase";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_ROLES = new Set<UserRole>(["admin", "operator", "viewer"]);
export const ADMIN_USERS_PAGE_SIZE = 200;
const MAX_ADMIN_USERS_PAGES = 1000;

export interface AdminUserDeps {
  sqliteDb?: DatabaseSync;
  createAuthUser?: (input: {
    email: string;
    password: string;
    name?: string;
    agency?: string;
  }) => Promise<{ id: string; email: string }>;
  deleteAuthUser?: (userId: string) => Promise<void>;
  listAuthUsersPage?: (
    page: number,
    perPage: number
  ) => Promise<{
    users: Array<{ id?: string; email?: string | null }>;
    error?: { message: string } | null;
  }>;
}

export interface ProvisionUserInput {
  email: string;
  password: string;
  role: UserRole;
  name?: string;
  agency?: string;
}

export interface AdminActionResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  code?: string;
}

export function validateProvisionInput(
  input: Partial<ProvisionUserInput>
): { ok: true; email: string; password: string; role: UserRole } | { ok: false; error: string } {
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (!email || !EMAIL_REGEX.test(email)) {
    return { ok: false, error: "Format email tidak valid." };
  }

  const password = typeof input.password === "string" ? input.password : "";
  if (password.length < 8) {
    return { ok: false, error: "Kata sandi minimal 8 karakter." };
  }

  const role = input.role as UserRole;
  if (!VALID_ROLES.has(role)) {
    return { ok: false, error: "Peran tidak valid. Pilih admin, operator, atau viewer." };
  }

  return { ok: true, email, password, role };
}

export async function provisionUserByAdmin(
  actor: UserProfile,
  input: Partial<ProvisionUserInput>,
  deps?: AdminUserDeps
): Promise<AdminActionResult<{ user_id: string; email: string; role: UserRole; is_active: boolean }>> {
  if (actor.role !== "admin") {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      error: "Akses ditolak: Hanya Administrator yang dapat membuat akun pengguna."
    };
  }

  const validated = validateProvisionInput(input);
  if (!validated.ok) {
    return {
      ok: false,
      status: 400,
      code: "VALIDATION_ERROR",
      error: validated.error
    };
  }

  if (actor.email && actor.email.trim().toLowerCase() === validated.email) {
    return {
      ok: false,
      status: 403,
      code: "SELF_ROLE_CHANGE_FORBIDDEN",
      error: "Administrator tidak diperbolehkan menetapkan atau mengubah perannya sendiri."
    };
  }

  // Safe Local Test Mode (isolated SQLite + optional auth mock)
  if (deps?.sqliteDb) {
    const created = deps.createAuthUser
      ? await deps.createAuthUser({
          email: validated.email,
          password: validated.password,
          name: input.name,
          agency: input.agency
        })
      : { id: crypto.randomUUID(), email: validated.email };

    if (created.id === actor.id) {
      return {
        ok: false,
        status: 403,
        code: "SELF_ROLE_CHANGE_FORBIDDEN",
        error: "Administrator tidak diperbolehkan menetapkan perannya sendiri."
      };
    }

    const existing = deps.sqliteDb
      .prepare(`SELECT user_id FROM user_roles WHERE user_id = ?`)
      .get(created.id);
    if (existing) {
      return {
        ok: false,
        status: 409,
        code: "USER_EXISTS",
        error: "Pengguna sudah memiliki peran terdaftar."
      };
    }

    deps.sqliteDb
      .prepare(`INSERT INTO user_roles (user_id, role, is_active) VALUES (?, ?, 1)`)
      .run(created.id, validated.role);

    return {
      ok: true,
      status: 201,
      data: {
        user_id: created.id,
        email: created.email,
        role: validated.role,
        is_active: true
      }
    };
  }

  const adminClient = getSupabaseAdminClient();
  if (!adminClient) {
    return {
      ok: false,
      status: 503,
      code: "SUPABASE_UNAVAILABLE",
      error: "Layanan Supabase Admin belum terkonfigurasi."
    };
  }

  const { data: createdData, error: createError } = await adminClient.auth.admin.createUser({
    email: validated.email,
    password: validated.password,
    email_confirm: true,
    user_metadata: {
      name: input.name?.trim() || validated.email,
      agency: input.agency?.trim() || "SCC Eagle Eyes"
    }
  });

  if (createError || !createdData?.user) {
    return {
      ok: false,
      status: 400,
      code: "AUTH_CREATE_FAILED",
      error: createError?.message || "Gagal membuat akun pengguna di Supabase Auth."
    };
  }

  const newUserId = createdData.user.id;
  if (newUserId === actor.id) {
    return {
      ok: false,
      status: 403,
      code: "SELF_ROLE_CHANGE_FORBIDDEN",
      error: "Administrator tidak diperbolehkan menetapkan perannya sendiri."
    };
  }

  const { error: roleError } = await adminClient.from("user_roles").insert({
    user_id: newUserId,
    role: validated.role,
    is_active: true
  });

  if (roleError) {
    // Roll back orphan auth user if role insertion fails
    await adminClient.auth.admin.deleteUser(newUserId).catch(() => {});
    return {
      ok: false,
      status: 500,
      code: "ROLE_INSERT_FAILED",
      error: `Gagal menyimpan peran pengguna: ${roleError.message}`
    };
  }

  return {
    ok: true,
    status: 201,
    data: {
      user_id: newUserId,
      email: validated.email,
      role: validated.role,
      is_active: true
    }
  };
}

export async function updateUserRoleByAdmin(
  actor: UserProfile,
  targetUserId: string,
  updates: { role?: UserRole; is_active?: boolean },
  deps?: AdminUserDeps
): Promise<AdminActionResult<{ user_id: string; role: UserRole; is_active: boolean }>> {
  if (actor.role !== "admin") {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      error: "Akses ditolak: Hanya Administrator yang dapat mengubah peran pengguna."
    };
  }

  const normalizedId = targetUserId.trim();
  if (!normalizedId || normalizedId === actor.id) {
    return {
      ok: false,
      status: 403,
      code: "SELF_ROLE_CHANGE_FORBIDDEN",
      error: "Administrator tidak diperbolehkan mengubah peran atau menonaktifkan akunnya sendiri."
    };
  }

  if (updates.role !== undefined && !VALID_ROLES.has(updates.role)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_ROLE",
      error: "Peran tidak valid. Pilih admin, operator, atau viewer."
    };
  }

  if (deps?.sqliteDb) {
    const current = deps.sqliteDb
      .prepare(`SELECT user_id, role, is_active FROM user_roles WHERE user_id = ?`)
      .get(normalizedId) as { user_id: string; role: UserRole; is_active: number } | undefined;

    if (!current) {
      return { ok: false, status: 404, code: "NOT_FOUND", error: "Pengguna tidak ditemukan." };
    }

    const nextRole = updates.role ?? current.role;
    const nextActive = updates.is_active ?? Boolean(current.is_active);
    deps.sqliteDb
      .prepare(`UPDATE user_roles SET role = ?, is_active = ?, updated_at = datetime('now') WHERE user_id = ?`)
      .run(nextRole, nextActive ? 1 : 0, normalizedId);

    return {
      ok: true,
      status: 200,
      data: { user_id: normalizedId, role: nextRole, is_active: nextActive }
    };
  }

  const adminClient = getSupabaseAdminClient();
  if (!adminClient) {
    return {
      ok: false,
      status: 503,
      code: "SUPABASE_UNAVAILABLE",
      error: "Layanan Supabase Admin belum terkonfigurasi."
    };
  }

  const patch: Record<string, unknown> = {};
  if (updates.role !== undefined) patch.role = updates.role;
  if (updates.is_active !== undefined) patch.is_active = Boolean(updates.is_active);

  if (Object.keys(patch).length === 0) {
    return {
      ok: false,
      status: 400,
      code: "EMPTY_UPDATE",
      error: "Tidak ada perubahan yang dikirimkan."
    };
  }

  const { data, error } = await adminClient
    .from("user_roles")
    .update(patch)
    .eq("user_id", normalizedId)
    .select("user_id, role, is_active")
    .maybeSingle();

  if (error) {
    return { ok: false, status: 500, code: "UPDATE_FAILED", error: error.message };
  }
  if (!data) {
    return { ok: false, status: 404, code: "NOT_FOUND", error: "Pengguna tidak ditemukan." };
  }

  return {
    ok: true,
    status: 200,
    data: {
      user_id: data.user_id,
      role: data.role as UserRole,
      is_active: Boolean(data.is_active)
    }
  };
}

export async function listUsersByAdmin(
  actor: UserProfile,
  deps?: AdminUserDeps
): Promise<AdminActionResult<Array<{ user_id: string; role: UserRole; is_active: boolean; email?: string }>>> {
  if (actor.role !== "admin") {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      error: "Akses ditolak: Hanya Administrator yang dapat melihat daftar pengguna."
    };
  }

  let roleRows: Array<{ user_id: string; role: UserRole; is_active: boolean }> = [];
  const emailMap = new Map<string, string>();

  if (deps?.sqliteDb) {
    const rows = deps.sqliteDb
      .prepare(`SELECT user_id, role, is_active FROM user_roles ORDER BY created_at DESC`)
      .all() as Array<{ user_id: string; role: UserRole; is_active: number }>;
    roleRows = rows.map((r) => ({
      user_id: r.user_id,
      role: r.role,
      is_active: Boolean(r.is_active)
    }));

    if (deps.listAuthUsersPage) {
      let page = 1;
      while (page <= MAX_ADMIN_USERS_PAGES) {
        const pageRes = await deps.listAuthUsersPage(page, ADMIN_USERS_PAGE_SIZE);
        if (pageRes.error) {
          return {
            ok: false,
            status: 500,
            code: "AUTH_LIST_FAILED",
            error: pageRes.error.message
          };
        }
        const users = pageRes.users ?? [];
        for (const u of users) {
          if (u.id && u.email && !emailMap.has(u.id)) {
            emailMap.set(u.id, u.email);
          }
        }
        if (users.length < ADMIN_USERS_PAGE_SIZE) break;
        page += 1;
      }
    }

    return {
      ok: true,
      status: 200,
      data: roleRows.map((r) => ({
        user_id: r.user_id,
        role: r.role,
        is_active: r.is_active,
        ...(emailMap.has(r.user_id) ? { email: emailMap.get(r.user_id) } : {})
      }))
    };
  }

  const adminClient = getSupabaseAdminClient();
  if (!adminClient) {
    return {
      ok: false,
      status: 503,
      code: "SUPABASE_UNAVAILABLE",
      error: "Layanan Supabase Admin belum terkonfigurasi."
    };
  }

  // Paginate user_roles table
  for (let page = 0; page < MAX_ADMIN_USERS_PAGES; page += 1) {
    const from = page * ADMIN_USERS_PAGE_SIZE;
    const to = from + ADMIN_USERS_PAGE_SIZE - 1;
    const { data, error } = await adminClient
      .from("user_roles")
      .select("user_id, role, is_active, created_at, updated_at")
      .order("created_at", { ascending: false })
      .range(from, to);

    if (error) {
      return { ok: false, status: 500, code: "QUERY_FAILED", error: error.message };
    }

    const batch = data ?? [];
    for (const r of batch as Array<{ user_id: string; role: string; is_active: boolean }>) {
      roleRows.push({
        user_id: r.user_id,
        role: r.role as UserRole,
        is_active: Boolean(r.is_active)
      });
    }

    if (batch.length < ADMIN_USERS_PAGE_SIZE) break;
  }

  // Paginate Supabase Auth admin.listUsers() until a page has fewer than 200 users
  const fetchAuthPage =
    deps?.listAuthUsersPage ??
    (async (page: number, perPage: number) => {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      return {
        users: (data?.users ?? []).map((u) => ({ id: u.id, email: u.email })),
        error: error ? { message: error.message } : null
      };
    });

  for (let page = 1; page <= MAX_ADMIN_USERS_PAGES; page += 1) {
    const pageRes = await fetchAuthPage(page, ADMIN_USERS_PAGE_SIZE);
    if (pageRes.error) {
      return {
        ok: false,
        status: 500,
        code: "AUTH_LIST_FAILED",
        error: pageRes.error.message
      };
    }

    const users = pageRes.users ?? [];
    for (const u of users) {
      if (u.id && u.email && !emailMap.has(u.id)) {
        emailMap.set(u.id, u.email);
      }
    }

    if (users.length < ADMIN_USERS_PAGE_SIZE) break;
  }

  return {
    ok: true,
    status: 200,
    data: roleRows.map((r) => ({
      user_id: r.user_id,
      role: r.role,
      is_active: r.is_active,
      email: emailMap.get(r.user_id)
    }))
  };
}

