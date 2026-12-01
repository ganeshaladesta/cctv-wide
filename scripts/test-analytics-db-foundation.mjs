import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";

const safeTestEnv = enableSafeLocalTestMode("analytics-db-foundation");

function openIsolatedAnalyticsDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scc-analytics-db-"));
  const dbPath = path.join(tmpDir, "analytics.sqlite");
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

function seedImport(db, overrides = {}) {
  const id = overrides.id || crypto.randomUUID();
  const datasetType = overrides.dataset_type || "alliance";
  const status = overrides.status || "staged";
  const expiresAt = overrides.expires_at || new Date(Date.now() + 3600_000).toISOString();
  const rowCount = overrides.row_count ?? 1;

  db.prepare(
    `INSERT INTO analytics_imports (
      id, dataset_type, file_name, file_size_bytes, encoding_detected, file_sha256,
      row_count, unique_id_unras_count, validation_summary, status, expires_at,
      uploaded_by_id, uploaded_by_name, uploaded_by_role
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    datasetType,
    `${datasetType}.csv`,
    256,
    "utf-8",
    crypto.randomBytes(16).toString("hex"),
    rowCount,
    rowCount,
    "{}",
    status,
    expiresAt,
    "a0000000-0000-0000-0000-000000000002",
    "Operator Lapangan SCC",
    "operator"
  );
  return id;
}

test.after(() => {
  safeTestEnv.cleanup();
});

test("1 & 6 & 8. Migration 017 defines 4 tables, RLS, shared advisory lock RPCs, and does not touch operational tables", () => {
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/db/migrations/017_create_analytics_infographics_schema.sql"),
    "utf8"
  );

  for (const tbl of [
    "public.analytics_imports",
    "public.analytics_alliance_records",
    "public.analytics_issue_records",
    "public.analytics_publications"
  ]) {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`), `Missing ${tbl}`);
    assert.ok(sql.includes(`ALTER TABLE ${tbl} ENABLE ROW LEVEL SECURITY`), `Missing RLS on ${tbl}`);
  }

  assert.ok(sql.includes("idx_analytics_publications_single_active"));
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.publish_analytics_version_atomic"));
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.activate_analytics_publication_atomic"));

  const lockMatches = sql.match(/pg_advisory_xact_lock\(hashtext\('analytics_publications_lock'\)\)/g) || [];
  assert.equal(lockMatches.length, 2, "Both publish and activate RPCs must share the same advisory lock");
  assert.ok(sql.includes("FOR UPDATE"), "RPCs must lock target rows FOR UPDATE");
  assert.ok(sql.includes("REVOKE ALL ON FUNCTION public.publish_analytics_version_atomic"));
  assert.ok(sql.includes("REVOKE ALL ON FUNCTION public.activate_analytics_publication_atomic"));

  // Must never alter/truncate/update protests or unras_* operational tables
  assert.equal(/\b(ALTER|TRUNCATE|DROP|DELETE|UPDATE|INSERT)\b[^;]*\b(protests|unras_)/i.test(sql), false);
});

