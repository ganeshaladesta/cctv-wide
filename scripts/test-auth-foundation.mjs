import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { NextRequest } from "next/server";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";
import {
  canCreateProtest,
  canDeleteProtest,
  canManageUsers,
  canPublishAnalytics,
  canStageAnalytics,
  canTriggerManualSync,
  getCurrentUser,
  requireAuthenticatedUser,
  requireRole
} from "../src/lib/auth-roles.ts";
import { sanitizeRedirectPath } from "../src/lib/auth-redirect.ts";
import {
  provisionUserByAdmin,
  updateUserRoleByAdmin
} from "../src/lib/admin-users.ts";
import { executeManualSyncTrigger } from "../src/lib/unras-manual-trigger.ts";
import { POST as logoutPost } from "../src/app/api/auth/logout/route.ts";
import * as logoutModule from "../src/app/api/auth/logout/route.ts";
import { handleHealthGet } from "../src/lib/health-handler.ts";
import { GET as healthGet } from "../src/app/api/health/route.ts";
import { POST as workerPost } from "../src/app/api/integrations/unras/outbound-worker/route.ts";
import { POST as callbackPost } from "../src/app/api/integrations/unras/outbound-callback/route.ts";
import { POST as inboundSyncPost } from "../src/app/api/integrations/unras/sync/route.ts";

enableSafeLocalTestMode("auth-foundation");

const ADMIN_ID = "4ed20017-5def-47af-a524-73be2cf85ca5";
const OPERATOR_ID = "b0000000-0000-0000-0000-000000000002";
const VIEWER_ID = "b0000000-0000-0000-0000-000000000003";
const INACTIVE_ID = "b0000000-0000-0000-0000-000000000004";
const NOROLE_ID = "b0000000-0000-0000-0000-000000000005";

function openIsolatedDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scc-auth-test-"));
  const dbPath = path.join(tmpDir, "auth.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  const schemaSql = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/db/schema.sql"),
    "utf8"
  );
  db.exec(schemaSql);

  const insertRole = db.prepare(
    `INSERT INTO user_roles (user_id, role, is_active) VALUES (?, ?, ?)`
  );
  insertRole.run(ADMIN_ID, "admin", 1);
  insertRole.run(OPERATOR_ID, "operator", 1);
  insertRole.run(VIEWER_ID, "viewer", 1);
  insertRole.run(INACTIVE_ID, "operator", 0);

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

function makeFakeSupabaseUser(id, email, userMetadata = {}) {
  return {
    id,
    email,
    app_metadata: {},
    user_metadata: userMetadata,
    aud: "authenticated",
    created_at: new Date().toISOString()
  };
}

function makeUnsignedJwt(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  return `${header}.${payload}.forged-signature`;
}

test("1. Resolves admin, operator, and viewer from authoritative user_roles and persists across requests", async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    const adminUser = makeFakeSupabaseUser(ADMIN_ID, "sccdlafbi@gmail.com", { name: "Admin SCC" });
    const opUser = makeFakeSupabaseUser(OPERATOR_ID, "op@scc.go.id");
    const viewerUser = makeFakeSupabaseUser(VIEWER_ID, "viewer@scc.go.id");

    // Repeated calls simulate session persistence across page/API refreshes
    for (let i = 0; i < 2; i += 1) {
      const adminAuth = await requireAuthenticatedUser(new Request("http://localhost/api/protests"), {
        sqliteDb: db,
        verifyUser: async () => adminUser
      });
      assert.equal(adminAuth.ok, true);
      assert.equal(adminAuth.user.role, "admin");
      assert.equal(adminAuth.user.id, ADMIN_ID);
    }

    const opAuth = await requireAuthenticatedUser(new Request("http://localhost/api/protests"), {
      sqliteDb: db,
      verifyUser: async () => opUser
    });
    assert.equal(opAuth.ok, true);
    assert.equal(opAuth.user.role, "operator");

    const viewerAuth = await requireAuthenticatedUser(new Request("http://localhost/api/protests"), {
      sqliteDb: db,
      verifyUser: async () => viewerUser
    });
    assert.equal(viewerAuth.ok, true);
    assert.equal(viewerAuth.user.role, "viewer");
  } finally {
    cleanup();
  }
});

