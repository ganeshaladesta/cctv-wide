import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { NextRequest } from "next/server";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";
import {
  EXPECTED_ALLIANCE_HEADERS,
  EXPECTED_ISSUE_HEADERS,
  validateAnalyticsCsvPair
} from "../src/lib/analytics-csv-parser.ts";
import { computeAnalyticsAggregation } from "../src/lib/analytics-service.ts";
import {
  handleAnalyticsPublishPost,
  handleAnalyticsStagingDelete,
  handleAnalyticsStagingListGet,
  handleAnalyticsValidatePost
} from "../src/lib/analytics-handlers.ts";

enableSafeLocalTestMode("analytics-real-csv-staging-delete");

const REAL_ALLIANCE_PATH = "D:/MORNINGSTAR/06 (3).csv";
const REAL_ISSUE_PATH = "D:/MORNINGSTAR/06 (2).csv";
const HAS_REAL_FILES = fs.existsSync(REAL_ALLIANCE_PATH) && fs.existsSync(REAL_ISSUE_PATH);

const ADMIN_ID = "a0000000-0000-0000-0000-000000000001";
const OP1_ID = "a0000000-0000-0000-0000-000000000002";
const OP2_ID = "a0000000-0000-0000-0000-000000000003";
const VIEWER_ID = "a0000000-0000-0000-0000-000000000004";

function openIsolatedDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scc-analytics-del-"));
  const db = new DatabaseSync(path.join(tmpDir, "analytics.sqlite"));
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(fs.readFileSync(path.resolve(process.cwd(), "src/lib/db/schema.sql"), "utf8"));
  const ins = db.prepare(
    `INSERT INTO user_roles (user_id, role, is_active) VALUES (?, ?, 1)`
  );
  ins.run(ADMIN_ID, "admin");
  ins.run(OP1_ID, "operator");
  ins.run(OP2_ID, "operator");
  ins.run(VIEWER_ID, "viewer");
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

function makeUser(id, email, name) {
  return { id, email, user_metadata: { full_name: name } };
}

function makeMultipartRequest(url, files) {
  const fd = new FormData();
  for (const [field, f] of Object.entries(files)) {
    fd.append(field, new File([f.content], f.name, { type: "text/csv" }));
  }
  return new NextRequest(url, { method: "POST", body: fd });
}

test("1. Actual source files 06 (3).csv (Aliansi) and 06 (2).csv (Isu) parse, map, and aggregate accurately", { skip: !HAS_REAL_FILES }, () => {
  const allianceBuf = fs.readFileSync(REAL_ALLIANCE_PATH);
  const issueBuf = fs.readFileSync(REAL_ISSUE_PATH);

  const res = validateAnalyticsCsvPair({
    allianceFileName: "06 (3).csv",
    allianceBuffer: allianceBuf,
    issueFileName: "06 (2).csv",
    issueBuffer: issueBuf
  });

  assert.equal(res.valid, true);
  assert.equal(res.blocking_errors.length, 0);
  assert.equal(res.alliance_summary.headers.length, 18);
  assert.equal(res.issue_summary.headers.length, 17);
  assert.deepEqual(res.alliance_summary.missing_expected_headers, []);
  assert.deepEqual(res.issue_summary.missing_expected_headers, []);

  assert.equal(res.alliance_summary.row_count, 1695);
  assert.equal(res.issue_summary.row_count, 1929);
  assert.equal(res.alliance_summary.invalid_dates.length, 0);
  assert.equal(res.issue_summary.invalid_dates.length, 0);
  assert.equal(res.alliance_summary.malformed_ids_count, 0);
  assert.equal(res.issue_summary.malformed_ids_count, 0);

  assert.equal(res.alliance_summary.unique_id_unras_count, 1695);
  assert.equal(res.issue_summary.unique_id_unras_count, 1640);
  assert.equal(res.relationship.matched_ids, 1640);
  assert.equal(res.relationship.unmatched_in_issue.length, 0);
  assert.equal(res.relationship.unmatched_in_alliance.length, 55);

  const aCatPopulated = res.alliance_records.filter((r) => Boolean(r.kategori_aliansi)).length;
  const iCatPopulated = res.issue_records.filter((r) => Boolean(r.kategori_isu)).length;
  assert.equal(aCatPopulated, 1695);
  assert.equal(iCatPopulated, 1929);
  assert.equal(res.alliance_summary.category_populated_count, 1695);
  assert.equal(res.issue_summary.category_populated_count, 1929);
  assert.equal(res.alliance_summary.eligible_status_count, 678);
  assert.equal(res.issue_summary.eligible_status_count, 860);

  const agg = computeAnalyticsAggregation({
    allianceRows: res.alliance_records,
    issueRows: res.issue_records,
    allianceValidationSummary: { summary: res.alliance_summary },
    issueValidationSummary: { summary: res.issue_summary }
  });
  assert.equal(agg.totals.total_distinct_events, 678);
  assert.equal(agg.totals.total_issue_details, 860);
});

