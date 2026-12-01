import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireAuthenticatedUser } from "@/lib/auth-roles";
import { masterDataService } from "@/lib/master-data-service";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuthenticatedUser(request);
    if (!auth.ok) return authErrorResponse(auth);

    const { searchParams } = new URL(request.url);
    const regional = searchParams.get("regional") || searchParams.get("regional_id") || undefined;

    const data = await masterDataService.getProvinsiList(regional);
    return NextResponse.json({
      success: true,
      data
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Gagal memuat master Provinsi" },
      { status: 500 }
    );
  }
}

