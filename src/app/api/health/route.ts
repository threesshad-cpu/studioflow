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

  const message =
    provider === "mock"
      ? "Demo Mode — Simulated Generation active (local demo assets only, zero external API calls)."
      : hasFalKey
        ? "Live fal.ai Mode enabled (FAL_KEY present on server; no generation executed yet)."
        : "Live fal.ai Mode is selected, but FAL_KEY is missing on the server. Add it to .env.local and restart.";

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
        provider === "mock" || process.env.STUDIOFLOW_ALLOW_UNAUTHENTICATED_BETA === "true",
    },
    ...(providerError ? { providerError } : {}),
  };

  return Response.json(payload, {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
