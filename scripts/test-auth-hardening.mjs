import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { NextRequest, NextResponse } from "next/server";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";
import { handleAuthMiddleware, isPublicMiddlewarePath } from "../src/lib/auth-middleware.ts";
import {
  ADMIN_USERS_PAGE_SIZE,
  listUsersByAdmin,
  provisionUserByAdmin
} from "../src/lib/admin-users.ts";

enableSafeLocalTestMode("auth-hardening");

const ADMIN_ID = "4ed20017-5def-47af-a524-73be2cf85ca5";

function openIsolatedDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scc-auth-hardening-"));
  const dbPath = path.join(tmpDir, "auth-hardening.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  const schemaSql = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/db/schema.sql"),
    "utf8"
  );
  db.exec(schemaSql);
  return {
    db,
    cleanup() {
      try {
        db.close();
      } catch {}
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  };
}

function makeFakeUser(id, email) {
  return {
    id,
    email,
    app_metadata: {},
    user_metadata: {},
    aud: "authenticated",
    created_at: new Date().toISOString()
  };
}

test("Middleware: unauthenticated user redirects to /login?next=... for pages and returns 401 for /api/*", async () => {
  const pageReq = new NextRequest("http://localhost/unras?tab=protests");
  const pageRes = await handleAuthMiddleware(pageReq, {
    resolveSession: async () => ({
      response: NextResponse.next(),
      user: null,
      roleStatus: { authorized: false, role: null },
      configured: true
    })
  });
  assert.equal(pageRes.status, 307);
  const location = pageRes.headers.get("location") || "";
  assert.match(location, /\/login\?next=%2Funras%3Ftab%3Dprotests$/);

  const apiReq = new NextRequest("http://localhost/api/protests");
  const apiRes = await handleAuthMiddleware(apiReq, {
    resolveSession: async () => ({
      response: NextResponse.next(),
      user: null,
      roleStatus: { authorized: false, role: null },
      configured: true
    })
  });
  assert.equal(apiRes.status, 401);
  const apiJson = await apiRes.json();
  assert.equal(apiJson.code, "UNAUTHENTICATED");
});

test("Middleware: active admin, operator, and viewer can access protected pages", async () => {
  for (const [role, route] of [
    ["admin", "/"],
    ["operator", "/unras"],
    ["viewer", "/kamera"]
  ]) {
    const res = await handleAuthMiddleware(new NextRequest(`http://localhost${route}`), {
      resolveSession: async (_req, opts) => {
        assert.equal(opts.validateRole, true);
        return {
          response: NextResponse.next(),
          user: makeFakeUser(`${role}-1`, `${role}@scc.go.id`),
          roleStatus: { authorized: true, role },
          configured: true
        };
      }
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("location"), null);
  }
});

test("Middleware: authenticated user without role, inactive, invalid role, or DB error is denied", async () => {
  for (const scenario of ["missing-role", "inactive", "invalid-role", "db-error"]) {
    const pageRes = await handleAuthMiddleware(new NextRequest("http://localhost/unras"), {
      resolveSession: async () => ({
        response: NextResponse.next(),
        user: makeFakeUser(`user-${scenario}`, `${scenario}@scc.go.id`),
        roleStatus: { authorized: false, role: null },
        configured: true
      })
    });
    assert.equal(pageRes.status, 307);
    assert.match(pageRes.headers.get("location") || "", /\/access-denied$/);

    const apiRes = await handleAuthMiddleware(new NextRequest("http://localhost/api/protests"), {
      resolveSession: async () => ({
        response: NextResponse.next(),
        user: makeFakeUser(`user-${scenario}`, `${scenario}@scc.go.id`),
        roleStatus: { authorized: false, role: null },
        configured: true
      })
    });
    assert.equal(apiRes.status, 403);
    const apiJson = await apiRes.json();
    assert.equal(apiJson.code, "FORBIDDEN");
    assert.equal("role" in apiJson, false);
  }
});

test("Middleware: public routes (/login, /auth/callback, /access-denied) and M2M/health routes skip role check and avoid loops", async () => {
  const publicRoutes = [
    "/login",
    "/auth/callback",
    "/access-denied",
    "/api/health",
    "/api/auth/logout",
    "/api/integrations/unras/sync",
    "/api/integrations/unras/outbound-worker",
    "/api/integrations/unras/outbound-callback"
  ];

  for (const route of publicRoutes) {
    assert.equal(isPublicMiddlewarePath(route), true);
    let sawValidateRole = null;
    const res = await handleAuthMiddleware(new NextRequest(`http://localhost${route}`), {
      resolveSession: async (_req, opts) => {
        sawValidateRole = opts.validateRole;
        return {
          response: NextResponse.next(),
          user: route === "/access-denied" ? makeFakeUser("u-1", "u@scc.go.id") : null,
          roleStatus: { authorized: false, role: null },
          configured: true
        };
      }
    });
    assert.equal(sawValidateRole, false);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("location"), null);
  }
});

