import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";

const safeTestEnv = enableSafeLocalTestMode("protest-edit-instant-close");

const {
  submitProtestEditInBackground,
  isProtestEditInFlight,
  getFailedProtestEditDraft,
  clearFailedProtestEditDraft
} = await import("../src/lib/protest-edit-mutation.ts");

test.after(() => {
  safeTestEnv.cleanup();
});

test("1 & 2 & 3. Background edit returns synchronously (non-blocking), survives unmount, and reconciles on success", async () => {
  const prevFetch = globalThis.fetch;
  let resolveFetch;
  let fetchCalls = 0;
  let capturedBody = null;

  globalThis.fetch = async (url, init) => {
    fetchCalls++;
    capturedBody = JSON.parse(String(init?.body || "{}"));
    assert.equal(String(url), "/api/protests/evt-instant-1");
    assert.equal(init?.method, "PATCH");
    return await new Promise((resolve) => {
      resolveFetch = resolve;
    });
  };

  let optimisticFired = false;
  let reconciledEvent = null;
  let errorFired = null;

  try {
    const start = submitProtestEditInBackground({
      protestId: "evt-instant-1",
      payload: { lokasi: "Monas Baru", isu_tuntutan: "Isu Baru" },
      optimisticPatch: { lokasi: "Monas Baru", isu_tuntutan: "Isu Baru" },
      userRole: "operator",
      onOptimistic: () => {
        optimisticFired = true;
      },
      onSuccess: (updated) => {
        reconciledEvent = updated;
      },
      onError: (msg) => {
        errorFired = msg;
      }
    });

    // Synchronous return before fetch settles -> modal can close immediately
    assert.equal(start.accepted, true);
    assert.equal(optimisticFired, true);
    assert.equal(isProtestEditInFlight("evt-instant-1"), true);
    assert.equal(reconciledEvent, null, "Must NOT report success before API confirms");
    assert.equal(fetchCalls, 1);

    // Resolve delayed API response after modal would already be unmounted
    resolveFetch(
      new Response(
        JSON.stringify({
          success: true,
          data: { id: "evt-instant-1", lokasi: "Monas Baru", isu_tuntutan: "Isu Baru" },
          outbound_sync: { status: "pending", job_id: "job-1", attempts: 0 }
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );

    await start.promise;
    assert.equal(isProtestEditInFlight("evt-instant-1"), false);
    assert.equal(reconciledEvent?.lokasi, "Monas Baru");
    assert.equal(capturedBody?.lokasi, "Monas Baru");
    assert.equal(errorFired, null);
    assert.equal(getFailedProtestEditDraft("evt-instant-1"), null);
  } finally {
    safeTestEnv.restoreSafeFetch();
    globalThis.fetch = prevFetch;
  }
});

test("4. Failed background save invokes onError, never calls onSuccess, and preserves draft for retry", async () => {
  const prevFetch = globalThis.fetch;
  clearFailedProtestEditDraft("evt-fail-1");

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ success: false, error: "Database timeout" }), {
      status: 500,
      headers: { "content-type": "application/json" }
    });

  let successCalled = false;
  let errorMsg = null;

  try {
    const res = submitProtestEditInBackground({
      protestId: "evt-fail-1",
      payload: { lokasi: "Lokasi Gagal", isu_tuntutan: "Isu Gagal" },
      optimisticPatch: { lokasi: "Lokasi Gagal", isu_tuntutan: "Isu Gagal" },
      onSuccess: () => {
        successCalled = true;
      },
      onError: (msg) => {
        errorMsg = msg;
      }
    });

    assert.equal(res.accepted, true);
    await res.promise;

    assert.equal(successCalled, false, "Must never report success when API fails");
    assert.equal(errorMsg, "Database timeout");
    assert.equal(isProtestEditInFlight("evt-fail-1"), false);
    assert.deepEqual(getFailedProtestEditDraft("evt-fail-1"), {
      lokasi: "Lokasi Gagal",
      isu_tuntutan: "Isu Gagal"
    });
  } finally {
    clearFailedProtestEditDraft("evt-fail-1");
    safeTestEnv.restoreSafeFetch();
    globalThis.fetch = prevFetch;
  }
});

