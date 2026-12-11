import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { getAgentProvider, ProviderConfigError } from "@/lib/agent-provider";
import {
  acquireAgentRateLimit,
  authorizeAgentRequest,
  SAFE_ID_PATTERN,
  safeAgentError,
} from "@/lib/agent-request-guard";
import { logServerEvent } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// 60s aligns with Vercel Hobby/Pro serverless limits without assuming 300s Fluid Compute.
export const maxDuration = 60;

const MAX_REQUEST_BYTES = 32 * 1024;
// 45s leaves 15s headroom under maxDuration=60 for cold starts, Redis cleanup, and failure frame flush.
const DEFAULT_REQUEST_TIMEOUT_MS = 45_000;
const MAX_REQUEST_TIMEOUT_MS = 55_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;

function isTimeoutException(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "TimeoutError") return true;
  const cause = (error as { cause?: unknown }).cause;
  return cause instanceof Error && cause.name === "TimeoutError";
}

function getRequestTimeoutMs(): number {
  const raw = Number(process.env.STUDIOFLOW_REQUEST_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw < 50 || raw > MAX_REQUEST_TIMEOUT_MS) {
    return DEFAULT_REQUEST_TIMEOUT_MS;
  }
  return Math.floor(raw);
}

function getHeartbeatIntervalMs(): number {
  const raw = Number(process.env.STUDIOFLOW_HEARTBEAT_INTERVAL_MS);
  if (!Number.isFinite(raw) || raw < 20 || raw > 30_000) {
    return DEFAULT_HEARTBEAT_INTERVAL_MS;
  }
  return Math.floor(raw);
}

const answerSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("answers"),
      answers: z
        .array(
          z
            .object({
              question_id: z.string().regex(SAFE_ID_PATTERN, "Invalid question_id."),
              selected_option_ids: z
                .array(z.string().regex(SAFE_ID_PATTERN, "Invalid option ID."))
                .max(20),
              text: z.string().max(1000).optional(),
            })
            .strict()
        )
        .min(1)
        .max(20),
    })
    .strict(),
  z
    .object({
      kind: z.literal("approval"),
      decision: z.enum(["approve", "reject"]),
    })
    .strict(),
]);

const promptRequestSchema = z
  .object({
    input: z.string().trim().min(1, "Prompt cannot be empty.").max(4000, "Prompt exceeds 4000 characters."),
    conversation: z.string().regex(SAFE_ID_PATTERN, "Invalid conversation identifier.").optional(),
    aspectRatio: z.enum(["auto", "1:1", "16:9", "9:16"]).optional(),
    outputMode: z.enum(["auto", "image", "video"]).optional(),
    requestedMode: z.enum(["mock", "fal"]).optional(),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/, "Invalid idempotencyKey.").optional(),
  })
  .strict();

const answerRequestSchema = z
  .object({
    responseId: z.string().trim().regex(SAFE_ID_PATTERN, "Invalid responseId."),
    inputRequestId: z.string().trim().regex(SAFE_ID_PATTERN, "Invalid inputRequestId."),
    answer: answerSchema,
    conversation: z.string().regex(SAFE_ID_PATTERN, "Invalid conversation identifier.").optional(),
    requestedMode: z.enum(["mock", "fal"]).optional(),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/, "Invalid idempotencyKey.").optional(),
  })
  .strict();

const requestSchema = z.union([promptRequestSchema, answerRequestSchema]);

