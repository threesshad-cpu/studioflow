import { createFalClient } from "@fal-ai/client";
import { buildSdkErrorResponse, type DiagnosticResponse } from "@/lib/fal-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const METHOD = "agent.conversations.list";

export async function GET() {
  const apiKey = process.env.FAL_KEY?.trim();

  if (!apiKey) {
    const payload: DiagnosticResponse = {
      status: "authentication_failed",
      reason: "invalid_or_revoked_key",
      message: "FAL_KEY is missing on the server.",
      method: METHOD,
    };
    return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
  }

  try {
    const client = createFalClient({ credentials: apiKey });
    await client.agent.conversations.list({ limit: 1, timeoutMs: 10_000 });

    const payload: DiagnosticResponse = {
      status: "verified",
      httpStatus: 200,
      message: "fal Agent API authentication and access verified.",
      method: METHOD,
    };
    return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const payload = buildSdkErrorResponse(error, METHOD);
    return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
  }
}
