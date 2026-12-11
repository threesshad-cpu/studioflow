import { NextRequest } from "next/server";
import { createFalClient } from "@fal-ai/client";
import { getProviderSelection, ProviderConfigError } from "@/lib/agent-provider";
import { isLiveFalDisabledForTest } from "@/lib/fal-agent";
import { buildSdkErrorResponse, type DiagnosticResponse } from "@/lib/fal-health";
import {
  isLiveAccessAuthConfigured,
  verifyRequestLiveSessionWithRevocation,
} from "@/lib/live-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const METHOD = "agent.conversations.list";

export async function GET(request: NextRequest) {
  try {
    const { mode } = getProviderSelection();
    if (mode === "mock") {
      return Response.json(
        {
          status: "demo_mode",
          message: "Demo Mode — Simulated Generation active. External fal Agent API calls are disabled.",
          method: "local.mock.agent",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }
  } catch (error) {
    const payload: DiagnosticResponse = {
      status: "error",
      message: error instanceof ProviderConfigError ? error.message : "Invalid provider configuration.",
      method: METHOD,
    };
    return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
  }

  if (!isLiveAccessAuthConfigured()) {
    return Response.json(
      {
        status: "error",
        message: "Live Mode access authentication is not configured on the server.",
        method: METHOD,
      } satisfies DiagnosticResponse,
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const session = await verifyRequestLiveSessionWithRevocation(request);
  if (!session.valid) {
    if (session.reason === "revocation_unavailable") {
      return Response.json(
        {
          status: "error",
          message: "Session verification store is unavailable.",
          method: METHOD,
        } satisfies DiagnosticResponse,
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }
    return Response.json(
      {
        status: "authentication_failed",
        reason: "missing_permission",
        message: "Unlock Live Mode with the access password to run fal Agent diagnostics.",
        method: METHOD,
      } satisfies DiagnosticResponse,
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (isLiveFalDisabledForTest()) {
    const payload: DiagnosticResponse = {
      status: "error",
      message: "Live fal.ai client calls are disabled during automated tests.",
      method: METHOD,
    };
    return Response.json(payload, { status: 503, headers: { "Cache-Control": "no-store" } });
  }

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
