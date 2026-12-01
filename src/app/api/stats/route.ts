import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireAuthenticatedUser } from "@/lib/auth-roles";
import { getDataStore } from "@/lib/data-store";

export async function GET(req: NextRequest) {
  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) return authErrorResponse(auth);

  const store = getDataStore();
  return NextResponse.json(store.getStats(), {
    headers: {
      "Cache-Control":
        "public, max-age=60, s-maxage=300, stale-while-revalidate=60"
    }
  });
}
