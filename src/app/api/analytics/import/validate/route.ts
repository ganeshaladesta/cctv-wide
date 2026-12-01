import { NextRequest } from "next/server";
import { handleAnalyticsValidatePost } from "@/lib/analytics-handlers";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  return handleAnalyticsValidatePost(request);
}