test("2. SQLite schema enforces foreign keys, cascade on staging delete, and restrict on published delete", () => {
  const { db, cleanup } = openIsolatedAnalyticsDb();
  try {
    // Missing import_id must fail FK
    assert.throws(() => {
      db.prepare(
        `INSERT INTO analytics_alliance_records (id, import_id, row_number, id_unras, raw_row)
         VALUES (?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), "nonexistent-import", 1, "UNR-1", '{"ID UNRAS":"UNR-1"}');
    }, /FOREIGN KEY/i);

    const aId = seedImport(db, { dataset_type: "alliance" });
    const iId = seedImport(db, { dataset_type: "issue" });

    db.prepare(
      `INSERT INTO analytics_alliance_records (id, import_id, row_number, id_unras, raw_row)
       VALUES (?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), aId, 1, "UNR-1", '{"ID UNRAS":"UNR-1"}');

    // Deleting staged import cascades to child records
    const stagedId = seedImport(db, { dataset_type: "alliance" });
    db.prepare(
      `INSERT INTO analytics_alliance_records (id, import_id, row_number, id_unras, raw_row)
       VALUES (?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), stagedId, 1, "UNR-STAGED", "{}");
    db.prepare(`DELETE FROM analytics_imports WHERE id = ?`).run(stagedId);
    const remainingStaged = db
      .prepare(`SELECT COUNT(*) AS c FROM analytics_alliance_records WHERE import_id = ?`)
      .get(stagedId);
    assert.equal(remainingStaged.c, 0);

    // Referenced import in analytics_publications cannot be deleted (ON DELETE RESTRICT)
    db.prepare(
      `INSERT INTO analytics_publications (id, version_number, alliance_import_id, issue_import_id, is_active, published_by_id, published_by_name)
       VALUES (?, 1, ?, ?, 1, 'u1', 'Op')`
    ).run(crypto.randomUUID(), aId, iId);

    assert.throws(() => {
      db.prepare(`DELETE FROM analytics_imports WHERE id = ?`).run(aId);
    }, /FOREIGN KEY/i);
  } finally {
    cleanup();
  }
});

test("3 & 4. Unique version_number and single active publication constraints are enforced", () => {
  const { db, cleanup } = openIsolatedAnalyticsDb();
  try {
    const a1 = seedImport(db, { dataset_type: "alliance", status: "published" });
    const i1 = seedImport(db, { dataset_type: "issue", status: "published" });
    const a2 = seedImport(db, { dataset_type: "alliance", status: "published" });
    const i2 = seedImport(db, { dataset_type: "issue", status: "published" });

    db.prepare(
      `INSERT INTO analytics_publications (id, version_number, alliance_import_id, issue_import_id, is_active, published_by_id, published_by_name)
       VALUES (?, 1, ?, ?, 1, 'u1', 'Op')`
    ).run(crypto.randomUUID(), a1, i1);

    // Duplicate version_number must fail
    assert.throws(() => {
      db.prepare(
        `INSERT INTO analytics_publications (id, version_number, alliance_import_id, issue_import_id, is_active, published_by_id, published_by_name)
         VALUES (?, 1, ?, ?, 0, 'u1', 'Op')`
      ).run(crypto.randomUUID(), a2, i2);
    }, /UNIQUE/i);

    // Second active publication while v1 is active must fail
    assert.throws(() => {
      db.prepare(
        `INSERT INTO analytics_publications (id, version_number, alliance_import_id, issue_import_id, is_active, published_by_id, published_by_name)
         VALUES (?, 2, ?, ?, 1, 'u1', 'Op')`
      ).run(crypto.randomUUID(), a2, i2);
    }, /UNIQUE/i);

    // Inactive historical version 2 succeeds
    db.prepare(
      `INSERT INTO analytics_publications (id, version_number, alliance_import_id, issue_import_id, is_active, published_by_id, published_by_name)
       VALUES (?, 2, ?, ?, 0, 'u1', 'Op')`
    ).run(crypto.randomUUID(), a2, i2);
  } finally {
    cleanup();
  }
});

test("5 & 7. Atomic publication, failed rollback preservation, and historical rollback", () => {
  const { db, cleanup } = openIsolatedAnalyticsDb();
  try {
    const a1 = seedImport(db, { dataset_type: "alliance" });
    const i1 = seedImport(db, { dataset_type: "issue" });
    const pub1Id = crypto.randomUUID();

    // Publish v1 atomically
    db.exec("BEGIN IMMEDIATE;");
    db.prepare(`UPDATE analytics_publications SET is_active = 0 WHERE is_active = 1`).run();
    db.prepare(
      `INSERT INTO analytics_publications (id, version_number, alliance_import_id, issue_import_id, is_active, published_by_id, published_by_name)
       VALUES (?, 1, ?, ?, 1, 'u1', 'Op')`
    ).run(pub1Id, a1, i1);
    db.prepare(`UPDATE analytics_imports SET status = 'published' WHERE id IN (?, ?)`).run(a1, i1);
    db.exec("COMMIT;");

    // Simulate failed v2 publication -> must preserve v1 as active
    const a2 = seedImport(db, { dataset_type: "alliance" });
    try {
      db.exec("BEGIN IMMEDIATE;");
      db.prepare(`UPDATE analytics_publications SET is_active = 0 WHERE is_active = 1`).run();
      // Intentional FK failure on missing issue import
      db.prepare(
        `INSERT INTO analytics_publications (id, version_number, alliance_import_id, issue_import_id, is_active, published_by_id, published_by_name)
         VALUES (?, 2, ?, 'missing-issue-id', 1, 'u1', 'Op')`
      ).run(crypto.randomUUID(), a2);
      db.exec("COMMIT;");
      assert.fail("Expected transaction to fail");
    } catch {
      db.exec("ROLLBACK;");
    }

    const activeAfterFail = db
      .prepare(`SELECT id, version_number FROM analytics_publications WHERE is_active = 1`)
      .get();
    assert.equal(activeAfterFail.id, pub1Id);
    assert.equal(activeAfterFail.version_number, 1);

    // Publish v2 cleanly, then rollback to v1 atomically
    const i2 = seedImport(db, { dataset_type: "issue" });
    const pub2Id = crypto.randomUUID();
    db.exec("BEGIN IMMEDIATE;");
    db.prepare(`UPDATE analytics_publications SET is_active = 0 WHERE is_active = 1`).run();
    db.prepare(
      `INSERT INTO analytics_publications (id, version_number, alliance_import_id, issue_import_id, is_active, published_by_id, published_by_name)
       VALUES (?, 2, ?, ?, 1, 'u1', 'Op')`
    ).run(pub2Id, a2, i2);
    db.prepare(`UPDATE analytics_imports SET status = 'published' WHERE id IN (?, ?)`).run(a2, i2);
    db.exec("COMMIT;");

    // Atomic historical rollback to v1
    db.exec("BEGIN IMMEDIATE;");
    db.prepare(`UPDATE analytics_publications SET is_active = 0 WHERE is_active = 1 AND id <> ?`).run(pub1Id);
    db.prepare(`UPDATE analytics_publications SET is_active = 1 WHERE id = ?`).run(pub1Id);
    db.exec("COMMIT;");

    const activeAfterRollback = db
      .prepare(`SELECT id, version_number FROM analytics_publications WHERE is_active = 1`)
      .get();
    assert.equal(activeAfterRollback.id, pub1Id);
    const totalPubs = db.prepare(`SELECT COUNT(*) AS c FROM analytics_publications`).get();
    assert.equal(totalPubs.c, 2, "Historical publication v2 must remain preserved");
  } finally {
    cleanup();
  }
});

