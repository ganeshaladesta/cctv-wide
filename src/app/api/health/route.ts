import { NextRequest } from "next/server";
import { handleHealthGet } from "@/lib/health-handler";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return handleHealthGet(req);
}
