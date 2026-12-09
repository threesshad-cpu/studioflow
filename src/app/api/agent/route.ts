import { NextRequest } from "next/server";
import { z } from "zod";
import { getAgentProvider, ProviderConfigError } from "@/lib/agent-provider";
import { extractSdkErrorDetails, sanitizeMessage } from "@/lib/fal-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const answerSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("answers"),
    answers: z.array(
      z.object({
        question_id: z.string().min(1),
        selected_option_ids: z.array(z.string()),
        text: z.string().max(1000).optional(),
      })
    ),
  }),
  z.object({
    kind: z.literal("approval"),
    decision: z.enum(["approve", "reject"]),
  }),
]);

const promptRequestSchema = z.object({
  input: z.string().trim().min(1).max(4000),
  conversation: z.string().optional(),
  aspectRatio: z.enum(["auto", "1:1", "16:9", "9:16"]).optional(),
  outputMode: z.enum(["auto", "image", "video"]).optional(),
});

const answerRequestSchema = z.object({
  responseId: z.string().trim().min(1),
  inputRequestId: z.string().trim().min(1),
  answer: answerSchema,
  conversation: z.string().optional(),
});

const requestSchema = z.union([promptRequestSchema, answerRequestSchema]);

function safeError(error: unknown): string {
  const { httpStatus, detail } = extractSdkErrorDetails(error);
  if (detail && httpStatus) return `HTTP ${httpStatus}: ${detail}`;
  if (detail) return detail;
  if (error instanceof Error) {
    return sanitizeMessage(error.message) ?? "The agent request failed. Please try again.";
  }
  return "The agent request failed. Please try again.";
}

export async function POST(request: NextRequest) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request." },
      { status: 400 }
    );
  }

  let provider;
  try {
    provider = await getAgentProvider();
  } catch (error) {
    const message =
      error instanceof ProviderConfigError
        ? error.message
        : "Agent provider configuration is invalid.";
    return Response.json({ error: message }, { status: 500 });
  }

  const payload = parsed.data;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      };

      try {
        const iterator =
          "input" in payload
            ? provider.streamTurn({
                input: payload.input,
                conversation: payload.conversation,
                aspectRatio: payload.aspectRatio,
                outputMode: payload.outputMode,
                signal: request.signal,
              })
            : provider.answerInput({
                responseId: payload.responseId,
                inputRequestId: payload.inputRequestId,
                answer: payload.answer,
                conversation: payload.conversation,
                signal: request.signal,
              });

        for await (const snapshot of iterator) {
          // Each update is a complete response snapshot, not a text delta.
          send("snapshot", snapshot);
        }
        send("done", { ok: true });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        send("failure", { error: safeError(error) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
