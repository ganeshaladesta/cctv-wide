import { NextRequest } from "next/server";
import { handleAnalyticsStagingDelete } from "@/lib/analytics-handlers";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleAnalyticsStagingDelete(request, id);
}

