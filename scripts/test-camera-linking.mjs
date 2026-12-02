import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";
import {
  linkCameraConcurrently,
  mergeLinkedCamera
} from "../src/lib/camera-linking.ts";

enableSafeLocalTestMode("camera-linking");

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeLink(cameraId) {
  return {
    id: `link-${cameraId}`,
    protest_id: "protest-1",
    camera_id: cameraId,
    camera_name: `Kamera ${cameraId}`,
    distance_meters: 120,
    camera_status: "ONLINE"
  };
}

test("1-3. Camera A & B link concurrently while unrelated cameras remain enabled and both complete", async () => {
  let linkingCameraIds = new Set();
  const inFlightRef = { current: new Set() };
  let linked = [];
  const errors = [];

  const setLinkingCameraIds = (updater) => {
    linkingCameraIds = updater(linkingCameraIds);
  };

  const dA = createDeferred();
  const dB = createDeferred();
  const requestLink = (_protestId, cameraId) =>
    cameraId === "cam-a" ? dA.promise : dB.promise;

  // Start Camera A
  const pA = linkCameraConcurrently({
    protestId: "protest-1",
    cameraId: "cam-a",
    inFlightRef,
    setLinkingCameraIds,
    requestLink,
    onSuccess: (link) => {
      linked = mergeLinkedCamera(linked, link);
    },
    onError: (camId, msg) => errors.push({ camId, msg })
  });

  // 1. Camera A is loading while Camera B and Camera C remain enabled
  assert.equal(linkingCameraIds.has("cam-a"), true);
  assert.equal(linkingCameraIds.has("cam-b"), false);
  assert.equal(linkingCameraIds.has("cam-c"), false);

  // 2. Start Camera B before Camera A finishes
  const pB = linkCameraConcurrently({
    protestId: "protest-1",
    cameraId: "cam-b",
    inFlightRef,
    setLinkingCameraIds,
    requestLink,
    onSuccess: (link) => {
      linked = mergeLinkedCamera(linked, link);
    },
    onError: (camId, msg) => errors.push({ camId, msg })
  });

  assert.equal(linkingCameraIds.has("cam-a"), true);
  assert.equal(linkingCameraIds.has("cam-b"), true);
  assert.equal(linkingCameraIds.has("cam-c"), false);

  // 3. Complete Camera B first, then Camera A (out-of-order completion)
  dB.resolve(makeLink("cam-b"));
  await pB;
  assert.equal(linkingCameraIds.has("cam-b"), false);
  assert.equal(linkingCameraIds.has("cam-a"), true);
  assert.equal(linked.length, 1);

  dA.resolve(makeLink("cam-a"));
  await pA;
  assert.equal(linkingCameraIds.has("cam-a"), false);
  assert.equal(linkingCameraIds.size, 0);
  assert.equal(linked.length, 2);
  assert.equal(errors.length, 0);
});

test("4-6. Failure of Camera A does not affect Camera B and cleans up loading state", async () => {
  let linkingCameraIds = new Set();
  const inFlightRef = { current: new Set() };
  let linked = [];
  const errors = [];

  const setLinkingCameraIds = (updater) => {
    linkingCameraIds = updater(linkingCameraIds);
  };

  const dA = createDeferred();
  const dB = createDeferred();
  const requestLink = (_protestId, cameraId) =>
    cameraId === "cam-a" ? dA.promise : dB.promise;

  const pA = linkCameraConcurrently({
    protestId: "protest-1",
    cameraId: "cam-a",
    inFlightRef,
    setLinkingCameraIds,
    requestLink,
    onSuccess: (link) => {
      linked = mergeLinkedCamera(linked, link);
    },
    onError: (camId, msg) => errors.push({ camId, msg })
  });

  const pB = linkCameraConcurrently({
    protestId: "protest-1",
    cameraId: "cam-b",
    inFlightRef,
    setLinkingCameraIds,
    requestLink,
    onSuccess: (link) => {
      linked = mergeLinkedCamera(linked, link);
    },
    onError: (camId, msg) => errors.push({ camId, msg })
  });

  // Fail Camera A
  dA.reject(new Error("Timeout menautkan kamera A"));
  const resA = await pA;
  assert.equal(resA, false);
  assert.equal(linkingCameraIds.has("cam-a"), false);
  assert.equal(linkingCameraIds.has("cam-b"), true);
  assert.deepEqual(errors, [{ camId: "cam-a", msg: "Timeout menautkan kamera A" }]);

  // Camera B succeeds independently
  dB.resolve(makeLink("cam-b"));
  const resB = await pB;
  assert.equal(resB, true);
  assert.equal(linkingCameraIds.has("cam-b"), false);
  assert.equal(linkingCameraIds.size, 0);
  assert.equal(linked.length, 1);
  assert.equal(linked[0].camera_id, "cam-b");
});

test("7-8. Duplicate linking of the same camera is prevented and linked count updates without duplicates", async () => {
  let linkingCameraIds = new Set();
  const inFlightRef = { current: new Set() };
  let linked = [];
  let requestCount = 0;

  const setLinkingCameraIds = (updater) => {
    linkingCameraIds = updater(linkingCameraIds);
  };

  const dA = createDeferred();
  const requestLink = () => {
    requestCount += 1;
    return dA.promise;
  };

  const p1 = linkCameraConcurrently({
    protestId: "protest-1",
    cameraId: "cam-a",
    inFlightRef,
    setLinkingCameraIds,
    requestLink,
    onSuccess: (link) => {
      linked = mergeLinkedCamera(linked, link);
    },
    onError: () => {}
  });

  // Duplicate click while cam-a is still in-flight
  const p2 = await linkCameraConcurrently({
    protestId: "protest-1",
    cameraId: "cam-a",
    inFlightRef,
    setLinkingCameraIds,
    requestLink,
    onSuccess: (link) => {
      linked = mergeLinkedCamera(linked, link);
    },
    onError: () => {}
  });

  assert.equal(p2, false);
  assert.equal(requestCount, 1);

  dA.resolve(makeLink("cam-a"));
  await p1;
  assert.equal(linked.length, 1);

  // Merging same camera_id again does not inflate count
  linked = mergeLinkedCamera(linked, makeLink("cam-a"));
  assert.equal(linked.length, 1);
});

test("9. ProtestDetailModal uses per-camera Set loading state and avoids full-modal refresh on link", () => {
  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/protests/protest-detail-modal.tsx"),
    "utf8"
  );

  assert.match(modalSrc, /linkingCameraIds.*Set<string>/);
  assert.match(modalSrc, /linkingCameraIds\.has\(camId\)/);
  assert.match(modalSrc, /Menautkan\.\.\./);
  assert.match(modalSrc, /Tautkan/);
  assert.match(modalSrc, /linkCameraConcurrently/);
  assert.doesNotMatch(modalSrc, /\bisLinking\b/);

  // handleLinkCamera updates local state instead of calling fetchDetail(protestId)
  const linkFnMatch = modalSrc.match(/const handleLinkCamera[\s\S]*?\n  \};/);
  assert.ok(linkFnMatch, "handleLinkCamera should exist");
  assert.doesNotMatch(linkFnMatch[0], /fetchDetail\(/);
});
