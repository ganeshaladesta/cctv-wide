import { NextRequest } from "next/server";
import { handleAnalyticsInfographicsGet } from "@/lib/analytics-handlers";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return handleAnalyticsInfographicsGet(request);
}