export async function POST(request: NextRequest) {
  const requestId = crypto.randomUUID();
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return Response.json(
      { error: "Request payload exceeds the 32 KB limit." },
      { status: 413, headers: { "X-Request-Id": requestId } }
    );
  }

  let rawText = "";
  try {
    rawText = await request.text();
  } catch {
    return Response.json(
      { error: "Failed to read request body." },
      { status: 400, headers: { "X-Request-Id": requestId } }
    );
  }

  if (Buffer.byteLength(rawText, "utf8") > MAX_REQUEST_BYTES) {
    return Response.json(
      { error: "Request payload exceeds the 32 KB limit." },
      { status: 413, headers: { "X-Request-Id": requestId } }
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return Response.json(
      { error: "Request body must be valid JSON." },
      { status: 400, headers: { "X-Request-Id": requestId } }
    );
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request." },
      { status: 400, headers: { "X-Request-Id": requestId } }
    );
  }

  const payload = parsed.data;
  const operation = "input" in payload ? "streamTurn" : "answerInput";

  if ("outputMode" in payload && payload.outputMode === "video") {
    logServerEvent({
      timestamp: new Date().toISOString(),
      requestId,
      operation,
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: "rejected",
      httpStatus: 400,
      errorClass: "unsupported_output_mode",
    });
    return Response.json(
      { error: "Video generation is not available in Version 1." },
      { status: 400, headers: { "X-Request-Id": requestId } }
    );
  }

  const auth = await authorizeAgentRequest({
    request,
    requestedMode: payload.requestedMode,
    requestId,
    operation,
    startedAt,
    startedAtMs,
  });
  if (!auth.ok) return auth.response;
  const effectiveMode = auth.effectiveMode;

  const rateLimit = await acquireAgentRateLimit({
    request,
    effectiveMode,
    idempotencyKey: payload.idempotencyKey,
    requestId,
    operation,
    startedAt,
    startedAtMs,
  });
  if (!rateLimit.ok) return rateLimit.response;
  const { limiter, clientId, release: releaseLimit } = rateLimit;

  let provider;
  try {
    provider = await getAgentProvider(effectiveMode);
  } catch (error) {
    await releaseLimit().catch(() => {});
    const message =
      error instanceof ProviderConfigError
        ? error.message
        : "Agent provider configuration is invalid.";
    logServerEvent({
      timestamp: new Date().toISOString(),
      requestId,
      operation,
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: "error",
      httpStatus: 500,
      errorClass: "provider_config_error",
    });
    return Response.json(
      { error: message },
      { status: 500, headers: { "X-Request-Id": requestId } }
    );
  }

  const timeoutMs = getRequestTimeoutMs();
  const heartbeatMs = getHeartbeatIntervalMs();
  const requestController = new AbortController();
  let timedOut = false;
  let clientDisconnected = false;
  let streamClosed = false;
  let terminated = false;
  let heartbeatHandle: ReturnType<typeof setInterval> | null = null;
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

  const cleanupTimers = () => {
    if (heartbeatHandle) {
      clearInterval(heartbeatHandle);
      heartbeatHandle = null;
    }
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }
  };

  const onParentAbort = () => {
    if (!timedOut) clientDisconnected = true;
    cleanupTimers();
    requestController.abort(request.signal.reason);
  };

  if (request.signal.aborted) {
    clientDisconnected = true;
    requestController.abort(request.signal.reason);
  } else {
    request.signal.addEventListener("abort", onParentAbort, { once: true });
  }

  timeoutHandle = setTimeout(() => {
    timedOut = true;
    requestController.abort(new DOMException("Request timed out", "AbortError"));
  }, timeoutMs);

  const encoder = new TextEncoder();
  let lastModel: string | undefined;
  let lastResponseId: string | undefined;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const safeEnqueue = (rawChunk: string): boolean => {
        if (terminated || streamClosed || clientDisconnected) return false;
        try {
          controller.enqueue(encoder.encode(rawChunk));
          return true;
        } catch {
          streamClosed = true;
          return false;
        }
      };

      const send = (event: string, data: unknown): boolean => {
        return safeEnqueue(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      const safeClose = () => {
        if (streamClosed) return;
        streamClosed = true;
        try {
          controller.close();
        } catch {
          // Stream already closed
        }
      };

      heartbeatHandle = setInterval(() => {
        safeEnqueue(": keepalive\n\n");
      }, heartbeatMs);
      heartbeatHandle.unref?.();

      try {
        // Route owns the deadline via requestController.signal so SDK observation
        // does not race with an independent identical timeoutMs timer.
        const iterator =
          "input" in payload
            ? provider.streamTurn({
                input: payload.input,
                conversation: payload.conversation,
                aspectRatio: payload.aspectRatio,
                outputMode: payload.outputMode,
                idempotencyKey: payload.idempotencyKey,
                signal: requestController.signal,
              })
            : provider.answerInput({
                responseId: payload.responseId,
                inputRequestId: payload.inputRequestId,
                answer: payload.answer,
                conversation: payload.conversation,
                idempotencyKey: payload.idempotencyKey,
                signal: requestController.signal,
              });

        for await (const snapshot of iterator) {
          if (requestController.signal.aborted || clientDisconnected || streamClosed) break;
          if (snapshot.id) lastResponseId = snapshot.id;
          if (snapshot.model) lastModel = snapshot.model;
          // Each update is a complete response snapshot, not a text delta.
          send("snapshot", snapshot);
        }

        if (timedOut) {
          await releaseLimit().catch(() => {});
          send("failure", {
            error: "Generation stream timed out before completion. Checking for result…",
            code: "stream_timeout",
            recoverable: true,
            ...(lastResponseId ? { responseId: lastResponseId } : {}),
            requestId,
          });
          terminated = true;
          logServerEvent({
            timestamp: new Date().toISOString(),
            requestId,
            operation,
            provider: provider.mode,
            model: lastModel,
            startedAt,
            completedAt: new Date().toISOString(),
            durationMs: Date.now() - startedAtMs,
            status: "error",
            httpStatus: 504,
            errorClass: "ServerTimeout",
          });
        } else if (clientDisconnected || requestController.signal.aborted) {
          terminated = true;
          logServerEvent({
            timestamp: new Date().toISOString(),
            requestId,
            operation,
            provider: provider.mode,
            model: lastModel,
            startedAt,
            completedAt: new Date().toISOString(),
            durationMs: Date.now() - startedAtMs,
            status: "aborted",
          });
        } else {
          send("done", { ok: true, requestId });
          terminated = true;
          if (limiter) await limiter.recordSuccess(clientId).catch(() => {});
          logServerEvent({
            timestamp: new Date().toISOString(),
            requestId,
            operation,
            provider: provider.mode,
            model: lastModel,
            startedAt,
            completedAt: new Date().toISOString(),
            durationMs: Date.now() - startedAtMs,
            status: "ok",
            httpStatus: 200,
          });
        }
      } catch (error) {
        if (timedOut || (!clientDisconnected && isTimeoutException(error))) {
          await releaseLimit().catch(() => {});
          send("failure", {
            error: "Generation stream timed out before completion. Checking for result…",
            code: "stream_timeout",
            recoverable: true,
            ...(lastResponseId ? { responseId: lastResponseId } : {}),
            requestId,
          });
          terminated = true;
          logServerEvent({
            timestamp: new Date().toISOString(),
            requestId,
            operation,
            provider: provider.mode,
            model: lastModel,
            startedAt,
            completedAt: new Date().toISOString(),
            durationMs: Date.now() - startedAtMs,
            status: "error",
            httpStatus: 504,
            errorClass: "ServerTimeout",
          });
        } else if (
          clientDisconnected ||
          requestController.signal.aborted ||
          (error instanceof DOMException && error.name === "AbortError")
        ) {
          terminated = true;
          logServerEvent({
            timestamp: new Date().toISOString(),
            requestId,
            operation,
            provider: provider.mode,
            model: lastModel,
            startedAt,
            completedAt: new Date().toISOString(),
            durationMs: Date.now() - startedAtMs,
            status: "aborted",
          });
        } else {
          const safe = safeAgentError(error);
          if (limiter) await limiter.recordFailure(clientId).catch(() => {});
          logServerEvent({
            timestamp: new Date().toISOString(),
            requestId,
            operation,
            provider: provider.mode,
            model: lastModel,
            startedAt,
            completedAt: new Date().toISOString(),
            durationMs: Date.now() - startedAtMs,
            status: "error",
            httpStatus: safe.httpStatus ?? 500,
            errorClass: error instanceof Error ? error.name : "UnknownError",
            errorCode: safe.errorCode,
          });
          send("failure", { error: safe.message, requestId });
          terminated = true;
        }
      } finally {
        cleanupTimers();
        request.signal.removeEventListener("abort", onParentAbort);
        await releaseLimit().catch(() => {});
        safeClose();
      }
    },
    cancel() {
      clientDisconnected = true;
      streamClosed = true;
      cleanupTimers();
      requestController.abort(new DOMException("Client disconnected", "AbortError"));
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-cache, no-transform, must-revalidate",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
      "X-Request-Id": requestId,
    },
  });
}
