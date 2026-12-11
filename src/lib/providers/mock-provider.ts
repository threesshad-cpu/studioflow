import type { AgentAnswer } from "@fal-ai/client";
import type { AgentProvider, AgentSnapshot } from "@/lib/agent-provider";

type AssetKey =
  | "perfume"
  | "glasshouse"
  | "tokyo_video"
  | "horizon"
  | "sculpture"
  | "synthesis";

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
const mockResponseStore = new Map<string, AgentSnapshot>();

function saveMockSnapshot(snapshot: AgentSnapshot): AgentSnapshot {
  if (mockResponseStore.size > 100) {
    const oldestKey = mockResponseStore.keys().next().value;
    if (oldestKey) mockResponseStore.delete(oldestKey);
  }
  mockResponseStore.set(snapshot.id, snapshot);
  return snapshot;
}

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
  if (/(aurora|horizon|panda|forest|mountain|valley|water|pool|nature)/.test(lower)) {
    return "horizon";
  }
  if (/(sculpture|kinetic|obsidian|vessel|gallery)/.test(lower)) {
    return "sculpture";
  }
  if (/(crystal|prism|synthesis|energy|nebula|pavilion)/.test(lower)) {
    return "synthesis";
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
  if (assetKey === "horizon") {
    return {
      id: "mock_art_horizon",
      type: "fal.artifact",
      kind: "media",
      media_type: "image",
      is_mock: true,
      label: "Demo Sample — Simulated Generation",
      files: [
        {
          role: "primary",
          url: "/images/stages/inspect-chrono-horizon.jpg",
          mime_type: "image/jpeg",
        },
      ],
    };
  }
  if (assetKey === "sculpture") {
    return {
      id: "mock_art_sculpture",
      type: "fal.artifact",
      kind: "media",
      media_type: "image",
      is_mock: true,
      label: "Demo Sample — Simulated Generation",
      files: [
        {
          role: "primary",
          url: "/images/stages/inspect-nebula-sculpture.jpg",
          mime_type: "image/jpeg",
        },
      ],
    };
  }
  if (assetKey === "synthesis") {
    return {
      id: "mock_art_synthesis",
      type: "fal.artifact",
      kind: "media",
      media_type: "image",
      is_mock: true,
      label: "Demo Sample — Simulated Generation",
      files: [
        {
          role: "primary",
          url: "/images/stages/generate-synthesis.jpg",
          mime_type: "image/jpeg",
        },
      ],
    };
  }
  if (assetKey === "tokyo_video") {
    return {
      id: "mock_art_video",
      type: "fal.artifact",
      kind: "media",
      media_type: "video",
      is_mock: true,
      label: "Demo Sample — Simulated Generation",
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
      label: "Demo Sample — Simulated Generation",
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
  return {
    mode: "mock",

    async *streamTurn({ input, conversation, signal }) {
      const responseId = `mock_resp_${crypto.randomUUID().slice(0, 8)}`;
      const conversationId = conversation || `mock_conv_${crypto.randomUUID().slice(0, 8)}`;
      const previous = conversation ? conversationMemories.get(conversation) : undefined;

      if (/\[simulate-error\]/i.test(input)) {
        yield saveMockSnapshot({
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
        });
        await delay(300, signal);
        yield saveMockSnapshot({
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
        });
        return;
      }

      yield saveMockSnapshot({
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
      });

      await delay(300, signal);

      if (needsClarification(input, Boolean(conversation))) {
        pendingContexts.set(responseId, {
          prompt: input,
          conversationId,
          previousAssetKey: previous?.lastAssetKey,
        });
        const inputRequestId = `mock_req_${crypto.randomUUID().slice(0, 8)}`;

        yield saveMockSnapshot({
          id: responseId,
          status: "in_progress",
          output_text:
            "Demo Mode — Simulated Generation: I can shape that into a cinematic architectural image. Let's refine the visual direction:",
          artifacts: [],
          pending_inputs: [
            {
              id: inputRequestId,
              type: "fal.input_request",
              status: "pending",
              kind: "clarification",
              prompt: "Select your preferred creative direction for this simulated preview:",
              questions: [
                {
                  id: "q_mood",
                  text: "Mood & Atmosphere",
                  multiple: false,
                  allow_text: true,
                  options: [
                    {
                      id: "cinematic",
                      label: "Cinematic",
                      description: "Dramatic rim contrast & atmospheric depth",
                    },
                    {
                      id: "editorial",
                      label: "Calm Editorial",
                      description: "Soft architectural poise & balanced highlights",
                    },
                    {
                      id: "moody",
                      label: "Sapphire Night",
                      description: "Deep obsidian reflections & electric cyan",
                    },
                  ],
                },
                {
                  id: "q_lighting",
                  text: "Lighting & Style",
                  multiple: false,
                  allow_text: false,
                  options: [
                    {
                      id: "golden_hour",
                      label: "Golden Hour · Photorealistic",
                      description: "Warm twilight sky over clouds (Glasshouse demo)",
                    },
                    {
                      id: "studio_rim",
                      label: "Studio Rim · Photorealistic",
                      description: "Crisp dark-pedestal product lighting (Perfume demo)",
                    },
                  ],
                },
              ],
            },
          ],
          operations: [
            {
              id: "mock_op_1",
              name: "Understanding creative intent",
              kind: "planning",
              status: "completed",
              completed: 1,
              total: 6,
              message: "Waiting for visual direction clarification",
            },
          ],
          error: null,
          conversation_id: conversationId,
          phase: "waiting_for_input",
          sequence_number: 2,
          provider: "mock",
          is_mock: true,
        });
        return;
      }

      yield saveMockSnapshot({
        id: responseId,
        status: "in_progress",
        output_text:
          "Demo Mode — Simulated Generation: Preparing composition and simulating image generation…",
        artifacts: [],
        pending_inputs: [],
        operations: [
          {
            id: "mock_op_1",
            name: "Understanding creative intent",
            kind: "planning",
            status: "completed",
            completed: 1,
            total: 6,
          },
          {
            id: "mock_op_2",
            name: "Refining visual direction",
            kind: "planning",
            status: "completed",
            completed: 2,
            total: 6,
          },
          {
            id: "mock_op_3",
            name: "Preparing composition",
            kind: "planning",
            status: "completed",
            completed: 3,
            total: 6,
          },
          {
            id: "mock_op_4",
            name: "Simulating image generation",
            kind: "generation",
            status: "in_progress",
            completed: 4,
            total: 6,
            message: "Simulating asset synthesis locally (zero external API calls)",
          },
        ],
        error: null,
        conversation_id: conversationId,
        phase: "running",
        sequence_number: 2,
        provider: "mock",
        is_mock: true,
      });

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
        ? `Demo Mode — Simulated Generation\n\nFollow-up refinement (turn ${turnCount}) applied on top of "${previous.lastPrompt}": "${input}".\n\nSimulated local demo preview delivered — zero external AI API calls were made.`
        : `Demo Mode — Simulated Generation\n\nHere is a simulated local demo preview for: "${input}". Every output is clearly marked as a local demo asset with zero external AI calls.`;

      const finalSnapshot: AgentSnapshot = {
        id: responseId,
        status: "completed",
        output_text: responseText,
        artifacts: [artifact],
        pending_inputs: [],
        operations: [
          { id: "mock_op_1", name: "Understanding creative intent", kind: "planning", status: "completed", completed: 1, total: 6 },
          { id: "mock_op_2", name: "Refining visual direction", kind: "planning", status: "completed", completed: 2, total: 6 },
          { id: "mock_op_3", name: "Preparing composition", kind: "planning", status: "completed", completed: 3, total: 6 },
          { id: "mock_op_4", name: "Simulating image generation", kind: "generation", status: "completed", completed: 4, total: 6 },
          { id: "mock_op_5", name: "Creating demo output", kind: "generation", status: "completed", completed: 5, total: 6 },
          {
            id: "mock_op_6",
            name: "Preparing asset inspection",
            kind: "generation",
            status: "completed",
            completed: 6,
            total: 6,
            message: "Demo sample ready for inspection",
          },
        ],
        error: null,
        conversation_id: conversationId,
        phase: "finished",
        sequence_number: 3,
        provider: "mock",
        is_mock: true,
      };
      yield saveMockSnapshot(finalSnapshot);
    },

    async *answerInput({ responseId, answer, conversation, signal }) {
      const ctx = pendingContexts.get(responseId);
      pendingContexts.delete(responseId);
      const conversationId = ctx?.conversationId ?? conversation ?? `mock_conv_${responseId}`;
      const previous = conversationMemories.get(conversationId);
      const summary = formatAnswerSummary(answer);

      yield saveMockSnapshot({
        id: responseId,
        status: "in_progress",
        output_text: `Demo Mode — Simulated Generation: Direction received (${summary}). Preparing simulated demo output…`,
        artifacts: [],
        pending_inputs: [],
        operations: [
          { id: "mock_op_1", name: "Understanding creative intent", kind: "planning", status: "completed", completed: 1, total: 6 },
          { id: "mock_op_2", name: "Refining visual direction", kind: "planning", status: "completed", completed: 2, total: 6 },
          { id: "mock_op_3", name: "Preparing composition", kind: "planning", status: "completed", completed: 3, total: 6 },
          {
            id: "mock_op_4",
            name: "Simulating image generation",
            kind: "generation",
            status: "in_progress",
            completed: 4,
            total: 6,
            message: "Applying selected direction locally",
          },
        ],
        error: null,
        conversation_id: conversationId,
        phase: "running",
        sequence_number: 3,
        provider: "mock",
        is_mock: true,
      });

      await delay(400, signal);

      const assetKey: AssetKey = summary.includes("motion_video")
        ? "tokyo_video"
        : summary.includes("golden_hour") || summary.includes("editorial_image")
          ? "glasshouse"
          : summary.includes("studio_rim") || summary.includes("product_image")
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

      yield saveMockSnapshot({
        id: responseId,
        status: "completed",
        output_text: `Demo Mode — Simulated Generation\n\nDelivered simulated local demo output for "${ctx?.prompt ?? "your prompt"}" with direction: ${summary}. You can inspect the asset, download it, or send a follow-up prompt.`,
        artifacts: [artifact],
        pending_inputs: [],
        operations: [
          { id: "mock_op_1", name: "Understanding creative intent", kind: "planning", status: "completed", completed: 1, total: 6 },
          { id: "mock_op_2", name: "Refining visual direction", kind: "planning", status: "completed", completed: 2, total: 6 },
          { id: "mock_op_3", name: "Preparing composition", kind: "planning", status: "completed", completed: 3, total: 6 },
          { id: "mock_op_4", name: "Simulating image generation", kind: "generation", status: "completed", completed: 4, total: 6 },
          { id: "mock_op_5", name: "Creating demo output", kind: "generation", status: "completed", completed: 5, total: 6 },
          {
            id: "mock_op_6",
            name: "Preparing asset inspection",
            kind: "generation",
            status: "completed",
            completed: 6,
            total: 6,
            message: "Demo sample ready for inspection",
          },
        ],
        error: null,
        conversation_id: conversationId,
        phase: "finished",
        sequence_number: 4,
        provider: "mock",
        is_mock: true,
      });
    },

    async retrieveResponse({ responseId }) {
      return mockResponseStore.get(responseId) ?? null;
    },
  };
}
