import { NextRequest, NextResponse } from 'next/server';
import { protestStore } from '@/lib/protest-store';
import { authErrorResponse, requireRole } from '@/lib/auth-roles';
import { ProtestStatus } from '@/lib/types/protests';
import { enqueueOutboundSync } from '@/lib/unras-outbound-queue';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/protests/[id]/status
 * Advance event lifecycle status with audit reason
 */
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const auth = await requireRole(['admin', 'operator'], request);
    if (!auth.ok) return authErrorResponse(auth);
    const user = auth.user;

    const { id } = await params;
    const existing = await protestStore.getProtestById(id);
    if (!existing) {
      return NextResponse.json(
        { success: false, error: 'Aksi unjuk rasa tidak ditemukan' },
        { status: 404 }
      );
    }

    const body = await request.json();
    const toStatus = body.to_status as ProtestStatus;
    const reason = body.reason || 'Perubahan status operasional di Command Center';

    const validStatuses: ProtestStatus[] = ['scheduled', 'ongoing', 'monitoring', 'completed', 'cancelled'];
    if (!toStatus || !validStatuses.includes(toStatus)) {
      return NextResponse.json(
        {
          success: false,
          error: `Status '${toStatus}' tidak valid. Pilihan: ${validStatuses.join(', ')}`
        },
        { status: 400 }
      );
    }

    const updated = await protestStore.updateProtestStatus(
      existing.id,
      toStatus,
      reason,
      user
    );

    let outboundSync: {
      status: string;
      job_id: string | null;
      attempts: number;
      queued: boolean;
      skipped?: boolean;
      reason?: string;
    } | null = null;

    if (updated) {
      try {
        const queueRes = await enqueueOutboundSync(updated, {
          origin: "scc",
          route: "POST /api/protests/[id]/status"
        });
        if (queueRes.queued && queueRes.job) {
          outboundSync = {
            status: queueRes.job.status,
            job_id: queueRes.job.id,
            attempts: queueRes.job.attempts,
            queued: true
          };
        } else {
          outboundSync = {
            status: "skipped",
            job_id: null,
            attempts: 0,
            queued: false,
            skipped: true,
            reason:
              queueRes.reason ||
              "Sinkronisasi ke Excel dilewati karena ID UNRAS (kode_unras) kosong atau tidak valid."
          };
        }
      } catch (err: any) {
        console.warn("[Outbound Queue Warning]:", err?.message || err);
        outboundSync = {
          status: "failed",
          job_id: null,
          attempts: 0,
          queued: false,
          skipped: true,
          reason: err?.message || "Gagal mengantrekan sinkronisasi outbound ke Excel."
        };
      }
    }

    return NextResponse.json({
      success: true,
      message: `Status berhasil diubah menjadi '${toStatus}'.`,
      data: updated,
      outbound_sync: outboundSync
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Gagal mengubah status unjuk rasa' },
      { status: 500 }
    );
  }
}
