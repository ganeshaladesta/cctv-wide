import assert from "node:assert/strict";
import test from "node:test";
import {
  computeSelectiveRetryDelayMs,
  ReconnectConcurrencyLimiter,
  SELECTIVE_RECOVERY_INITIAL_DELAY_MS,
  SELECTIVE_RECOVERY_MAX_ATTEMPTS,
  SelectiveCameraRecoveryController
} from "../src/lib/selective-cctv-recovery.ts";

test("1. Backoff schedule starts at 5s and uses exponential backoff up to 5 attempts", () => {
  assert.equal(SELECTIVE_RECOVERY_INITIAL_DELAY_MS, 5000);
  assert.equal(SELECTIVE_RECOVERY_MAX_ATTEMPTS, 5);
  assert.equal(computeSelectiveRetryDelayMs(1), 5000);
  assert.equal(computeSelectiveRetryDelayMs(2), 10000);
  assert.equal(computeSelectiveRetryDelayMs(3), 20000);
  assert.equal(computeSelectiveRetryDelayMs(4), 40000);
  assert.equal(computeSelectiveRetryDelayMs(5), 60000);
});

test("2. One camera offline does not disturb another online camera and reconnect resets counter", async () => {
  let camAReconnects = 0;
  let camBReconnects = 0;

  const camA = new SelectiveCameraRecoveryController({
    cameraId: "cam-a",
    initialDelayMs: 25,
    maxDelayMs: 100,
    onReconnect: () => {
      camAReconnects += 1;
      camA.markConnected();
    }
  });

  const camB = new SelectiveCameraRecoveryController({
    cameraId: "cam-b",
    initialDelayMs: 25,
    maxDelayMs: 100,
    onReconnect: () => {
      camBReconnects += 1;
    }
  });

  camB.markConnected();
  camA.reportFailure("HLS network error");
  assert.equal(camA.getState().status, "RECONNECTING");
  assert.equal(camA.getState().retryAttempt, 1);
  assert.equal(camB.getState().status, "ONLINE");

  // Duplicate failure while timer is pending must not increment attempt
  camA.reportFailure("Duplicate error");
  assert.equal(camA.getState().retryAttempt, 1);

  await new Promise((r) => setTimeout(r, 60));

  assert.equal(camAReconnects, 1);
  assert.equal(camA.getState().status, "ONLINE");
  assert.equal(camA.getState().retryAttempt, 0);
  assert.ok(camA.getState().lastConnectedAt);
  assert.equal(camBReconnects, 0);
  assert.equal(camB.getState().status, "ONLINE");

  camA.dispose();
  camB.dispose();
});

test("3 & 4. Exhausting 5 retries transitions to OFFLINE; manual retry recovers to ONLINE", async () => {
  let attempts = 0;
  let shouldSucceed = false;

  const controller = new SelectiveCameraRecoveryController({
    cameraId: "cam-offline",
    initialDelayMs: 10,
    maxDelayMs: 20,
    maxRetries: 5,
    onReconnect: () => {
      attempts += 1;
      if (shouldSucceed) {
        controller.markConnected();
      } else {
        setTimeout(() => controller.reportFailure("Upstream 502"), 2);
      }
    }
  });

  controller.reportFailure("Initial failure");
  await new Promise((r) => setTimeout(r, 180));

  assert.equal(attempts, 5);
  assert.equal(controller.getState().status, "OFFLINE");
  assert.equal(controller.getState().retryAttempt, 5);

  // Additional automatic failure report after max retries stays OFFLINE
  controller.reportFailure("Still down");
  assert.equal(attempts, 5);
  assert.equal(controller.getState().status, "OFFLINE");

  // Manual retry succeeds
  shouldSucceed = true;
  controller.triggerManualRetry();
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(attempts, 6);
  assert.equal(controller.getState().status, "ONLINE");
  assert.equal(controller.getState().retryAttempt, 0);

  controller.dispose();
});

test("5 & 6. Closing modal (setActive false) or switching/unmounting (dispose) cancels pending timers", async () => {
  let reconnectCalls = 0;
  const controller = new SelectiveCameraRecoveryController({
    cameraId: "cam-close",
    initialDelayMs: 30,
    onReconnect: () => {
      reconnectCalls += 1;
    }
  });

  controller.reportFailure("Timeout");
  assert.equal(controller.getState().status, "RECONNECTING");

  // Modal closed / camera paused before 30ms timer fires
  controller.setActive(false);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(reconnectCalls, 0);

  // Re-activate, trigger failure, then dispose (camera switch / unmount)
  controller.setActive(true);
  controller.reportFailure("Timeout 2");
  controller.dispose();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(reconnectCalls, 0);
});

test("7. ReconnectConcurrencyLimiter caps simultaneous reconnects to prevent retry storm", async () => {
  const limiter = new ReconnectConcurrencyLimiter(3);
  let activePeak = 0;
  let currentActive = 0;
  let completed = 0;

  const controllers = Array.from({ length: 6 }, (_, i) => {
    const c = new SelectiveCameraRecoveryController({
      cameraId: `cam-storm-${i}`,
      initialDelayMs: 10,
      limiter,
      onReconnect: async () => {
        currentActive += 1;
        activePeak = Math.max(activePeak, currentActive);
        await new Promise((r) => setTimeout(r, 25));
        currentActive -= 1;
        completed += 1;
        c.markConnected();
      }
    });
    c.reportFailure("Storm");
    return c;
  });

  await new Promise((r) => setTimeout(r, 150));

  assert.equal(completed, 6);
  assert.ok(activePeak <= 3, `Expected max 3 concurrent reconnects, got ${activePeak}`);
  assert.equal(limiter.getActiveCount(), 0);

  for (const c of controllers) c.dispose();
});