test("2. Rejects invalid credentials, expired sessions, invalid/tampered JWTs, and missing sessions with 401", async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    // Missing session / expired session
    const expired = await getCurrentUser(new Request("http://localhost/api/protests"), {
      sqliteDb: db,
      verifyUser: async () => null
    });
    assert.equal(expired.ok, false);
    assert.equal(expired.status, 401);

    // Forged/unverified Bearer JWT without Supabase verification (Supabase disabled in Safe Local Test Mode)
    const forgedJwt = makeUnsignedJwt({
      sub: ADMIN_ID,
      email: "sccdlafbi@gmail.com",
      app_metadata: { role: "admin" }
    });
    const noVerify = await getCurrentUser(
      new Request("http://localhost/api/protests", {
        headers: { authorization: `Bearer ${forgedJwt}` }
      })
    );
    assert.equal(noVerify.ok, false);
    assert.equal(noVerify.status, 401);

    // Production behavior without session: never falls back to DEFAULT_OPERATOR
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const prodNoSession = await getCurrentUser(new Request("http://localhost/api/protests"));
      assert.equal(prodNoSession.ok, false);
      assert.equal(prodNoSession.status, 401);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  } finally {
    cleanup();
  }
});

test("3. Rejects missing role record and inactive accounts with 403", async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    const noRoleRes = await requireAuthenticatedUser(new Request("http://localhost/api/protests"), {
      sqliteDb: db,
      verifyUser: async () => makeFakeSupabaseUser(NOROLE_ID, "norole@scc.go.id")
    });
    assert.equal(noRoleRes.ok, false);
    assert.equal(noRoleRes.status, 403);
    assert.equal(noRoleRes.reason, "missing_role");

    const inactiveRes = await requireAuthenticatedUser(new Request("http://localhost/api/protests"), {
      sqliteDb: db,
      verifyUser: async () => makeFakeSupabaseUser(INACTIVE_ID, "inactive@scc.go.id")
    });
    assert.equal(inactiveRes.ok, false);
    assert.equal(inactiveRes.status, 403);
    assert.equal(inactiveRes.reason, "inactive_account");
  } finally {
    cleanup();
  }
});

test("4. Ignores forged x-scc-user-role, x-scc-user-id, and user_metadata.role", async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    // Unauthenticated request with forged x-scc-user-role: admin
    const unauthForged = await requireAuthenticatedUser(
      new Request("http://localhost/api/protests", {
        headers: {
          "x-scc-user-role": "admin",
          "x-scc-user-id": ADMIN_ID,
          "x-scc-user-name": "Spoofed Admin"
        }
      })
    );
    assert.equal(unauthForged.ok, false);
    assert.equal(unauthForged.status, 401);

    // Authenticated viewer attempting to escalate via headers & user_metadata.role
    const viewerEscalation = await requireRole(
      ["admin"],
      new Request("http://localhost/api/protests", {
        headers: {
          "x-scc-user-role": "admin",
          "x-scc-user-id": ADMIN_ID
        }
      }),
      {
        sqliteDb: db,
        verifyUser: async () =>
          makeFakeSupabaseUser(VIEWER_ID, "viewer@scc.go.id", { role: "admin" })
      }
    );
    assert.equal(viewerEscalation.ok, false);
    assert.equal(viewerEscalation.status, 403);
    assert.equal(viewerEscalation.reason, "forbidden");
  } finally {
    cleanup();
  }
});

test("5. Enforces Admin, Operator, and Viewer permission matrix including manual-trigger", async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    assert.equal(canDeleteProtest("admin"), true);
    assert.equal(canDeleteProtest("operator"), false);
    assert.equal(canDeleteProtest("viewer"), false);

    assert.equal(canManageUsers("admin"), true);
    assert.equal(canManageUsers("operator"), false);
    assert.equal(canPublishAnalytics("admin"), true);
    assert.equal(canPublishAnalytics("operator"), false);

    assert.equal(canStageAnalytics("admin"), true);
    assert.equal(canStageAnalytics("operator"), true);
    assert.equal(canStageAnalytics("viewer"), false);

    assert.equal(canCreateProtest("operator"), true);
    assert.equal(canCreateProtest("viewer"), false);
    assert.equal(canTriggerManualSync("operator"), true);
    assert.equal(canTriggerManualSync("viewer"), false);

    // Viewer attempting manual trigger -> 403
    const viewerTriggerRes = await executeManualSyncTrigger(
      new Request("http://localhost/api/integrations/unras/manual-trigger", { method: "POST" }),
      {
        authDeps: {
          sqliteDb: db,
          verifyUser: async () => makeFakeSupabaseUser(VIEWER_ID, "viewer@scc.go.id")
        }
      }
    );
    assert.equal(viewerTriggerRes.status, 403);

    // Unauthenticated manual trigger with forged header -> 401
    const unauthTriggerRes = await executeManualSyncTrigger(
      new Request("http://localhost/api/integrations/unras/manual-trigger", {
        method: "POST",
        headers: { "x-scc-user-role": "admin" }
      })
    );
    assert.equal(unauthTriggerRes.status, 401);
  } finally {
    cleanup();
  }
});

