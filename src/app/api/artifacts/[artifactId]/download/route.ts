import { NextResponse } from "next/server";
import { downloadAuthorizedArtifactForOwner } from "@/lib/artifacts/download-service";
import {
  handleRunApiError,
  requireAuthenticatedRunOwner,
} from "@/lib/runs/api-helpers";
import { applySessionNoCacheHeaders } from "@/lib/session/demo-session";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function GET(
  request: Request,
  context: { params: Promise<{ artifactId: string }> }
) {
  try {
    const auth = await requireAuthenticatedRunOwner(request);
    if (!auth.ok) {
      return auth.response;
    }

    const { artifactId } = await context.params;
    const client = createServerSupabaseClient();
    const downloaded = await downloadAuthorizedArtifactForOwner(
      client,
      auth.ownerId,
      artifactId
    );

    const bodyBuffer = Buffer.from(downloaded.bytes);
    const encodedFilename = encodeURIComponent(downloaded.safeFilename);
    const headers = new Headers();
    applySessionNoCacheHeaders(headers);
    headers.set("Content-Type", downloaded.contentType);
    headers.set(
      "Content-Disposition",
      `attachment; filename="${downloaded.safeFilename}"; filename*=UTF-8''${encodedFilename}`
    );
    headers.set("Content-Length", String(bodyBuffer.byteLength));
    headers.set("X-Content-Type-Options", "nosniff");

    return new NextResponse(bodyBuffer, {
      status: 200,
      headers,
    });
  } catch (error) {
    return handleRunApiError(error);
  }
}
