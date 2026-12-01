import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

async function clearSessionCookies(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (supabase) {
    await supabase.auth.signOut();
  }
  return request.cookies
    .getAll()
    .map((c) => c.name)
    .filter((name) => name.startsWith("sb-"));
}

export async function POST(request: NextRequest) {
  const sbCookies = await clearSessionCookies(request);
  const response = NextResponse.json({ success: true, redirectTo: "/login" });
  for (const name of sbCookies) {
    response.cookies.set(name, "", { maxAge: 0, path: "/" });
  }
  return response;
}
