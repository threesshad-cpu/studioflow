import type { AgentAnswer } from "@fal-ai/client";

export type ProviderMode = "fal" | "mock";
export type AspectRatioInput = "auto" | "1:1" | "16:9" | "9:16";
export type OutputModeInput = "auto" | "image" | "video";

export type OperationProgress = {
  id: string;
  name: string;
  kind: string;
  status: string;
  completed?: number;
  total?: number;
  message?: string;
};

export type AgentSnapshot = {
  id: string;
  status: string;
  output_text: string;
  artifacts: Record<string, unknown>[];
  pending_inputs: Record<string, unknown>[];
  operations: OperationProgress[];
  error: unknown;
  conversation_id: string | null;
  phase: string | null;
  sequence_number: number | null;
  provider: ProviderMode;
  is_mock: boolean;
  model?: string;
  prompt?: string;
};

export interface AgentProvider {
  readonly mode: ProviderMode;
  streamTurn(params: {
    input: string;
    conversation?: string;
    aspectRatio?: AspectRatioInput;
    outputMode?: OutputModeInput;
    idempotencyKey?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): AsyncIterable<AgentSnapshot>;
  answerInput(params: {
    responseId: string;
    inputRequestId: string;
    answer: AgentAnswer;
    conversation?: string;
    idempotencyKey?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): AsyncIterable<AgentSnapshot>;
}

export class ProviderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderConfigError";
  }
}

export function getProviderSelection(): {
  mode: ProviderMode;
  isProduction: boolean;
  mockAllowed: boolean;
} {
  const isProduction = process.env.NODE_ENV === "production";
  const raw = process.env.STUDIOFLOW_PROVIDER?.trim().toLowerCase();

  if (isProduction) {
    if (raw === "mock") {
      throw new ProviderConfigError(
        "Mock provider cannot be enabled in production. Unset STUDIOFLOW_PROVIDER or set it to 'fal'."
      );
    }
    if (!raw || raw === "fal") {
      return { mode: "fal", isProduction, mockAllowed: false };
    }
    throw new ProviderConfigError(
      `Unsupported STUDIOFLOW_PROVIDER "${raw}". Expected "fal" in production.`
    );
  }

  // In development/test, default to "mock" for fresh zero-spend setups.
  if (!raw || raw === "mock") {
    return { mode: "mock", isProduction, mockAllowed: true };
  }

  if (raw === "fal") {
    return { mode: "fal", isProduction, mockAllowed: true };
  }

  throw new ProviderConfigError(
    `Unsupported STUDIOFLOW_PROVIDER "${raw}". Expected "mock" or "fal" (mock is development only).`
  );
}

export async function getAgentProvider(): Promise<AgentProvider> {
  const { mode } = getProviderSelection();

  if (mode === "mock") {
    const { createMockProvider } = await import("@/lib/providers/mock-provider");
    return createMockProvider();
  }

  const { createFalProvider } = await import("@/lib/providers/fal-provider");
  return createFalProvider();
}
