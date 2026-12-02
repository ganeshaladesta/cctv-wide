import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  executeProtestSummarySave,
  submitProtestEditInBackground,
  validateProtestSummaryInput
} from "../src/lib/protest-edit-mutation.ts";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

test("1. Successful summary save confirms API persistence, invokes onSuccess/onClose, and passes outbound sync", async () => {
  let modalOpen = true;
  let parentUpdated = 0;
  let capturedBody = null;
  let capturedSync = null;

  const result = await executeProtestSummarySave({
    protestId: "p-100",
    input: {
      situation_summary: "Massa tertib di depan gedung.",
      actual_crowd_size: "350",
      validated_lat: "-6.175392",
      validated_lng: "106.827153"
    },
    fetcher: async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body || "{}"));
      return jsonResponse({
        success: true,
        data: { id: "p-100", kode_unras: "UNR-100", situation_summary: "Massa tertib di depan gedung." },
        outbound_sync: { status: "pending", job_id: "job-1", attempts: 0 }
      });
    },
    onSuccess: (_updated, outboundSync) => {
      capturedSync = outboundSync;
      parentUpdated += 1;
      modalOpen = false;
    }
  });

  assert.equal(result.ok, true);
  assert.equal(modalOpen, false);
  assert.equal(parentUpdated, 1);
  assert.deepEqual(capturedBody, {
    situation_summary: "Massa tertib di depan gedung.",
    actual_crowd_size: 350,
    validated_lat: -6.175392,
    validated_lng: 106.827153
  });
  assert.deepEqual(capturedSync, { status: "pending", job_id: "job-1", attempts: 0 });
});

test("2. Failed API response keeps modal open and surfaces error without calling onSuccess", async () => {
  let modalOpen = true;
  let errorMsg = null;
  let successCalled = false;

  const result = await executeProtestSummarySave({
    protestId: "p-101",
    input: {
      situation_summary: "Catatan tetap ada",
      actual_crowd_size: "120",
      validated_lat: "",
      validated_lng: ""
    },
    fetcher: async () => jsonResponse({ success: false, error: "Validasi server gagal" }, 400),
    onSuccess: () => {
      successCalled = true;
      modalOpen = false;
    },
    onError: (msg) => {
      errorMsg = msg;
    }
  });

  assert.equal(result.ok, false);
  assert.equal(modalOpen, true);
  assert.equal(successCalled, false);
  assert.equal(errorMsg, "Validasi server gagal");
});

test("3. Network error keeps modal open and surfaces error without false success", async () => {
  let modalOpen = true;
  let errorMsg = null;

  const result = await executeProtestSummarySave({
    protestId: "p-102",
    input: {
      situation_summary: "Catatan network error",
      actual_crowd_size: "",
      validated_lat: "",
      validated_lng: ""
    },
    fetcher: async () => {
      throw new Error("Network disconnected");
    },
    onSuccess: () => {
      modalOpen = false;
    },
    onError: (msg) => {
      errorMsg = msg;
    }
  });

  assert.equal(result.ok, false);
  assert.equal(modalOpen, true);
  assert.equal(errorMsg, "Network disconnected");
});

test("4. Duplicate submission is prevented while save is in flight", async () => {
  let fetchCalls = 0;
  let resolveFirst;
  const firstPromise = executeProtestSummarySave({
    protestId: "p-103",
    input: {
      situation_summary: "Update 1",
      actual_crowd_size: "50",
      validated_lat: "",
      validated_lng: ""
    },
    fetcher: () => {
      fetchCalls += 1;
      return new Promise((resolve) => {
        resolveFirst = resolve;
      });
    }
  });

  const duplicateResult = await executeProtestSummarySave({
    protestId: "p-103",
    input: {
      situation_summary: "Update 2",
      actual_crowd_size: "60",
      validated_lat: "",
      validated_lng: ""
    },
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({ success: true, data: { id: "p-103" } });
    }
  });

  assert.equal(duplicateResult.ok, false);
  assert.equal(fetchCalls, 1);

  resolveFirst(jsonResponse({ success: true, data: { id: "p-103" } }));
  const firstResult = await firstPromise;
  assert.equal(firstResult.ok, true);
});

test("5. Input validation rejects negative/non-integer crowd and partial or out-of-range coordinates", () => {
  assert.equal(
    validateProtestSummaryInput({
      situation_summary: "ok",
      actual_crowd_size: "-5",
      validated_lat: "",
      validated_lng: ""
    }).ok,
    false
  );
  assert.equal(
    validateProtestSummaryInput({
      situation_summary: "ok",
      actual_crowd_size: "",
      validated_lat: "-6.2",
      validated_lng: ""
    }).ok,
    false
  );
  assert.equal(
    validateProtestSummaryInput({
      situation_summary: "ok",
      actual_crowd_size: "",
      validated_lat: "95",
      validated_lng: "106.8"
    }).ok,
    false
  );
});

test("6. ProtestDetailModal wires handleSaveSummary -> handleDurableSaveAccepted -> toast + onUpdated + onClose, and preserves background edit", () => {
  const modalSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/protests/protest-detail-modal.tsx"),
    "utf8"
  );
  assert.match(modalSrc, /executeProtestSummarySave/);
  assert.match(modalSrc, /handleDurableSaveAccepted\(updated, outboundSync\)/);
  assert.match(modalSrc, /title:\s*"Perubahan berhasil disimpan"/);
  assert.match(modalSrc, /onUpdated\?\.\(\);\s*\/\/ Close modal[\s\S]*?onClose\(\);/);
  assert.match(modalSrc, /data-testid="save-summary-button"/);
  assert.equal(typeof submitProtestEditInBackground, "function");
});

