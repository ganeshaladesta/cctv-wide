import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth-roles";
import { updateUserRoleByAdmin } from "@/lib/admin-users";

export const dynamic = "force-dynamic";

interface Params {
  params: Promise<{ userId: string }>;
}

export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireRole(["admin"], request);
  if (!auth.ok) return authErrorResponse(auth);

  const { userId } = await params;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Payload JSON tidak valid.", code: "INVALID_JSON" },
      { status: 400 }
    );
  }

  const result = await updateUserRoleByAdmin(auth.user, userId, {
    role: body.role as "admin" | "operator" | "viewer" | undefined,
    is_active: typeof body.is_active === "boolean" ? body.is_active : undefined
  });

  if (!result.ok) {
    return NextResponse.json(
      { success: false, error: result.error, code: result.code },
      { status: result.status }
    );
  }

  return NextResponse.json({ success: true, data: result.data });
}

