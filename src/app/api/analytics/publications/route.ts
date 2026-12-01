import { NextRequest } from "next/server";
import { handleAnalyticsPublicationsGet } from "@/lib/analytics-handlers";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return handleAnalyticsPublicationsGet(request);
}

