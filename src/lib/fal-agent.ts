import { createFalClient, type AgentClient } from "@fal-ai/client";
import { ProviderConfigError } from "@/lib/agent-provider";

let cachedKey = "";
let cachedAgent: AgentClient | null = null;

/**
 * Returns true when running inside automated tests or when live fal SDK
 * initialization is explicitly blocked.
 */
export function isLiveFalDisabledForTest(): boolean {
  return (
    process.env.STUDIOFLOW_DISABLE_LIVE_FAL === "1" ||
    process.env.NODE_ENV === "test"
  );
}

/**
 * Lazily initializes and returns the server-side fal Agent SDK client.
 * Never exposes FAL_KEY to client code, blocks initialization in test mode,
 * and fails explicitly if FAL_KEY is unset.
 */
export function getFalAgent(): AgentClient {
  if (isLiveFalDisabledForTest()) {
    throw new ProviderConfigError(
      "Live fal.ai client initialization is disabled during automated tests."
    );
  }

  const apiKey = process.env.FAL_KEY?.trim();
  if (!apiKey) {
    throw new ProviderConfigError(
      "FAL_KEY is missing on the server. Add it to .env.local and restart the server."
    );
  }
  if (!cachedAgent || cachedKey !== apiKey) {
    cachedKey = apiKey;
    cachedAgent = createFalClient({ credentials: apiKey }).agent;
  }
  return cachedAgent;
}
