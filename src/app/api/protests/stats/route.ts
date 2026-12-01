import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse, requireAuthenticatedUser } from '@/lib/auth-roles';
import { protestStore } from '@/lib/protest-store';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * GET /api/protests/stats
 * Dashboard KPI Summary Counters
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuthenticatedUser(request);
    if (!auth.ok) return authErrorResponse(auth);

    const stats = await protestStore.getStats();
    return NextResponse.json({
      success: true,
      data: stats
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Gagal memuat statistik unjuk rasa' },
      { status: 500 }
    );
  }
}

