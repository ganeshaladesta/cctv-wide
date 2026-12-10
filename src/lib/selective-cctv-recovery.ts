/**
 * Selective per-camera CCTV auto-recovery controller.
 *
 * Only actively monitored cameras enter the retry loop (5s first retry,
 * exponential backoff up to 5 attempts, bounded concurrent reconnects).
 */

export type SelectiveRecoveryStatus =
  | "CONNECTING"
  | "ONLINE"
  | "RECONNECTING"
  | "OFFLINE";

export interface SelectiveRecoveryState {
  cameraId: string;
  status: SelectiveRecoveryStatus;
  retryAttempt: number;
  maxRetries: number;
  nextRetryDelayMs: number | null;
  lastConnectedAt: number | null;
  lastError: string | null;
}

export const SELECTIVE_RECOVERY_INITIAL_DELAY_MS = 5000;
export const SELECTIVE_RECOVERY_MAX_ATTEMPTS = 5;
export const SELECTIVE_RECOVERY_MAX_DELAY_MS = 60000;
export const MAX_CONCURRENT_RECONNECTS = 3;

export function computeSelectiveRetryDelayMs(
  attemptNumber: number,
  initialDelayMs = SELECTIVE_RECOVERY_INITIAL_DELAY_MS,
  maxDelayMs = SELECTIVE_RECOVERY_MAX_DELAY_MS
): number {
  const safeAttempt = Math.max(1, Math.floor(attemptNumber));
  return Math.min(maxDelayMs, initialDelayMs * Math.pow(2, safeAttempt - 1));
}

/**
 * Shared semaphore preventing a multi-camera outage from triggering a retry storm.
 */
export class ReconnectConcurrencyLimiter {
  private activeCount = 0;
  private waitQueue: Array<{ grant: () => void; cancelled: boolean }> = [];
  private readonly maxConcurrent: number;

  constructor(maxConcurrent = MAX_CONCURRENT_RECONNECTS) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
  }

  acquire(): { promise: Promise<boolean>; cancel: () => void } {
    if (this.activeCount < this.maxConcurrent) {
      this.activeCount += 1;
      return {
        promise: Promise.resolve(true),
        cancel: () => {}
      };
    }

    let entry: { grant: () => void; cancelled: boolean } | null = null;
    const promise = new Promise<boolean>((resolve) => {
      entry = {
        cancelled: false,
        grant: () => resolve(true)
      };
      this.waitQueue.push(entry);
    });

    const cancel = () => {
      if (entry && !entry.cancelled) {
        entry.cancelled = true;
        this.waitQueue = this.waitQueue.filter((item) => item !== entry);
      }
    };

    return { promise, cancel };
  }

  release(): void {
    if (this.activeCount > 0) {
      this.activeCount -= 1;
    }
    while (this.waitQueue.length > 0 && this.activeCount < this.maxConcurrent) {
      const next = this.waitQueue.shift();
      if (next && !next.cancelled) {
        this.activeCount += 1;
        next.grant();
        return;
      }
    }
  }

  getActiveCount(): number {
    return this.activeCount;
  }
}

export const sharedReconnectLimiter = new ReconnectConcurrencyLimiter(
  MAX_CONCURRENT_RECONNECTS
);

export interface SelectiveRecoveryOptions {
  cameraId: string;
  initialDelayMs?: number;
  maxRetries?: number;
  maxDelayMs?: number;
  limiter?: ReconnectConcurrencyLimiter;
  onStateChange?: (state: SelectiveRecoveryState) => void;
  onReconnect: (attemptNumber: number) => void | Promise<void>;
}

export class SelectiveCameraRecoveryController {
  private readonly cameraId: string;
  private readonly initialDelayMs: number;
  private readonly maxRetries: number;
  private readonly maxDelayMs: number;
  private readonly limiter: ReconnectConcurrencyLimiter;
  private readonly onStateChange?: (state: SelectiveRecoveryState) => void;
  private readonly onReconnect: (attemptNumber: number) => void | Promise<void>;

  private status: SelectiveRecoveryStatus = "CONNECTING";
  private retryAttempt = 0;
  private nextRetryDelayMs: number | null = null;
  private lastConnectedAt: number | null = null;
  private lastError: string | null = null;

