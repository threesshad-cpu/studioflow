import { getProviderSelection, ProviderConfigError, type ProviderMode } from "@/lib/agent-provider";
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
  readiness: {
    distributedRateLimiterConfigured: boolean;
    authenticationIntegrated: boolean;
    unauthenticatedBetaEnabled: boolean;
  };
  providerError?: string;
};

export async function GET() {
  const configured = Boolean(process.env.FAL_KEY?.trim());
  const status: HealthResponse["status"] = configured ? "configured" : "missing_key";

  let provider: ProviderMode = process.env.NODE_ENV === "production" ? "fal" : "mock";
  let mockAllowed = process.env.NODE_ENV !== "production";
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

  const message =
    provider === "mock"
      ? "Development mock provider is active (local sample assets only, zero fal spend)."
      : configured
        ? "FAL_KEY is configured on the server for live fal Agent SDK orchestration."
        : "FAL_KEY is missing on the server. Add it to .env.local and restart the dev server.";

  const payload: HealthResponse = {
    configured,
    status,
    message,
    provider,
    isMock: provider === "mock",
    mockAllowed,
    readiness: {
      distributedRateLimiterConfigured: isDistributedRateLimiterConfigured(),
      authenticationIntegrated: AUTHENTICATION_INTEGRATED,
      unauthenticatedBetaEnabled:
        process.env.STUDIOFLOW_ALLOW_UNAUTHENTICATED_BETA === "true",
    },
    ...(providerError ? { providerError } : {}),
  };

  return Response.json(payload, {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
