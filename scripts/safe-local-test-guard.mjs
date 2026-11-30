import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getProtestStore } from "../src/lib/protest-store.ts";
import { setSupabaseDisabledForTest } from "../src/lib/supabase.ts";

let installed = false;
let activeTempDir = null;
let activeTempDbPath = null;
let originalFetch = null;
const savedOutboundEnv = new Map();

function isLoopbackUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl));
    return (
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "::1" ||
      parsed.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

function createStrictLocalFetch(rawFetch) {
  return async function safeLocalFetchGuard(input, init) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input?.url || "";
    if (!isLoopbackUrl(url)) {
      throw new Error(
        `[SAFE LOCAL TEST GUARD] Blocked external outbound HTTP request to: ${url}`
      );
    }
    return rawFetch(input, init);
  };
}

function cleanupTempArtifacts() {
  try {
    getProtestStore().closeForTest();
  } catch {}
  try {
    if (activeTempDir && fs.existsSync(activeTempDir)) {
      fs.rmSync(activeTempDir, { recursive: true, force: true });
    }
  } catch {}
  for (const [key, val] of savedOutboundEnv.entries()) {
    process.env[key] = val;
  }
  savedOutboundEnv.clear();
}

/**
 * Enables strict local test isolation:
 * 1. Redirects ProtestDataStore SQLite to an isolated temp file in os.tmpdir().
 * 2. Disables Supabase client/queries by default so Production is never contacted.
 * 3. Strips non-loopback POWER_AUTOMATE_OUTBOUND_URL from in-memory process.env.
 * 4. Blocks any non-loopback globalThis.fetch() call.
 */
export function enableSafeLocalTestMode(suiteName = "unras-test") {
  if (!installed) {
    installed = true;

    activeTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "scc-safe-test-"));
    activeTempDbPath = path.join(activeTempDir, `${suiteName}.sqlite`);

    const store = getProtestStore();
    store.setTestDatabasePath(activeTempDbPath);

    const operationalDb = path.resolve(process.cwd(), "data", "pantau-nusantara.sqlite");
    if (path.resolve(store.getDatabasePathForTest()) === operationalDb) {
      throw new Error("[SAFE LOCAL TEST GUARD] Refusing to run against operational SQLite database.");
    }

    setSupabaseDisabledForTest(true);

    for (const key of ["POWER_AUTOMATE_OUTBOUND_URL", "UNRAS_OUTBOUND_WEBHOOK_URL"]) {
      const val = process.env[key];
      if (val && !isLoopbackUrl(val)) {
        savedOutboundEnv.set(key, val);
        delete process.env[key];
      }
    }

    originalFetch = globalThis.fetch;
    globalThis.fetch = createStrictLocalFetch(originalFetch);

    process.on("exit", cleanupTempArtifacts);
  }

  return {
    tempDbPath: activeTempDbPath,
    restoreSafeFetch() {
      if (originalFetch) {
        globalThis.fetch = createStrictLocalFetch(originalFetch);
      }
      setSupabaseDisabledForTest(true);
    },
    setSupabaseDisabled(disabled) {
      setSupabaseDisabledForTest(disabled);
    },
    cleanup() {
      cleanupTempArtifacts();
    }
  };
}
