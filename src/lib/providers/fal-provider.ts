import type { AgentClient, AgentRequest, AgentResponseView } from "@fal-ai/client";
import type {
  AgentProvider,
  AgentSnapshot,
  OperationProgress,
} from "@/lib/agent-provider";
import { sanitizeMessage } from "@/lib/fal-health";

export const FAL_AGENT_MODEL_LABEL = "fal-agent-sdk";

type AgentLike = Pick<AgentClient, "stream"> & {
  responses: Pick<AgentClient["responses"], "answer" | "stream"> & {
    retrieve?: AgentClient["responses"]["retrieve"];
  };
};

function extractOperations(snapshot: AgentResponseView): OperationProgress[] {
  if (!Array.isArray(snapshot.output)) return [];
  const operations: OperationProgress[] = [];

  for (const item of snapshot.output) {
    if (item && typeof item === "object" && item.type === "fal.operation") {
      operations.push({
        id: item.id,
        name: item.name,
        kind: item.kind,
        status: item.status,
        completed: item.progress?.completed,
        total: item.progress?.total,
        message: item.progress?.message,
      });
    }
  }

  return operations;
}

function normalizeAgentError(error: AgentResponseView["error"]): string | null {
  if (!error) return null;
  if (typeof error === "string") {
    return sanitizeMessage(error) ?? "The agent reported an error.";
  }
  if (typeof error === "object" && "message" in error && typeof error.message === "string") {
    return sanitizeMessage(error.message) ?? "The agent reported an error.";
  }
  return "The agent reported an error.";
}

export function toAgentSnapshot(
  snapshot: AgentResponseView,
  prompt?: string,
  fallbackConversation?: string
): AgentSnapshot {
  const artifacts = (snapshot.artifacts ?? []).map((artifact) => ({
    ...(artifact as unknown as Record<string, unknown>),
    is_mock: false,
    provider: "fal",
    ...(prompt ? { prompt } : {}),
  }));

  return {
    id: snapshot.id,
    status: snapshot.status,
    output_text: snapshot.output_text ?? "",
    artifacts,
    pending_inputs: (snapshot.pending_inputs ?? []) as unknown as Record<string, unknown>[],
    operations: extractOperations(snapshot),
    error: normalizeAgentError(snapshot.error),
    conversation_id: snapshot.fal?.conversation_id ?? fallbackConversation ?? null,
    phase: snapshot.fal?.phase ?? null,
    sequence_number: snapshot.fal?.sequence_number ?? null,
    provider: "fal",
    is_mock: false,
    model: FAL_AGENT_MODEL_LABEL,
    ...(prompt ? { prompt } : {}),
  };
}

async function defaultGetAgent(): Promise<AgentLike> {
  const { getFalAgent } = await import("@/lib/fal-agent");
  return getFalAgent();
}

export function createFalProvider(
  getAgent: () => Promise<AgentLike> = defaultGetAgent
): AgentProvider {
  return {
    mode: "fal",

    async *streamTurn({ input, conversation, aspectRatio, idempotencyKey, timeoutMs, signal }) {
      const agent = await getAgent();

      const request: AgentRequest = {
        input,
        ...(conversation ? { conversation } : {}),
        ...(aspectRatio && aspectRatio !== "auto"
          ? {
              fal: {
                generation_settings_overrides: {
                  preferences: {
                    aspect_ratio: aspectRatio,
                  },
                },
              },
            }
          : {}),
      };

      for await (const snapshot of agent.stream(request, {
        signal,
        ...(idempotencyKey ? { idempotencyKey } : {}),
        ...(typeof timeoutMs === "number" ? { timeoutMs } : {}),
      })) {
        yield toAgentSnapshot(snapshot, input, conversation);
      }
    },

    async *answerInput({ responseId, inputRequestId, answer, conversation, idempotencyKey, timeoutMs, signal }) {
      const agent = await getAgent();
      const accepted = await agent.responses.answer(
        responseId,
        {
          input_request_id: inputRequestId,
          answer,
        },
        {
          signal,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          ...(typeof timeoutMs === "number" ? { timeoutMs } : {}),
        }
      );
      if (accepted) {
        yield toAgentSnapshot(accepted, undefined, conversation);
      }

      if (
        !accepted ||
        (accepted.status !== "completed" &&
          accepted.status !== "failed" &&
          accepted.status !== "cancelled" &&
          accepted.status !== "incomplete")
      ) {
        for await (const snapshot of agent.responses.stream(responseId, {
          signal,
          ...(typeof timeoutMs === "number" ? { timeoutMs } : {}),
        })) {
          yield toAgentSnapshot(snapshot, undefined, conversation);
        }
      }
    },

    async retrieveResponse({ responseId, timeoutMs, signal }) {
      const agent = await getAgent();
      if (typeof agent.responses.retrieve !== "function") {
        throw new Error("Agent responses.retrieve is unavailable on the configured client.");
      }
      const view = await agent.responses.retrieve(responseId, {
        signal,
        ...(typeof timeoutMs === "number" ? { timeoutMs } : {}),
      });
      return toAgentSnapshot(view);
    },
  };
}