test("Admin pagination: handles <200, exactly 200, >200 across multiple pages, deduplicates, and preserves roles", async () => {
  const adminActor = {
    id: ADMIN_ID,
    email: "sccdlafbi@gmail.com",
    name: "Admin",
    role: "admin",
    agency: "SCC"
  };

  // Case 1: 1 page (<200 users)
  {
    const { db, cleanup } = openIsolatedDb();
    try {
      const insert = db.prepare(`INSERT INTO user_roles (user_id, role, is_active) VALUES (?, ?, ?)`);
      for (let i = 1; i <= 5; i += 1) {
        insert.run(`u-${i}`, i === 1 ? "admin" : i % 2 === 0 ? "operator" : "viewer", 1);
      }
      const pagesSeen = [];
      const res = await listUsersByAdmin(adminActor, {
        sqliteDb: db,
        listAuthUsersPage: async (page, perPage) => {
          pagesSeen.push({ page, perPage });
          return {
            users: Array.from({ length: 5 }, (_, idx) => ({
              id: `u-${idx + 1}`,
              email: `user${idx + 1}@scc.go.id`
            })),
            error: null
          };
        }
      });
      assert.equal(res.ok, true);
      assert.deepEqual(pagesSeen, [{ page: 1, perPage: ADMIN_USERS_PAGE_SIZE }]);
      assert.equal(res.data.length, 5);
      assert.equal(res.data.find((u) => u.user_id === "u-1")?.role, "admin");
      assert.equal(res.data.find((u) => u.user_id === "u-2")?.email, "user2@scc.go.id");
    } finally {
      cleanup();
    }
  }

  // Case 2: Exactly 200 users (fetches page 1 of 200, then page 2 of 0 and stops)
  {
    const { db, cleanup } = openIsolatedDb();
    try {
      const insert = db.prepare(`INSERT INTO user_roles (user_id, role, is_active) VALUES (?, ?, 1)`);
      for (let i = 1; i <= 200; i += 1) {
        insert.run(`u200-${i}`, "operator");
      }
      const pagesSeen = [];
      const res = await listUsersByAdmin(adminActor, {
        sqliteDb: db,
        listAuthUsersPage: async (page, perPage) => {
          pagesSeen.push({ page, perPage });
          if (page === 1) {
            return {
              users: Array.from({ length: 200 }, (_, idx) => ({
                id: `u200-${idx + 1}`,
                email: `u200-${idx + 1}@scc.go.id`
              })),
              error: null
            };
          }
          return { users: [], error: null };
        }
      });
      assert.equal(res.ok, true);
      assert.equal(pagesSeen.length, 2);
      assert.equal(res.data.length, 200);
    } finally {
      cleanup();
    }
  }

  // Case 3: More than 200 users (450 users across 3 pages: 200 + 200 + 50, with duplicate id across pages)
  {
    const { db, cleanup } = openIsolatedDb();
    try {
      const insert = db.prepare(`INSERT INTO user_roles (user_id, role, is_active) VALUES (?, ?, ?)`);
      for (let i = 1; i <= 450; i += 1) {
        const role = i === 1 ? "admin" : i % 3 === 0 ? "viewer" : "operator";
        insert.run(`u450-${i}`, role, i === 450 ? 0 : 1);
      }
      const pagesSeen = [];
      const res = await listUsersByAdmin(adminActor, {
        sqliteDb: db,
        listAuthUsersPage: async (page) => {
          pagesSeen.push(page);
          if (page === 1) {
            return {
              users: Array.from({ length: 200 }, (_, idx) => ({
                id: `u450-${idx + 1}`,
                email: `u450-${idx + 1}@scc.go.id`
              })),
              error: null
            };
          }
          if (page === 2) {
            const batch = Array.from({ length: 200 }, (_, idx) => ({
              id: `u450-${201 + idx}`,
              email: `u450-${201 + idx}@scc.go.id`
            }));
            // Inject duplicate of u450-1 at index 0 of page 2 with different email to ensure first-seen/no-dup
            batch[0] = { id: "u450-1", email: "duplicate-ignored@scc.go.id" };
            return { users: batch, error: null };
          }
          return {
            users: Array.from({ length: 50 }, (_, idx) => ({
              id: `u450-${401 + idx}`,
              email: `u450-${401 + idx}@scc.go.id`
            })),
            error: null
          };
        }
      });
      assert.equal(res.ok, true);
      assert.deepEqual(pagesSeen, [1, 2, 3]);
      assert.equal(res.data.length, 450);
      assert.equal(res.data.find((u) => u.user_id === "u450-1")?.email, "u450-1@scc.go.id");
      assert.equal(res.data.find((u) => u.user_id === "u450-450")?.is_active, false);
      assert.equal(res.data.find((u) => u.user_id === "u450-450")?.email, "u450-450@scc.go.id");
      // Ensure no secrets leaked in response objects
      for (const row of res.data) {
        assert.equal("password" in row, false);
        assert.equal("encrypted_password" in row, false);
      }
    } finally {
      cleanup();
    }
  }
});

