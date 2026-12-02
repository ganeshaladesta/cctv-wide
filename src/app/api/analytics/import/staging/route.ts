import { NextRequest } from "next/server";
import { handleAnalyticsStagingListGet } from "@/lib/analytics-handlers";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return handleAnalyticsStagingListGet(request);
}

