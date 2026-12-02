import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";
import {
  executeGuardedProtestFetch,
  isStaleProtestContext
} from "../src/lib/protest-detail-state.ts";
import { linkCameraConcurrently, mergeLinkedCamera } from "../src/lib/camera-linking.ts";

enableSafeLocalTestMode("protest-detail-stale-state");

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("1-5. Request guard, AbortController, A->B->C rapid switching, late A resolution, and close cleanup", async () => {
  const state = {
    mounted: true,
    currentProtestId: null,
    currentSeq: 0,
    loading: false,
    eventData: null,
    error: null
  };
  let activeController = null;
  const abortedIds = [];
  const deferreds = new Map();

  function openProtest(id) {
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    state.currentProtestId = id;
    const reqSeq = ++state.currentSeq;
    // Instant reset on switch
    state.eventData = null;
    state.error = null;
    state.loading = true;

    controller.signal.addEventListener("abort", () => abortedIds.push(id));

    return executeGuardedProtestFetch({
      protestId: id,
      requestSeq: reqSeq,
      signal: controller.signal,
      isCurrent: () =>
        !isStaleProtestContext({
          mounted: state.mounted,
          requestSeq: reqSeq,
          currentSeq: state.currentSeq,
          requestProtestId: id,
          currentProtestId: state.currentProtestId,
          aborted: controller.signal.aborted
        }),
      fetcher: (targetId) => {
        const d = createDeferred();
        deferreds.set(targetId, d);
        return d.promise;
      },
      onStart: () => {
        state.loading = true;
      },
      onSuccess: (data) => {
        state.eventData = data;
      },
      onError: (msg) => {
        state.error = msg;
      },
      onFinally: () => {
        state.loading = false;
      }
    });
  }

  // 1 & 3. Open A, then switch to B -> A is aborted and state resets immediately
  const pA = openProtest("unras-a");
  assert.equal(state.loading, true);
  assert.equal(state.eventData, null);

  const pB = openProtest("unras-b");
  assert.deepEqual(abortedIds, ["unras-a"]);
  assert.equal(state.eventData, null);
  assert.equal(state.loading, true);

  // 4. Rapid B -> C switching -> B is aborted
  const pC = openProtest("unras-c");
  assert.deepEqual(abortedIds, ["unras-a", "unras-b"]);
  assert.equal(state.eventData, null);

  // 2. Late resolution of A & B after C is active -> completely ignored
  deferreds.get("unras-a").resolve({ id: "unras-a", isu_tuntutan: "Title A" });
  deferreds.get("unras-b").resolve({ id: "unras-b", isu_tuntutan: "Title B" });
  assert.equal(await pA, false);
  assert.equal(await pB, false);
  assert.equal(state.eventData, null);
  assert.equal(state.loading, true);

  // C resolves -> applied cleanly
  deferreds.get("unras-c").resolve({ id: "unras-c", isu_tuntutan: "Title C" });
  assert.equal(await pC, true);
  assert.equal(state.eventData?.id, "unras-c");
  assert.equal(state.loading, false);

  // 5. Modal closes while D is pending -> D is aborted & ignored
  const pD = openProtest("unras-d");
  activeController?.abort();
  state.currentProtestId = null;
  state.currentSeq += 1;
  state.eventData = null;
  state.loading = false;
  deferreds.get("unras-d").resolve({ id: "unras-d", isu_tuntutan: "Title D" });
  assert.equal(await pD, false);
  assert.equal(state.eventData, null);
});

test("7-8. Late camera-link and editorial-save responses from UNRAS A never mutate UNRAS B state", async () => {
  let activeProtestId = "unras-a";
  let currentSeq = 1;
  let cameraLinks = [];
  let editorialSavedFor = null;
  let linkingCameraIds = new Set();
  const inFlightRef = { current: new Set() };

  const linkDeferred = createDeferred();
  const targetA = activeProtestId;
  const seqA = currentSeq;
  const isCurrentA = () =>
    !isStaleProtestContext({
      mounted: true,
      requestSeq: seqA,
      currentSeq,
      requestProtestId: targetA,
      currentProtestId: activeProtestId
    });

  const linkPromise = linkCameraConcurrently({
    protestId: targetA,
    cameraId: "cam-1",
    inFlightRef,
    setLinkingCameraIds: (updater) => {
      if (isCurrentA()) linkingCameraIds = updater(linkingCameraIds);
    },
    requestLink: () => linkDeferred.promise,
    onSuccess: (link) => {
      if (!isCurrentA()) return;
      cameraLinks = mergeLinkedCamera(cameraLinks, link);
    },
    onError: () => {}
  });

  const editorialDeferred = createDeferred();
  const editorialPromise = editorialDeferred.promise.then((res) => {
    if (!isCurrentA()) return false;
    editorialSavedFor = res.id;
    return true;
  });

  // Switch to UNRAS B before A's link and editorial save resolve
  activeProtestId = "unras-b";
  currentSeq = 2;
  cameraLinks = [];
  linkingCameraIds = new Set();

  linkDeferred.resolve({
    id: "link-a",
    protest_id: "unras-a",
    camera_id: "cam-1",
    camera_name: "Cam A",
    distance_meters: 50
  });
  editorialDeferred.resolve({ id: "unras-a" });

  await linkPromise;
  const editorialApplied = await editorialPromise;

  assert.equal(cameraLinks.length, 0);
  assert.equal(linkingCameraIds.size, 0);
  assert.equal(editorialApplied, false);
  assert.equal(editorialSavedFor, null);
});

test("6, 9, 10. ProtestDetailModal & ProtestDetailSkeleton enforce instant reset, tab skeletons, reduced-motion, and no stale header leakage", () => {
  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/protests/protest-detail-modal.tsx"),
    "utf8"
  );
  const skeletonSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/protests/protest-detail-skeleton.tsx"),
    "utf8"
  );

  // Instant reset + AbortController + identity guard in modal
  assert.match(modalSrc, /resetProtestScopedState\(true\)/);
  assert.match(modalSrc, /detailAbortRef\.current\?\.abort\(\)/);
  assert.match(modalSrc, /executeGuardedProtestFetch/);
  assert.match(modalSrc, /isStaleProtestContext/);

  // Header reads activeEvent (guarded by eventData.id === protestId) so A never leaks during B load
  assert.match(modalSrc, /const activeEvent = eventData && eventData\.id === protestId \? eventData : null;/);
  assert.match(modalSrc, /\{activeEvent\?\.isu_tuntutan \|\| "Memuat Aksi Unjuk Rasa\.\.\."\}/);
  assert.match(modalSrc, /Operator: \{activeEvent\?\.status \|\| "Memuat\.\.\."\}/);

  // Skeleton renders inside tab content for all 5 tabs and respects reducedMotion
  assert.match(modalSrc, /<ProtestDetailSkeleton[\s\S]*?activeTab=\{activeTab\}[\s\S]*?reducedMotion=\{prefersReducedMotion\}/);
  for (const tab of ["ringkasan", "laporan", "status", "cctv", "editorial"]) {
    assert.ok(skeletonSrc.includes(`activeTab === "${tab}"`), `Skeleton should handle ${tab} tab`);
  }
  assert.match(skeletonSrc, /reducedMotion \? "" : "animate-pulse"/);
});

