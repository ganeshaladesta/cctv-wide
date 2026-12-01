import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth-roles";
import { listUsersByAdmin, provisionUserByAdmin } from "@/lib/admin-users";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireRole(["admin"], request);
  if (!auth.ok) return authErrorResponse(auth);

  const result = await listUsersByAdmin(auth.user);
  if (!result.ok) {
    return NextResponse.json(
      { success: false, error: result.error, code: result.code },
      { status: result.status }
    );
  }

  return NextResponse.json({ success: true, data: result.data });
}

export async function POST(request: NextRequest) {
  const auth = await requireRole(["admin"], request);
  if (!auth.ok) return authErrorResponse(auth);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Payload JSON tidak valid.", code: "INVALID_JSON" },
      { status: 400 }
    );
  }

  const result = await provisionUserByAdmin(auth.user, {
    email: typeof body.email === "string" ? body.email : "",
    password: typeof body.password === "string" ? body.password : "",
    role: body.role as "admin" | "operator" | "viewer",
    name: typeof body.name === "string" ? body.name : undefined,
    agency: typeof body.agency === "string" ? body.agency : undefined
  });

  if (!result.ok) {
    return NextResponse.json(
      { success: false, error: result.error, code: result.code },
      { status: result.status }
    );
  }

  return NextResponse.json({ success: true, data: result.data }, { status: 201 });
}

