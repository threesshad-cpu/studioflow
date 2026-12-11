import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  getAgentProvider,
  getProviderSelection,
  ProviderConfigError,
  type ProviderMode,
} from "@/lib/agent-provider";
import { extractSdkErrorDetails, sanitizeMessage } from "@/lib/fal-health";
import {
  isLiveAccessAuthConfigured,
  verifyRequestLiveSessionWithRevocation,
} from "@/lib/live-auth";
import { logServerEvent } from "@/lib/logger";
import {
  getRateLimiter,
  hashClientIdentifier,
  resolveTrustedClientIp,
} from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 32 * 1024;
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
const SAFE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

function getRequestTimeoutMs(): number {
  const raw = Number(process.env.STUDIOFLOW_REQUEST_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw < 5_000 || raw > 300_000) {
    return DEFAULT_REQUEST_TIMEOUT_MS;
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

function safeError(error: unknown): { message: string; httpStatus?: number; errorCode?: string } {
  const { httpStatus, errorCode, detail } = extractSdkErrorDetails(error);
  if (detail && httpStatus) {
    return { message: `HTTP ${httpStatus}: ${detail}`, httpStatus, errorCode };
  }
  if (detail) {
    return { message: detail, httpStatus, errorCode };
  }
  if (error instanceof Error) {
    return {
      message: sanitizeMessage(error.message) ?? "The agent request failed. Please try again.",
      httpStatus,
      errorCode,
    };
  }
  return { message: "The agent request failed. Please try again." };
}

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

  let serverSelection;
  try {
    serverSelection = getProviderSelection();
  } catch (error) {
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

  const requestedMode = payload.requestedMode;
  if (serverSelection.mode === "mock" && requestedMode === "fal") {
    logServerEvent({
      timestamp: new Date().toISOString(),
      requestId,
      operation,
      provider: "mock",
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: "rejected",
      httpStatus: 403,
      errorClass: "live_mode_disabled",
    });
    return Response.json(
      { error: "Live fal.ai Mode is disabled on this server." },
      { status: 403, headers: { "X-Request-Id": requestId } }
    );
  }

  const effectiveMode: ProviderMode =
    requestedMode === "mock" ? "mock" : serverSelection.mode;

  if (effectiveMode === "fal") {
    if (!isLiveAccessAuthConfigured()) {
      logServerEvent({
        timestamp: new Date().toISOString(),
        requestId,
        operation,
        provider: "fal",
        startedAt,
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAtMs,
        status: "rejected",
        httpStatus: 503,
        errorClass: "live_auth_unconfigured",
      });
      return Response.json(
        {
          error:
            "Live generation is disabled because Live Mode access authentication is not configured on the server.",
        },
        { status: 503, headers: { "X-Request-Id": requestId } }
      );
    }

    const session = await verifyRequestLiveSessionWithRevocation(request);
    if (!session.valid) {
      if (session.reason === "revocation_unavailable") {
        logServerEvent({
          timestamp: new Date().toISOString(),
          requestId,
          operation,
          provider: "fal",
          startedAt,
          completedAt: new Date().toISOString(),
          durationMs: Date.now() - startedAtMs,
          status: "rejected",
          httpStatus: 503,
          errorClass: "session_revocation_unavailable",
        });
        return Response.json(
          {
            error:
              "Live generation is temporarily unavailable because session verification store (Upstash Redis) is not reachable.",
          },
          { status: 503, headers: { "X-Request-Id": requestId } }
        );
      }

      const errorClass =
        session.reason === "expired"
          ? "live_session_expired"
          : session.reason === "revoked"
            ? "live_session_revoked"
            : "unauthorized_live_access";
      logServerEvent({
        timestamp: new Date().toISOString(),
        requestId,
        operation,
        provider: "fal",
        startedAt,
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAtMs,
        status: "rejected",
        httpStatus: 401,
        errorClass,
      });
      return Response.json(
        {
          error:
            session.reason === "expired" || session.reason === "revoked"
              ? "Your Live Mode session expired or was locked. Please unlock Live Mode again."
              : "Authentication required to use Live fal.ai Mode.",
        },
        { status: 401, headers: { "X-Request-Id": requestId } }
      );
    }
  }

  const isProductionFal = process.env.NODE_ENV === "production" && effectiveMode === "fal";
  const limiter = getRateLimiter();
  if (isProductionFal && !limiter) {
    logServerEvent({
      timestamp: new Date().toISOString(),
      requestId,
      operation,
      provider: effectiveMode,
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: "rejected",
      httpStatus: 503,
      errorClass: "rate_limiter_unconfigured",
    });
    return Response.json(
      {
        error:
          "Live generation is disabled in production until distributed rate limiting (Upstash Redis) is configured.",
      },
      { status: 503, headers: { "X-Request-Id": requestId } }
    );
  }

  let provider;
  try {
    provider = await getAgentProvider(effectiveMode);
  } catch (error) {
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

  const clientId = hashClientIdentifier(resolveTrustedClientIp(request.headers));
  const idempotencyKey = payload.idempotencyKey;

  let releaseLimit: () => Promise<void> = async () => {};
  if (limiter) {
    try {
      const decision = await limiter.acquire({
        clientId,
        idempotencyKey,
        isProductionFal,
      });
      if (!decision.allowed) {
        logServerEvent({
          timestamp: new Date().toISOString(),
          requestId,
          operation,
          provider: provider.mode,
          startedAt,
          completedAt: new Date().toISOString(),
          durationMs: Date.now() - startedAtMs,
          status: "rate_limited",
          httpStatus: decision.status,
          rateLimitEvent: decision.reason,
        });
        return Response.json(
          { error: decision.message },
          {
            status: decision.status,
            headers: {
              "X-Request-Id": requestId,
              "Retry-After": String(decision.retryAfterSeconds),
            },
          }
        );
      }
      releaseLimit = decision.release;
    } catch {
      if (isProductionFal) {
        return Response.json(
          { error: "Rate limiter unavailable; failing closed to protect generation quota." },
          { status: 503, headers: { "X-Request-Id": requestId } }
        );
      }
    }
  }

  const timeoutMs = getRequestTimeoutMs();
  const requestController = new AbortController();
  const onParentAbort = () => requestController.abort(request.signal.reason);
  if (request.signal.aborted) {
    requestController.abort(request.signal.reason);
  } else {
    request.signal.addEventListener("abort", onParentAbort, { once: true });
  }
  const timeoutHandle = setTimeout(() => {
    requestController.abort(new DOMException("Request timed out", "AbortError"));
  }, timeoutMs);

  const encoder = new TextEncoder();
  let lastModel: string | undefined;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let terminated = false;
      const send = (event: string, data: unknown) => {
        if (terminated) return;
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
                idempotencyKey,
                timeoutMs,
                signal: requestController.signal,
              })
            : provider.answerInput({
                responseId: payload.responseId,
                inputRequestId: payload.inputRequestId,
                answer: payload.answer,
                conversation: payload.conversation,
                idempotencyKey,
                timeoutMs,
                signal: requestController.signal,
              });

        for await (const snapshot of iterator) {
          if (requestController.signal.aborted) break;
          if (snapshot.model) lastModel = snapshot.model;
          // Each update is a complete response snapshot, not a text delta.
          send("snapshot", snapshot);
        }

        if (!requestController.signal.aborted) {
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
        } else {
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
        }
      } catch (error) {
        const isAbort =
          requestController.signal.aborted ||
          (error instanceof DOMException && error.name === "AbortError");

        if (isAbort) {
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
          return;
        }

        const safe = safeError(error);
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
      } finally {
        clearTimeout(timeoutHandle);
        request.signal.removeEventListener("abort", onParentAbort);
        await releaseLimit().catch(() => {});
        try {
          controller.close();
        } catch {
          // Stream already closed
        }
      }
    },
    cancel() {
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
