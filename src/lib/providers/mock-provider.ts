import type { AgentAnswer } from "@fal-ai/client";
import type { AgentProvider, AgentSnapshot } from "@/lib/agent-provider";

type AssetKey = "perfume" | "glasshouse" | "tokyo_video";

type MockContext = {
  prompt: string;
  conversationId: string;
  previousAssetKey?: AssetKey;
};

type ConversationMemory = {
  lastPrompt: string;
  lastAssetKey: AssetKey;
  turnCount: number;
};

const pendingContexts = new Map<string, MockContext>();
const conversationMemories = new Map<string, ConversationMemory>();

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function resolveAssetKey(prompt: string, fallback: AssetKey = "perfume"): AssetKey {
  const lower = prompt.toLowerCase();
  if (/(video|drive|car|tokyo|motion|clip|film|animate|webm|mp4)/.test(lower)) {
    return "tokyo_video";
  }
  if (/(glasshouse|cloud|dreamy|editorial|landscape|architecture)/.test(lower)) {
    return "glasshouse";
  }
  if (/(perfume|bottle|cobalt|product|fragrance)/.test(lower)) {
    return "perfume";
  }
  return fallback;
}

function buildSampleArtifact(assetKey: AssetKey) {
  if (assetKey === "tokyo_video") {
    return {
      id: "mock_art_video",
      type: "fal.artifact",
      kind: "media",
      media_type: "video",
      is_mock: true,
      label: "Development Mock Sample — Not a real AI generation",
      files: [
        {
          role: "primary",
          url: "/samples/tokyo-drive.webm",
          mime_type: "video/webm",
          poster_url: "/samples/tokyo-drive-poster.svg",
        },
      ],
    };
  }
  if (assetKey === "glasshouse") {
    return {
      id: "mock_art_glasshouse",
      type: "fal.artifact",
      kind: "media",
      media_type: "image",
      is_mock: true,
      label: "Development Mock Sample — Not a real AI generation",
      files: [
        {
          role: "primary",
          url: "/samples/glasshouse-clouds.svg",
          mime_type: "image/svg+xml",
        },
      ],
    };
  }
  return {
    id: "mock_art_perfume",
    type: "fal.artifact",
    kind: "media",
    media_type: "image",
    is_mock: true,
    label: "Development Mock Sample — Not a real AI generation",
    files: [
      {
        role: "primary",
        url: "/samples/cobalt-perfume.svg",
        mime_type: "image/svg+xml",
      },
    ],
  };
}

function needsClarification(prompt: string, isContinuation: boolean): boolean {
  const trimmed = prompt.trim();
  if (/\b(clarify|clarification|ask me|questions?)\b/i.test(trimmed)) {
    return true;
  }
  if (isContinuation) return false;
  return trimmed.length < 28;
}

function formatAnswerSummary(answer: AgentAnswer): string {
  if (answer.kind === "approval") {
    return answer.decision === "approve" ? "Approved" : "Rejected";
  }
  const parts = answer.answers.map((item) => {
    const selected = item.selected_option_ids.join(", ");
    if (selected && item.text) return `${selected} (${item.text})`;
    return selected || item.text || "Default";
  });
  return parts.join(" · ");
}