  private isActive = true;
  private disposed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private cancelQueuedAcquire: (() => void) | null = null;
  private holdingSlot = false;
  private reconnectInFlight = false;

  constructor(options: SelectiveRecoveryOptions) {
    this.cameraId = options.cameraId;
    this.initialDelayMs =
      options.initialDelayMs ?? SELECTIVE_RECOVERY_INITIAL_DELAY_MS;
    this.maxRetries = options.maxRetries ?? SELECTIVE_RECOVERY_MAX_ATTEMPTS;
    this.maxDelayMs = options.maxDelayMs ?? SELECTIVE_RECOVERY_MAX_DELAY_MS;
    this.limiter = options.limiter ?? sharedReconnectLimiter;
    this.onStateChange = options.onStateChange;
    this.onReconnect = options.onReconnect;
  }

  getState(): SelectiveRecoveryState {
    return {
      cameraId: this.cameraId,
      status: this.status,
      retryAttempt: this.retryAttempt,
      maxRetries: this.maxRetries,
      nextRetryDelayMs: this.nextRetryDelayMs,
      lastConnectedAt: this.lastConnectedAt,
      lastError: this.lastError
    };
  }

  private emit(): void {
    if (!this.disposed) {
      this.onStateChange?.(this.getState());
    }
  }

  private clearPendingRetry(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.cancelQueuedAcquire) {
      this.cancelQueuedAcquire();
      this.cancelQueuedAcquire = null;
    }
    if (this.holdingSlot) {
      this.holdingSlot = false;
      this.limiter.release();
    }
    this.nextRetryDelayMs = null;
  }

  setActive(active: boolean): void {
    if (this.disposed) return;
    this.isActive = active;
    if (!active) {
      this.clearPendingRetry();
      this.reconnectInFlight = false;
    }
  }

  markConnected(): void {
    if (this.disposed) return;
    this.clearPendingRetry();
    this.reconnectInFlight = false;
    this.status = "ONLINE";
    this.retryAttempt = 0;
    this.lastError = null;
    this.lastConnectedAt = Date.now();
    this.emit();
  }

  reportFailure(reason: string): void {
    if (this.disposed || !this.isActive) return;
    // Prevent duplicate retry scheduling while a timer or reconnect is already active
    if (this.retryTimer !== null || this.reconnectInFlight || this.holdingSlot) {
      return;
    }

    if (this.retryAttempt >= this.maxRetries) {
      this.status = "OFFLINE";
      this.nextRetryDelayMs = null;
      this.lastError = reason;
      this.emit();
      return;
    }

    const nextAttempt = this.retryAttempt + 1;
    const delayMs = computeSelectiveRetryDelayMs(
      nextAttempt,
      this.initialDelayMs,
      this.maxDelayMs
    );

    this.status = "RECONNECTING";
    this.retryAttempt = nextAttempt;
    this.nextRetryDelayMs = delayMs;
    this.lastError = reason;
    this.emit();

    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.executeReconnect(nextAttempt);
    }, delayMs);
  }

  private async executeReconnect(attemptNumber: number): Promise<void> {
    if (this.disposed || !this.isActive || this.reconnectInFlight) return;
    this.reconnectInFlight = true;

    const { promise, cancel } = this.limiter.acquire();
    this.cancelQueuedAcquire = cancel;
    try {
      await promise;
      this.cancelQueuedAcquire = null;
      if (this.disposed || !this.isActive) {
        this.limiter.release();
        return;
      }
      this.holdingSlot = true;
      await this.onReconnect(attemptNumber);
    } finally {
      this.reconnectInFlight = false;
      if (this.holdingSlot) {
        this.holdingSlot = false;
        this.limiter.release();
      }
    }
  }

  triggerManualRetry(): void {
    if (this.disposed || !this.isActive) return;
    this.clearPendingRetry();
    this.reconnectInFlight = false;
    this.retryAttempt = 0;
    this.lastError = null;
    this.status = "RECONNECTING";
    this.emit();
    void this.executeReconnect(0);
  }

  dispose(): void {
    this.disposed = true;
    this.isActive = false;
    this.reconnectInFlight = false;
    this.clearPendingRetry();
  }
}

