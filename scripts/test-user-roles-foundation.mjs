import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";

enableSafeLocalTestMode("user-roles-foundation");

function openIsolatedDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scc-user-roles-"));
  const dbPath = path.join(tmpDir, "user-roles.sqlite");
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

function provisionAdminInSqlite(db, userId) {
  const existing = db
    .prepare(`SELECT role FROM user_roles WHERE user_id = ?`)
    .get(userId);
  if (!existing) {
    db.prepare(
      `INSERT INTO user_roles (user_id, role, is_active) VALUES (?, 'admin', 1)`
    ).run(userId);
    return { action: "inserted" };
  }
  if (existing.role === "admin") {
    return { action: "noop" };
  }
  throw new Error(
    `Role conflict for user ${userId}: existing role is '${existing.role}', expected 'admin'.`
  );
}

test("1. SQLite user_roles accepts valid roles: admin, operator, viewer", () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    const insert = db.prepare(
      `INSERT INTO user_roles (user_id, role, is_active) VALUES (?, ?, ?)`
    );
    insert.run("4ed20017-5def-47af-a524-73be2cf85ca5", "admin", 1);
    insert.run("b0000000-0000-0000-0000-000000000002", "operator", 1);
    insert.run("b0000000-0000-0000-0000-000000000003", "viewer", 1);

    const rows = db
      .prepare(`SELECT user_id, role, is_active FROM user_roles ORDER BY role`)
      .all();
    assert.equal(rows.length, 3);
    assert.deepEqual(
      rows.map((r) => r.role),
      ["admin", "operator", "viewer"]
    );
  } finally {
    cleanup();
  }
});

test("2. Invalid roles are rejected by CHECK constraint", () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    const insert = db.prepare(
      `INSERT INTO user_roles (user_id, role, is_active) VALUES (?, ?, 1)`
    );
    assert.throws(() => insert.run("user-1", "superadmin"), /CHECK constraint failed/i);
    assert.throws(() => insert.run("user-2", ""), /CHECK constraint failed/i);
    assert.throws(() => insert.run("user-3", "ADMIN"), /CHECK constraint failed/i);
  } finally {
    cleanup();
  }
});

test("3. Duplicate user_id is rejected by PRIMARY KEY constraint", () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    const insert = db.prepare(
      `INSERT INTO user_roles (user_id, role, is_active) VALUES (?, ?, 1)`
    );
    insert.run("4ed20017-5def-47af-a524-73be2cf85ca5", "admin");
    assert.throws(
      () => insert.run("4ed20017-5def-47af-a524-73be2cf85ca5", "operator"),
      /UNIQUE constraint failed|PRIMARY KEY/i
    );
  } finally {
    cleanup();
  }
});

test("4. Inactive user state is persisted and distinguishable from active users", () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    db.prepare(
      `INSERT INTO user_roles (user_id, role, is_active) VALUES (?, 'operator', 0)`
    ).run("inactive-user-1");

    const row = db
      .prepare(`SELECT user_id, role, is_active FROM user_roles WHERE user_id = ?`)
      .get("inactive-user-1");
    assert.equal(row.role, "operator");
    assert.equal(row.is_active, 0);

    const activeOnly = db
      .prepare(`SELECT * FROM user_roles WHERE user_id = ? AND is_active = 1`)
      .get("inactive-user-1");
    assert.equal(activeOnly, undefined);
  } finally {
    cleanup();
  }
});

test("5. Migration 018 enforces RLS, own-row SELECT only, and denies client writes", () => {
  const migrationPath = path.resolve(
    process.cwd(),
    "src/lib/db/migrations/018_create_user_roles.sql"
  );
  const sql = fs.readFileSync(migrationPath, "utf8");

  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.user_roles/i);
  assert.match(sql, /user_id UUID PRIMARY KEY REFERENCES auth\.users\(id\) ON DELETE CASCADE/i);
  assert.match(sql, /role TEXT NOT NULL CHECK \(role IN \('admin', 'operator', 'viewer'\)\)/i);
  assert.match(sql, /is_active BOOLEAN NOT NULL DEFAULT TRUE/i);
  assert.match(sql, /ALTER TABLE public\.user_roles ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /REVOKE ALL ON public\.user_roles FROM anon/i);
  assert.match(sql, /REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public\.user_roles FROM authenticated/i);
  assert.match(sql, /FOR SELECT TO authenticated\s+USING \(auth\.uid\(\) = user_id\)/i);
  assert.match(sql, /FOR ALL TO service_role/i);
  assert.match(sql, /CREATE TRIGGER trg_user_roles_updated_at/i);
  assert.doesNotMatch(sql, /FOR INSERT TO authenticated/i);
  assert.doesNotMatch(sql, /FOR UPDATE TO authenticated/i);
  assert.doesNotMatch(sql, /FOR DELETE TO authenticated/i);
});

test("6. Initial admin provisioning script is idempotent and detects role conflicts without overwriting", () => {
  const seedPath = path.resolve(
    process.cwd(),
    "src/lib/db/seeds/provision_initial_admin.sql"
  );
  const seedSql = fs.readFileSync(seedPath, "utf8");
  assert.match(seedSql, /4ed20017-5def-47af-a524-73be2cf85ca5/);
  assert.match(seedSql, /RAISE EXCEPTION 'Role conflict/i);
  assert.doesNotMatch(seedSql, /ON CONFLICT\s*\([^)]+\)\s*DO UPDATE/i);

  const { db, cleanup } = openIsolatedDb();
  try {
    const adminId = "4ed20017-5def-47af-a524-73be2cf85ca5";
    assert.deepEqual(provisionAdminInSqlite(db, adminId), { action: "inserted" });
    assert.deepEqual(provisionAdminInSqlite(db, adminId), { action: "noop" });

    // Conflict scenario: user already has 'viewer' role -> must throw & keep 'viewer'
    const conflictUser = "c0000000-0000-0000-0000-000000000009";
    db.prepare(
      `INSERT INTO user_roles (user_id, role, is_active) VALUES (?, 'viewer', 1)`
    ).run(conflictUser);
    assert.throws(() => provisionAdminInSqlite(db, conflictUser), /Role conflict/i);
    const unchanged = db
      .prepare(`SELECT role FROM user_roles WHERE user_id = ?`)
      .get(conflictUser);
    assert.equal(unchanged.role, "viewer");
  } finally {
    cleanup();
  }
});