test("6. Logout clears Supabase session cookies and prevents open redirects", async () => {
  const req = new NextRequest("http://localhost/api/auth/logout", {
    method: "POST",
    headers: {
      cookie: "sb-test-auth-token=secret-session; other=keep"
    }
  });
  const res = await logoutPost(req);
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.redirectTo, "/login");
  const setCookie = res.headers.get("set-cookie") || "";
  assert.match(setCookie, /sb-test-auth-token=;/);

  // Safe relative redirect & open redirect prevention
  assert.equal(sanitizeRedirectPath("/unras?tab=protests"), "/unras?tab=protests");
  assert.equal(sanitizeRedirectPath("/kamera/dki-jakarta"), "/kamera/dki-jakarta");
  assert.equal(sanitizeRedirectPath("https://evil.example.com"), "/");
  assert.equal(sanitizeRedirectPath("//evil.example.com"), "/");
  assert.equal(sanitizeRedirectPath("/\\evil.example.com"), "/");
  assert.equal(sanitizeRedirectPath("/login?next=/"), "/");
});

test("7. Preserves M2M worker, callback, and inbound sync secret authentication without user session", async () => {
  const prevCron = process.env.CRON_SECRET;
  const prevSync = process.env.UNRAS_SYNC_SECRET;
  const prevCb = process.env.UNRAS_OUTBOUND_CALLBACK_SECRET;
  const prevEnv = process.env.NODE_ENV;

  process.env.NODE_ENV = "production";
  process.env.CRON_SECRET = "test-cron-secret-123";
  process.env.UNRAS_SYNC_SECRET = "test-sync-secret-456";
  process.env.UNRAS_OUTBOUND_CALLBACK_SECRET = "test-cb-secret-789";

  try {
    // Missing secret -> 401
    const workerUnauth = await workerPost(
      new NextRequest("http://localhost/api/integrations/unras/outbound-worker", { method: "POST" })
    );
    assert.equal(workerUnauth.status, 401);

    // Valid secret on callback with missing job_id -> passes auth (returns 400 validation, not 401)
    const cbAuth = await callbackPost(
      new NextRequest("http://localhost/api/integrations/unras/outbound-callback", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-callback-secret": "test-cb-secret-789"
        },
        body: JSON.stringify({})
      })
    );
    assert.equal(cbAuth.status, 400);

    // Invalid inbound sync secret -> 401
    const syncUnauth = await inboundSyncPost(
      new NextRequest("http://localhost/api/integrations/unras/sync", {
        method: "POST",
        headers: { authorization: "Bearer wrong-secret" }
      })
    );
    assert.equal(syncUnauth.status, 401);

    // Valid inbound sync secret with invalid payload -> passes auth (returns 400, not 401)
    const syncAuth = await inboundSyncPost(
      new NextRequest("http://localhost/api/integrations/unras/sync", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer test-sync-secret-456"
        },
        body: JSON.stringify({})
      })
    );
    assert.equal(syncAuth.status, 400);
  } finally {
    process.env.CRON_SECRET = prevCron;
    process.env.UNRAS_SYNC_SECRET = prevSync;
    process.env.UNRAS_OUTBOUND_CALLBACK_SECRET = prevCb;
    process.env.NODE_ENV = prevEnv;
  }
});