test("Admin pagination: surfaces Supabase error explicitly and SQLite provisionUserByAdmin detects duplicate user_id", async () => {
  const adminActor = {
    id: ADMIN_ID,
    email: "sccdlafbi@gmail.com",
    name: "Admin",
    role: "admin",
    agency: "SCC"
  };

  const { db, cleanup } = openIsolatedDb();
  try {
    db.prepare(`INSERT INTO user_roles (user_id, role, is_active) VALUES (?, 'operator', 1)`).run("dup-user-1");

    // Duplicate user_id check in SQLite branch
    const dupRes = await provisionUserByAdmin(
      adminActor,
      { email: "dup@scc.go.id", password: "StrongPassword123!", role: "operator" },
      {
        sqliteDb: db,
        createAuthUser: async ({ email }) => ({ id: "dup-user-1", email })
      }
    );
    assert.equal(dupRes.ok, false);
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.code, "USER_EXISTS");

    // Pagination error on page 2
    const errRes = await listUsersByAdmin(adminActor, {
      sqliteDb: db,
      listAuthUsersPage: async (page) => {
        if (page === 1) {
          return {
            users: Array.from({ length: 200 }, (_, idx) => ({
              id: `e-${idx}`,
              email: `e-${idx}@scc.go.id`
            })),
            error: null
          };
        }
        return { users: [], error: { message: "Simulated Supabase Auth pagination error" } };
      }
    });
    assert.equal(errRes.ok, false);
    assert.equal(errRes.status, 500);
    assert.equal(errRes.code, "AUTH_LIST_FAILED");
  } finally {
    cleanup();
  }
});

