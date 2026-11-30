import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { applyOutboundCallbackResult } from "@/lib/unras-outbound-queue";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function verifySecretToken(provided: string | null | undefined, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided.trim());
  const b = Buffer.from(expected.trim());
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Authenticates incoming Power Automate callback requests using timing-safe comparison.
 * Dedicated secret: UNRAS_OUTBOUND_CALLBACK_SECRET (falls back to UNRAS_SYNC_SECRET / CRON_SECRET).
 */
function isAuthorizedOutboundCallbackRequest(request: NextRequest): boolean {
  const dedicated = process.env.UNRAS_OUTBOUND_CALLBACK_SECRET?.trim() || "";
  const syncSecret = process.env.UNRAS_SYNC_SECRET?.trim() || "";
  const cronSecret = process.env.CRON_SECRET?.trim() || "";

  const authHeader = request.headers.get("authorization");
  const bearerToken =
    authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const headerCallbackSecret = request.headers.get("x-callback-secret");
  const headerWebhookSecret = request.headers.get("x-webhook-secret");
  const candidates = [bearerToken, headerCallbackSecret, headerWebhookSecret];

  const configuredSecrets = dedicated
    ? [dedicated]
    : [syncSecret, cronSecret].filter(Boolean);

  if (configuredSecrets.length === 0) {
    return process.env.NODE_ENV !== "production";
  }

  for (const expected of configuredSecrets) {
    if (candidates.some((c) => verifySecretToken(c, expected))) {
      return true;
    }
  }

  return false;
}

const ALLOWED_RESULTS = new Set(["success", "not_found", "conflict", "failed"]);

/**
 * POST /api/integrations/unras/outbound-callback
 * Receives asynchronous completion/failure acknowledgment from Power Automate SCC_TO_UNRAS_EXCEL.
 */
export async function POST(request: NextRequest) {
  if (!isAuthorizedOutboundCallbackRequest(request)) {
    return NextResponse.json(
      { success: false, error: "Unauthorized: Invalid or missing outbound callback secret." },
      { status: 401 }
    );
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Bad Request: Payload must be valid JSON." },
      { status: 400 }
    );
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { success: false, error: "Bad Request: JSON object expected." },
      { status: 400 }
    );
  }

  const jobId = typeof body.job_id === "string" ? body.job_id.trim() : "";
  const protestId = typeof body.protest_id === "string" ? body.protest_id.trim() : "";
  const kodeUnras = typeof body.kode_unras === "string" ? body.kode_unras.trim() : undefined;
  const result = typeof body.result === "string" ? body.result.trim().toLowerCase() : "";
  const errorMsg = typeof body.error === "string" ? body.error : null;

  if (!jobId || !protestId || !ALLOWED_RESULTS.has(result)) {
    return NextResponse.json(
      {
        success: false,
        error: "Bad Request: job_id, protest_id, dan result (success|not_found|conflict|failed) wajib diisi."
      },
      { status: 400 }
    );
  }

  try {
    const outcome = await applyOutboundCallbackResult({
      job_id: jobId,
      protest_id: protestId,
      kode_unras: kodeUnras,
      result: result as "success" | "not_found" | "conflict" | "failed",
      error: errorMsg
    });

    if (!outcome.ok) {
      return NextResponse.json(
        { success: false, error: outcome.error || "Callback ditolak." },
        { status: outcome.httpStatus }
      );
    }

    return NextResponse.json(
      {
        success: true,
        idempotent: Boolean(outcome.idempotent),
        stale_ignored: Boolean(outcome.stale_ignored),
        job_status: outcome.job_status,
        status_sumber: outcome.status_sumber || null
      },
      { status: 200 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Gagal memproses outbound callback." },
      { status: 500 }
    );
  }
}