test("8. Admin user provisioning enforces admin-only access, input validation, and self-role-change prevention", async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    const adminActor = {
      id: ADMIN_ID,
      email: "sccdlafbi@gmail.com",
      name: "Admin",
      role: "admin",
      agency: "SCC"
    };
    const operatorActor = {
      id: OPERATOR_ID,
      email: "op@scc.go.id",
      name: "Operator",
      role: "operator",
      agency: "SCC"
    };

    // Non-admin blocked
    const nonAdmin = await provisionUserByAdmin(
      operatorActor,
      { email: "new@scc.go.id", password: "StrongPassword123!", role: "viewer" },
      { sqliteDb: db }
    );
    assert.equal(nonAdmin.ok, false);
    assert.equal(nonAdmin.status, 403);

    // Self-role modification blocked
    const selfAssign = await provisionUserByAdmin(
      adminActor,
      { email: "sccdlafbi@gmail.com", password: "StrongPassword123!", role: "operator" },
      { sqliteDb: db }
    );
    assert.equal(selfAssign.ok, false);
    assert.equal(selfAssign.status, 403);

    const selfUpdate = await updateUserRoleByAdmin(
      adminActor,
      ADMIN_ID,
      { role: "viewer" },
      { sqliteDb: db }
    );
    assert.equal(selfUpdate.ok, false);
    assert.equal(selfUpdate.status, 403);

    // Valid admin provisioning succeeds
    const createdId = crypto.randomUUID();
    const created = await provisionUserByAdmin(
      adminActor,
      { email: "new.operator@scc.go.id", password: "StrongPassword123!", role: "operator" },
      {
        sqliteDb: db,
        createAuthUser: async ({ email }) => ({ id: createdId, email })
      }
    );
    assert.equal(created.ok, true);
    assert.equal(created.status, 201);
    assert.equal(created.data.role, "operator");
  } finally {
    cleanup();
  }
});

test("9. /api/health returns minimal public payload, blocks unauthenticated probing/mutation, and removes GET /api/auth/logout", async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    // 1. Public GET /api/health returns minimal response without stats
    const plainRes = await healthGet(new NextRequest("http://localhost/api/health"));
    assert.equal(plainRes.status, 200);
    const plainJson = await plainRes.json();
    assert.deepEqual(plainJson, { status: "ok", service: "SCC - EAGLE EYES" });
    assert.equal("stats" in plainJson, false);

    // 2 & 3. /api/health?url= and ?id= do NOT invoke probeFn when unauthenticated
    let probeCalled = false;
    const probeSpy = async () => {
      probeCalled = true;
      return { status: "online", latency_ms: 10, http_status: 200 };
    };

    const urlProbeRes = await handleHealthGet(
      new NextRequest("http://localhost/api/health?url=http://169.254.169.254/latest"),
      { probeFn: probeSpy }
    );
    assert.equal(urlProbeRes.status, 200);
    assert.deepEqual(await urlProbeRes.json(), { status: "ok", service: "SCC - EAGLE EYES" });
    assert.equal(probeCalled, false);

    const idProbeRes = await handleHealthGet(
      new NextRequest("http://localhost/api/health?id=any-cam-id"),
      { probeFn: probeSpy }
    );
    assert.equal(idProbeRes.status, 200);
    assert.deepEqual(await idProbeRes.json(), { status: "ok", service: "SCC - EAGLE EYES" });
    assert.equal(probeCalled, false);

    // 4. Viewer cannot run diagnostic probe
    const viewerProbeRes = await handleHealthGet(
      new NextRequest("http://localhost/api/health?url=https://example.com/stream.m3u8"),
      {
        authDeps: {
          sqliteDb: db,
          verifyUser: async () => makeFakeSupabaseUser(VIEWER_ID, "viewer@scc.go.id")
        },
        probeFn: probeSpy
      }
    );
    assert.equal(viewerProbeRes.status, 200);
    assert.deepEqual(await viewerProbeRes.json(), { status: "ok", service: "SCC - EAGLE EYES" });
    assert.equal(probeCalled, false);

    // 5. Authenticated operator CAN run diagnostic probe
    const opProbeRes = await handleHealthGet(
      new NextRequest("http://localhost/api/health?url=https://example.com/stream.m3u8"),
      {
        authDeps: {
          sqliteDb: db,
          verifyUser: async () => makeFakeSupabaseUser(OPERATOR_ID, "op@scc.go.id")
        },
        probeFn: probeSpy
      }
    );
    assert.equal(opProbeRes.status, 200);
    const opProbeJson = await opProbeRes.json();
    assert.equal(probeCalled, true);
    assert.equal(opProbeJson.stream_url, "https://example.com/stream.m3u8");

    // 6. GET /api/auth/logout is removed (Next.js returns 405 when GET is not exported)
    assert.equal("GET" in logoutModule, false);
  } finally {
    cleanup();
  }
});