export function createMockProvider(): AgentProvider {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Mock provider is strictly disabled in production.");
  }

  return {
    mode: "mock",

    async *streamTurn({ input, conversation, signal }) {
      const responseId = `mock_resp_${crypto.randomUUID().slice(0, 8)}`;
      const conversationId = conversation || `mock_conv_${crypto.randomUUID().slice(0, 8)}`;
      const previous = conversation ? conversationMemories.get(conversation) : undefined;

      if (/\[simulate-error\]/i.test(input)) {
        yield {
          id: responseId,
          status: "queued",
          output_text: "[Development Mock — Not a real AI generation] Queuing simulated request…",
          artifacts: [],
          pending_inputs: [],
          operations: [],
          error: null,
          conversation_id: conversationId,
          phase: "queued",
          sequence_number: 1,
          provider: "mock",
          is_mock: true,
        };
        await delay(300, signal);
        yield {
          id: responseId,
          status: "failed",
          output_text:
            "[Development Mock — Not a real AI generation] Simulated upstream failure triggered by `[simulate-error]`. No fal credits were used.",
          artifacts: [],
          pending_inputs: [],
          operations: [
            {
              id: "mock_op_err",
              name: "Simulated media generation",
              kind: "generation",
              status: "failed",
              message: "Simulated provider error for UI testing",
            },
          ],
          error: "Simulated provider error (development mock).",
          conversation_id: conversationId,
          phase: "finished",
          sequence_number: 2,
          provider: "mock",
          is_mock: true,
        };
        return;
      }

      yield {
        id: responseId,
        status: "queued",
        output_text: "[Development Mock — Not a real AI generation] Preparing creative plan…",
        artifacts: [],
        pending_inputs: [],
        operations: [
          {
            id: "mock_op_plan",
            name: "Analyze creative brief",
            kind: "planning",
            status: "queued",
            completed: 0,
            total: 2,
            message: "Queued in local development mock",
          },
        ],
        error: null,
        conversation_id: conversationId,
        phase: "queued",
        sequence_number: 1,
        provider: "mock",
        is_mock: true,
      };

      await delay(300, signal);

      if (needsClarification(input, Boolean(conversation))) {
        pendingContexts.set(responseId, {
          prompt: input,
          conversationId,
          previousAssetKey: previous?.lastAssetKey,
        });
        const inputRequestId = `mock_req_${crypto.randomUUID().slice(0, 8)}`;

        yield {
          id: responseId,
          status: "in_progress",
          output_text:
            "[Development Mock — Not a real AI generation] Before I select a local sample asset, please clarify your preferred direction:",
          artifacts: [],
          pending_inputs: [
            {
              id: inputRequestId,
              type: "fal.input_request",
              status: "pending",
              kind: "clarification",
              prompt: "Choose the creative format and mood for this mock run:",
              questions: [
                {
                  id: "q_format",
                  text: "Which output format would you like to preview?",
                  multiple: false,
                  allow_text: true,
                  options: [
                    {
                      id: "product_image",
                      label: "Product still (SVG)",
                      description: "Studio-lit cobalt perfume bottle sample",
                    },
                    {
                      id: "editorial_image",
                      label: "Editorial scene (SVG)",
                      description: "Dreamy glasshouse in the clouds sample",
                    },
                    {
                      id: "motion_video",
                      label: "Motion clip (WebM)",
                      description: "Local 2-second neon drive sample video",
                    },
                  ],
                },
              ],
            },
          ],
          operations: [
            {
              id: "mock_op_plan",
              name: "Analyze creative brief",
              kind: "planning",
              status: "completed",
              completed: 1,
              total: 2,
              message: "Waiting for clarification",
            },
          ],
          error: null,
          conversation_id: conversationId,
          phase: "waiting_for_input",
          sequence_number: 2,
          provider: "mock",
          is_mock: true,
        };
        return;
      }

      yield {
        id: responseId,
        status: "in_progress",
        output_text:
          "[Development Mock — Not a real AI generation] Simulating streaming generation…",
        artifacts: [],
        pending_inputs: [],
        operations: [
          {
            id: "mock_op_plan",
            name: "Analyze creative brief",
            kind: "planning",
            status: "completed",
            completed: 1,
            total: 2,
          },
          {
            id: "mock_op_render",
            name: "Load local sample asset",
            kind: "generation",
            status: "in_progress",
            completed: 1,
            total: 2,
            message: "Simulating asset synthesis (zero fal spend)",
          },
        ],
        error: null,
        conversation_id: conversationId,
        phase: "running",
        sequence_number: 2,
        provider: "mock",
        is_mock: true,
      };

      await delay(450, signal);

      const assetKey = resolveAssetKey(input, previous?.lastAssetKey ?? "perfume");
      const artifact = buildSampleArtifact(assetKey);
      const turnCount = (previous?.turnCount ?? 0) + 1;

      conversationMemories.set(conversationId, {
        lastPrompt: input,
        lastAssetKey: assetKey,
        turnCount,
      });

      const responseText = previous
        ? `[Development Mock — Not a real AI generation]\n\nFollow-up refinement (turn ${turnCount}) applied on top of "${previous.lastPrompt}": "${input}".\n\nNote: In development mock mode, static local sample assets are returned instead of re-rendering pixels. Switch STUDIOFLOW_PROVIDER=fal with an active fal Agent account for live AI edits.`
        : `[Development Mock — Not a real AI generation]\n\nHere is a local sample preview for: "${input}". Switch STUDIOFLOW_PROVIDER=fal with an active fal Agent account to run real generations.`;

      yield {
        id: responseId,
        status: "completed",
        output_text: responseText,
        artifacts: [artifact],
        pending_inputs: [],
        operations: [
          {
            id: "mock_op_plan",
            name: "Analyze creative brief",
            kind: "planning",
            status: "completed",
            completed: 2,
            total: 2,
          },
          {
            id: "mock_op_render",
            name: "Load local sample asset",
            kind: "generation",
            status: "completed",
            completed: 2,
            total: 2,
            message: "Local sample ready",
          },
        ],
        error: null,
        conversation_id: conversationId,
        phase: "finished",
        sequence_number: 3,
        provider: "mock",
        is_mock: true,
      };
    },

    async *answerInput({ responseId, answer, conversation, signal }) {
      const ctx = pendingContexts.get(responseId);
      pendingContexts.delete(responseId);
      const conversationId = ctx?.conversationId ?? conversation ?? `mock_conv_${responseId}`;
      const previous = conversationMemories.get(conversationId);
      const summary = formatAnswerSummary(answer);

      yield {
        id: responseId,
        status: "in_progress",
        output_text: `[Development Mock — Not a real AI generation] Direction received (${summary}). Loading local sample…`,
        artifacts: [],
        pending_inputs: [],
        operations: [
          {
            id: "mock_op_render",
            name: "Load local sample asset",
            kind: "generation",
            status: "in_progress",
            completed: 1,
            total: 2,
            message: "Applying selected direction",
          },
        ],
        error: null,
        conversation_id: conversationId,
        phase: "running",
        sequence_number: 3,
        provider: "mock",
        is_mock: true,
      };

      await delay(400, signal);

      const assetKey: AssetKey = summary.includes("motion_video")
        ? "tokyo_video"
        : summary.includes("editorial_image")
          ? "glasshouse"
          : summary.includes("product_image")
            ? "perfume"
            : resolveAssetKey(
                `${ctx?.prompt ?? ""} ${summary}`,
                ctx?.previousAssetKey ?? previous?.lastAssetKey ?? "perfume"
              );

      const artifact = buildSampleArtifact(assetKey);
      const turnCount = (previous?.turnCount ?? 0) + 1;

      conversationMemories.set(conversationId, {
        lastPrompt: `${ctx?.prompt ?? "Clarified request"} (${summary})`,
        lastAssetKey: assetKey,
        turnCount,
      });

      yield {
        id: responseId,
        status: "completed",
        output_text: `[Development Mock — Not a real AI generation]\n\nDelivered local sample preview for "${ctx?.prompt ?? "your prompt"}" with selection: ${summary}. You can send a follow-up message to test conversation continuation.`,
        artifacts: [artifact],
        pending_inputs: [],
        operations: [
          {
            id: "mock_op_render",
            name: "Load local sample asset",
            kind: "generation",
            status: "completed",
            completed: 2,
            total: 2,
            message: "Local sample ready",
          },
        ],
        error: null,
        conversation_id: conversationId,
        phase: "finished",
        sequence_number: 4,
        provider: "mock",
        is_mock: true,
      };
    },
  };
}
