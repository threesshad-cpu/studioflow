import { NextRequest } from "next/server";
import { getProviderSelection, ProviderConfigError, type ProviderMode } from "@/lib/agent-provider";
import {
  isLiveAccessAuthConfigured,
  verifyRequestLiveSessionWithRevocation,
} from "@/lib/live-auth";
import {
  AUTHENTICATION_INTEGRATED,
  isDistributedRateLimiterConfigured,
} from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type HealthResponse = {
  configured: boolean;
  status: "configured" | "missing_key";
  message: string;
  provider: ProviderMode;
  isMock: boolean;
  mockAllowed: boolean;
  liveAccess: {
    serverLiveConfigured: boolean;
    passwordAuthConfigured: boolean;
    unlocked: boolean;
    expiresAt: number | null;
  };
  readiness: {
    distributedRateLimiterConfigured: boolean;
    authenticationIntegrated: boolean;
    liveAccessAuthConfigured: boolean;
    unauthenticatedBetaEnabled: boolean;
  };
  providerError?: string;
};

export async function GET(request: NextRequest) {
  let provider: ProviderMode = "mock";
  let mockAllowed = true;
  let providerError: string | undefined;

  try {
    const selection = getProviderSelection();
    provider = selection.mode;
    mockAllowed = selection.mockAllowed;
  } catch (error) {
    providerError =
      error instanceof ProviderConfigError
        ? error.message
        : "Invalid provider configuration.";
  }

  const hasFalKey = Boolean(process.env.FAL_KEY?.trim());
  const configured = provider === "mock" ? true : hasFalKey;
  const status: HealthResponse["status"] = configured ? "configured" : "missing_key";

  const passwordAuthConfigured = isLiveAccessAuthConfigured();
  const session =
    provider === "fal"
      ? await verifyRequestLiveSessionWithRevocation(request)
      : { valid: false as const, reason: "missing" as const };
  const unlocked = provider === "fal" && session.valid;

  const message =
    provider === "mock"
      ? "Demo Mode — Simulated Generation active (local demo assets only, zero external API calls)."
      : !hasFalKey
        ? "Live fal.ai Mode is selected, but FAL_KEY is missing on the server. Add it to .env.local and restart."
        : unlocked
          ? "Live fal.ai Mode unlocked for this authenticated session."
          : "Demo Mode active for public visitors; unlock Live Mode with access password.";

  const payload: HealthResponse = {
    configured,
    status,
    message,
    provider,
    isMock: provider === "mock",
    mockAllowed,
    liveAccess: {
      serverLiveConfigured: provider === "fal" && hasFalKey,
      passwordAuthConfigured,
      unlocked,
      expiresAt: unlocked && session.valid ? session.expiresAt : null,
    },
    readiness: {
      distributedRateLimiterConfigured: isDistributedRateLimiterConfigured(),
      authenticationIntegrated: AUTHENTICATION_INTEGRATED,
      liveAccessAuthConfigured: passwordAuthConfigured,
      unauthenticatedBetaEnabled: false,
    },
    ...(providerError ? { providerError } : {}),
  };

  return Response.json(payload, {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