test("2. Swapped files (06 (2).csv in Aliansi, 06 (3).csv in Isu) are rejected with FILE_TYPE_MISMATCH", { skip: !HAS_REAL_FILES }, async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    const opDeps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeUser(OP1_ID, "op1@scc.go.id", "Op 1") },
      serviceDeps: { sqliteDb: db }
    };
    const res = await handleAnalyticsValidatePost(
      makeMultipartRequest("http://localhost/api/analytics/import/validate", {
        aliansi: { name: "06 (2).csv", content: fs.readFileSync(REAL_ISSUE_PATH) },
        isu: { name: "06 (3).csv", content: fs.readFileSync(REAL_ALLIANCE_PATH) }
      }),
      opDeps
    );
    assert.equal(res.status, 422);
    const json = await res.json();
    assert.equal(json.code, "FILE_TYPE_MISMATCH");
    assert.equal(
      json.error,
      "File tertukar. Gunakan 06 (3).csv untuk Aliansi dan 06 (2).csv untuk Isu."
    );
    assert.ok(json.blocking_errors.some((e) => e.code === "FILE_TYPE_MISMATCH"));
  } finally {
    cleanup();
  }
});

test("3. DELETE /api/analytics/import/staging/[id] enforces RBAC, ownership, atomic cleanup, and published protection", async () => {
  const { db, cleanup } = openIsolatedDb();
  try {
    const adminDeps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeUser(ADMIN_ID, "admin@scc.go.id", "Admin") },
      serviceDeps: { sqliteDb: db }
    };
    const op1Deps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeUser(OP1_ID, "op1@scc.go.id", "Op 1") },
      serviceDeps: { sqliteDb: db }
    };
    const op2Deps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeUser(OP2_ID, "op2@scc.go.id", "Op 2") },
      serviceDeps: { sqliteDb: db }
    };
    const viewerDeps = {
      authDeps: { sqliteDb: db, verifyUser: async () => makeUser(VIEWER_ID, "viewer@scc.go.id", "Viewer") },
      serviceDeps: { sqliteDb: db }
    };

    const aCsv = [
      EXPECTED_ALLIANCE_HEADERS.join(","),
      "U-STG-1,Buruh,Upah,Revisi,100,Jakarta,2026,12,Desember,Unjuk Rasa,KP,JAWA,DKI Jakarta,Monas,2026-12-01T09:00:00,1-Dec-2026,Terealisasi,Indirect BI"
    ].join("\n");
    const iCsv = [
      EXPECTED_ISSUE_HEADERS.join(","),
      "U-STG-1-I01,U-STG-1,1,Naikkan UMP,Ketenagakerjaan,12,Desember,2026,KP,JAWA,DKI Jakarta,Monas,2026-12-01T09:00:00,1-Dec-2026,Terealisasi,Indirect BI,Buruh"
    ].join("\n");

    const stagePair = async (deps) => {
      const r = await handleAnalyticsValidatePost(
        makeMultipartRequest("http://localhost/api/analytics/import/validate", {
          aliansi: { name: "a.csv", content: Buffer.from(aCsv, "utf8") },
          isu: { name: "i.csv", content: Buffer.from(iCsv, "utf8") }
        }),
        deps
      );
      return r.json();
    };

    // 1) Stage by Op1 -> list staging (Op1 sees 2, Op2 sees 0, Viewer denied 403), then delete
    const s1 = await stagePair(op1Deps);
    assert.equal(s1.staged, true);

    const vList = await handleAnalyticsStagingListGet(
      new NextRequest("http://localhost/api/analytics/import/staging"),
      viewerDeps
    );
    assert.equal(vList.status, 403);

    const op2List = await handleAnalyticsStagingListGet(
      new NextRequest("http://localhost/api/analytics/import/staging"),
      op2Deps
    );
    assert.equal(op2List.status, 200);
    assert.equal((await op2List.json()).data.staging.length, 0);

    const op1List = await handleAnalyticsStagingListGet(
      new NextRequest("http://localhost/api/analytics/import/staging"),
      op1Deps
    );
    assert.equal(op1List.status, 200);
    assert.equal((await op1List.json()).data.staging.length, 2);

    const vDel = await handleAnalyticsStagingDelete(
      new NextRequest(`http://localhost/api/analytics/import/staging/${s1.alliance_import_id}`, { method: "DELETE" }),
      s1.alliance_import_id,
      viewerDeps
    );
    assert.equal(vDel.status, 403);

    const op2Del = await handleAnalyticsStagingDelete(
      new NextRequest(`http://localhost/api/analytics/import/staging/${s1.alliance_import_id}?pair_id=${s1.issue_import_id}`, { method: "DELETE" }),
      s1.alliance_import_id,
      op2Deps
    );
    assert.equal(op2Del.status, 403);
    assert.equal((await op2Del.json()).code, "FORBIDDEN_STAGING_DELETE");

    const op1Del = await handleAnalyticsStagingDelete(
      new NextRequest(`http://localhost/api/analytics/import/staging/${s1.alliance_import_id}?pair_id=${s1.issue_import_id}`, { method: "DELETE" }),
      s1.alliance_import_id,
      op1Deps
    );
    assert.equal(op1Del.status, 200);
    const op1Json = await op1Del.json();
    assert.equal(op1Json.deleted_ids.length, 2);

    const remainingChildRows = db.prepare(`SELECT COUNT(*) AS c FROM analytics_alliance_records`).get().c;
    assert.equal(remainingChildRows, 0);

    // 2) Stage by Op1 -> Admin deletes any unpublished staging (200)
    const s2 = await stagePair(op1Deps);
    const admDel = await handleAnalyticsStagingDelete(
      new NextRequest(`http://localhost/api/analytics/import/staging/${s2.alliance_import_id}?pair_id=${s2.issue_import_id}`, { method: "DELETE" }),
      s2.alliance_import_id,
      adminDeps
    );
    assert.equal(admDel.status, 200);

    // 3) Published dataset cannot be deleted (409)
    const s3 = await stagePair(op1Deps);
    const pubRes = await handleAnalyticsPublishPost(
      new NextRequest("http://localhost/api/analytics/import/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          alliance_import_id: s3.alliance_import_id,
          issue_import_id: s3.issue_import_id
        })
      }),
      op1Deps
    );
    assert.equal(pubRes.status, 201);

    const pubDel = await handleAnalyticsStagingDelete(
      new NextRequest(`http://localhost/api/analytics/import/staging/${s3.alliance_import_id}?pair_id=${s3.issue_import_id}`, { method: "DELETE" }),
      s3.alliance_import_id,
      adminDeps
    );
    assert.equal(pubDel.status, 409);
    assert.equal((await pubDel.json()).code, "CANNOT_DELETE_PUBLISHED");

    const pubCount = db.prepare(`SELECT COUNT(*) AS c FROM analytics_publications WHERE is_active = 1`).get().c;
    assert.equal(pubCount, 1);

    // Verify modal exposes file remove buttons, staging list, and staging delete UI
    const modalSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/analytics/analytics-import-modal.tsx"),
      "utf8"
    );
    assert.match(modalSrc, /remove-alliance-file/);
    assert.match(modalSrc, /remove-issue-file/);
    assert.match(modalSrc, /analytics-staging-list/);
    assert.match(modalSrc, /analytics-delete-staging/);
    assert.match(modalSrc, /\/api\/analytics\/import\/staging\//);
  } finally {
    cleanup();
  }
});