test("5. Duplicate Save requests for the same protestId are prevented while in flight", async () => {
  const prevFetch = globalThis.fetch;
  let resolveFetch;
  let fetchCalls = 0;

  globalThis.fetch = async () => {
    fetchCalls++;
    return await new Promise((resolve) => {
      resolveFetch = resolve;
    });
  };

  try {
    const first = submitProtestEditInBackground({
      protestId: "evt-dup-1",
      payload: { lokasi: "First" }
    });
    const second = submitProtestEditInBackground({
      protestId: "evt-dup-1",
      payload: { lokasi: "Second" }
    });

    assert.equal(first.accepted, true);
    assert.equal(second.accepted, false, "Duplicate concurrent submission must be rejected");
    assert.equal(fetchCalls, 1);

    resolveFetch(
      new Response(
        JSON.stringify({ success: true, data: { id: "evt-dup-1", lokasi: "First" } }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );
    await first.promise;
    assert.equal(isProtestEditInFlight("evt-dup-1"), false);
  } finally {
    safeTestEnv.restoreSafeFetch();
    globalThis.fetch = prevFetch;
  }
});

test("6. ProtestFormModal edit mode closes synchronously without awaiting PATCH", () => {
  const formSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/protests/protest-form-modal.tsx"),
    "utf8"
  );
  const detailSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/protests/protest-detail-modal.tsx"),
    "utf8"
  );
  const mutationSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/protest-edit-mutation.ts"),
    "utf8"
  );

  assert.ok(formSrc.includes("onBackgroundSave"), "ProtestFormModal must support onBackgroundSave");
  assert.ok(formSrc.includes("isProtestEditInFlight"), "ProtestFormModal must guard duplicate edits");
  assert.ok(formSrc.includes("submittingEditRef"), "ProtestFormModal must prevent synchronous double-clicks");
  assert.ok(formSrc.includes("getFailedProtestEditDraft"), "ProtestFormModal must restore failed draft on reopen");
  assert.match(mutationSrc, /credentials:\s*"same-origin"/);

  assert.match(detailSrc, /Menyimpan perubahan data UNRAS\.\.\./);
  assert.match(detailSrc, /Perubahan data UNRAS berhasil disimpan/);
  assert.match(detailSrc, /unras-toast-retry-btn/);
  assert.match(detailSrc, /unras-retry-draft-btn/);
  assert.match(detailSrc, /getFailedProtestEditDraft/);
});

test("7. ProtestDetailModal handleSaveSummary uses submitProtestEditInBackground and closes synchronously", () => {
  const detailSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/protests/protest-detail-modal.tsx"),
    "utf8"
  );
  const summarySection = detailSrc.slice(
    detailSrc.indexOf("const handleSaveSummary"),
    detailSrc.indexOf("const copyToClipboard")
  );
  assert.ok(summarySection.includes("validateProtestSummaryInput"));
  assert.ok(summarySection.includes("isProtestEditInFlight"));
  assert.ok(summarySection.includes("submitProtestEditInBackground"));
  assert.ok(summarySection.includes("closeModal: false"));
  assert.ok(summarySection.includes("onClose();"));
  assert.equal(summarySection.includes("await executeProtestSummarySave"), false);
});

test("8. ProtestDetailModal onBackgroundSave closes both Edit Data UNRAS and Detail UNRAS modals on save", () => {
  const detailSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/protests/protest-detail-modal.tsx"),
    "utf8"
  );
  const bgSaveStart = detailSrc.indexOf("onBackgroundSave={(targetId, payload, optimisticPatch)");
  const bgSaveEnd = detailSrc.indexOf("onClose={() => setActivePlayerMode", bgSaveStart);
  const bgSaveSection = detailSrc.slice(bgSaveStart, bgSaveEnd);

  assert.match(bgSaveSection, /if\s*\(accepted\)\s*\{\s*setIsEditModalOpen\(false\);\s*onClose\(\);\s*\}/);
});

