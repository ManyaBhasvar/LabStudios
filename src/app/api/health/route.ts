import { NextResponse } from "next/server";
import { checkInfrastructureHealth } from "@/lib/database/health";

export async function GET() {
  const health = await checkInfrastructureHealth();
  const statusCode = health.status === "healthy" ? 200 : 503;

  return NextResponse.json(
    {
      status: health.status,
      checks: {
        database: health.database,
        schema: health.schema,
      },
      checkedAt: health.checkedAt,
    },
    {
      status: statusCode,
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    }
  );
}
