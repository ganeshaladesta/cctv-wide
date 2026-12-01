import { NextRequest } from "next/server";
import { handleAnalyticsPublicationActivatePost } from "@/lib/analytics-handlers";

export const dynamic = "force-dynamic";

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  return handleAnalyticsPublicationActivatePost(request, id);
}

