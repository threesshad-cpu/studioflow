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
  retrieveResponse?(params: {
    responseId: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<AgentSnapshot | null>;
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

  // Mock / Demo Mode is ALWAYS the safe default unless STUDIOFLOW_PROVIDER=fal is explicitly set.
  if (!raw || raw === "mock") {
    return { mode: "mock", isProduction, mockAllowed: true };
  }

  if (raw === "fal") {
    return { mode: "fal", isProduction, mockAllowed: true };
  }

  throw new ProviderConfigError(
    `Unsupported STUDIOFLOW_PROVIDER "${raw}". Expected "mock" or "fal".`
  );
}

export async function getAgentProvider(requestedMode?: ProviderMode): Promise<AgentProvider> {
  const { mode } = getProviderSelection();
  const targetMode: ProviderMode = requestedMode ?? mode;

  if (targetMode === "mock") {
    const { createMockProvider } = await import("@/lib/providers/mock-provider");
    return createMockProvider();
  }

  if (mode !== "fal") {
    throw new ProviderConfigError("Live fal.ai Mode is disabled on this server.");
  }

  const { createFalProvider } = await import("@/lib/providers/fal-provider");
  return createFalProvider();
}
