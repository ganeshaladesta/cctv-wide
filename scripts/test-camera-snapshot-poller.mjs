import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { enableSafeLocalTestMode } from "./safe-local-test-guard.mjs";
import { createCameraSnapshotPoller } from "../src/lib/camera-snapshot-poller.ts";

enableSafeLocalTestMode("camera-snapshot-poller");

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("1-3. One camera in multiple components shares one polling loop; distinct cameras run independently", async () => {
  let currentTime = 1_000_000;
  let fetchCalls = [];
  let blobSeq = 0;
  const revoked = [];
  const deferreds = [];

  const poller = createCameraSnapshotPoller({
    intervalMs: 15_000,
    now: () => currentTime,
    fetchFn: (url, init) => {
      const d = createDeferred();
      fetchCalls.push({ url, init, d });
      deferreds.push(d);
      return d.promise;
    },
    createObjectURL: () => `blob:cam-${++blobSeq}`,
    revokeObjectURL: (u) => revoked.push(u),
    isDocumentVisible: () => true,
    addVisibilityListener: () => {},
    removeVisibilityListener: () => {}
  });

  const sub1States = [];
  const sub2States = [];
  const subOtherStates = [];

  const unsub1 = poller.subscribe("cam-1", "/api/proxy?url=https%3A%2F%2Fcam.example%2F1.jpg", (s) =>
    sub1States.push(s)
  );
  // Second component mounts same camera -> zero additional fetch!
  const unsub2 = poller.subscribe("cam-1", "/api/proxy?url=https%3A%2F%2Fcam.example%2F1.jpg", (s) =>
    sub2States.push(s)
  );
  // Distinct camera -> separate polling entry
  const unsubOther = poller.subscribe("cam-2", "/api/proxy?url=https%3A%2F%2Fcam.example%2F2.jpg", (s) =>
    subOtherStates.push(s)
  );

  assert.equal(poller.getActiveCameraCount(), 2);
  assert.equal(poller.getSubscriberCount("cam-1"), 2);
  assert.equal(poller.getSubscriberCount("cam-2"), 1);
  assert.equal(fetchCalls.length, 2);
  assert.equal(fetchCalls[0].init?.credentials, "same-origin");

  // Resolve cam-1 fetch -> both subscribers receive identical snapshotUrl
  deferreds[0].resolve({
    ok: true,
    status: 200,
    blob: async () => new Blob(["img1"])
  });
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(sub1States.at(-1)?.snapshotUrl, "blob:cam-1");
  assert.equal(sub2States.at(-1)?.snapshotUrl, "blob:cam-1");
  assert.equal(sub1States.at(-1)?.loading, false);

  // Resolve cam-2
  deferreds[1].resolve({
    ok: true,
    status: 200,
    blob: async () => new Blob(["img2"])
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(subOtherStates.at(-1)?.snapshotUrl, "blob:cam-2");

  // Unsubscribing first subscriber keeps cam-1 alive; unsubscribing last cleans up
  unsub1();
  assert.equal(poller.getActiveCameraCount(), 2);
  assert.equal(poller.getSubscriberCount("cam-1"), 1);

  unsub2();
  unsubOther();
  assert.equal(poller.getActiveCameraCount(), 0);
  assert.deepEqual(revoked.sort(), ["blob:cam-1", "blob:cam-2"]);
});

test("4. No overlapping requests for the same camera while in flight", async () => {
  let fetchCount = 0;
  const d = createDeferred();

  const poller = createCameraSnapshotPoller({
    intervalMs: 15_000,
    fetchFn: () => {
      fetchCount += 1;
      return d.promise;
    },
    createObjectURL: () => "blob:1",
    revokeObjectURL: () => {},
    isDocumentVisible: () => true,
    addVisibilityListener: () => {},
    removeVisibilityListener: () => {}
  });

  const unsub = poller.subscribe("cam-1", "/api/proxy?url=https%3A%2F%2Fcam.example%2F1.jpg", () => {});
  assert.equal(fetchCount, 1);

  // Refresh & second subscriber while first request is still pending -> no overlap
  poller.refresh("cam-1");
  const unsub2 = poller.subscribe("cam-1", "/api/proxy?url=https%3A%2F%2Fcam.example%2F1.jpg", () => {});
  assert.equal(fetchCount, 1);

  d.resolve({ ok: true, status: 200, blob: async () => new Blob(["x"]) });
  await Promise.resolve();
  await Promise.resolve();

  unsub2();
  unsub();
});

test("5. Hidden tab pauses/aborts requests and resume avoids burst within interval", async () => {
  let currentTime = 100_000;
  let visible = true;
  let visibilityCb = null;
  let abortedCount = 0;
  let fetchCount = 0;
  const deferreds = [];

  const poller = createCameraSnapshotPoller({
    intervalMs: 15_000,
    now: () => currentTime,
    fetchFn: (_url, init) => {
      fetchCount += 1;
      const d = createDeferred();
      init?.signal?.addEventListener("abort", () => {
        abortedCount += 1;
      });
      deferreds.push(d);
      return d.promise;
    },
    createObjectURL: () => `blob:${fetchCount}`,
    revokeObjectURL: () => {},
    isDocumentVisible: () => visible,
    addVisibilityListener: (cb) => {
      visibilityCb = cb;
    },
    removeVisibilityListener: () => {
      visibilityCb = null;
    }
  });

  const unsub = poller.subscribe("cam-1", "/api/proxy?url=https%3A%2F%2Fcam.example%2F1.jpg", () => {});
  assert.equal(fetchCount, 1);

  // Resolve first fetch at t=100_000
  deferreds[0].resolve({ ok: true, status: 200, blob: async () => new Blob(["a"]) });
  await Promise.resolve();
  await Promise.resolve();

  // Hide tab, then resume 2s later -> no burst fetch!
  visible = false;
  visibilityCb?.();
  currentTime += 2_000;
  visible = true;
  visibilityCb?.();
  assert.equal(fetchCount, 1);

  // Advance >= 15s while hidden, then resume -> triggers fetch; hide again while in-flight -> aborts!
  visible = false;
  visibilityCb?.();
  currentTime += 16_000;
  visible = true;
  visibilityCb?.();
  assert.equal(fetchCount, 2);

  visible = false;
  visibilityCb?.();
  assert.equal(abortedCount, 1);

  unsub();
  assert.equal(visibilityCb, null);
});

test("6-7. Camera removal/unmount aborts in-flight fetch and rejects stale response", async () => {
  let aborted = false;
  let blobCreated = 0;
  const d = createDeferred();

  const poller = createCameraSnapshotPoller({
    intervalMs: 15_000,
    fetchFn: (_url, init) => {
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
      });
      return d.promise;
    },
    createObjectURL: () => {
      blobCreated += 1;
      return `blob:${blobCreated}`;
    },
    revokeObjectURL: () => {},
    isDocumentVisible: () => true,
    addVisibilityListener: () => {},
    removeVisibilityListener: () => {}
  });

  const states = [];
  const unsub = poller.subscribe("cam-1", "/api/proxy?url=https%3A%2F%2Fcam.example%2F1.jpg", (s) =>
    states.push(s)
  );
  const countBeforeUnmount = states.length;

  // Unmount while request is pending
  unsub();
  assert.equal(aborted, true);
  assert.equal(poller.getActiveCameraCount(), 0);

  // Late response resolves after unmount -> completely ignored
  d.resolve({ ok: true, status: 200, blob: async () => new Blob(["late"]) });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(blobCreated, 0);
  assert.equal(states.length, countBeforeUnmount);
});

test("8. CCTVPlayer and /api/proxy preserve shared polling, auth, and SSRF security", () => {
  const playerSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/cctv-player.tsx"),
    "utf8"
  );
  const proxySrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/app/api/proxy/route.ts"),
    "utf8"
  );

  assert.match(playerSrc, /sharedCameraSnapshotPoller\.subscribe/);
  assert.match(playerSrc, /sharedCameraSnapshotPoller\.refresh/);
  assert.doesNotMatch(playerSrc, /_t=\$\{snapshotTick\}/);

  assert.match(proxySrc, /requireAuthenticatedUser/);
  assert.match(proxySrc, /validateProxyTarget/);
  assert.match(proxySrc, /isPrivateIpAddress/);
});

