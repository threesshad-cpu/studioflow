import { NextRequest } from "next/server";
import {
  getProviderSelection,
  ProviderConfigError,
  type ProviderMode,
} from "@/lib/agent-provider";
import { extractSdkErrorDetails, sanitizeMessage } from "@/lib/fal-health";
import {
  isLiveAccessAuthConfigured,
  verifyRequestLiveSessionWithRevocation,
} from "@/lib/live-auth";
import { logServerEvent, type LogOperation } from "@/lib/logger";
import {
  getRateLimiter,
  hashClientIdentifier,
  resolveTrustedClientIp,
  type RateLimiter,
} from "@/lib/rate-limit";

export const SAFE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export function safeAgentError(error: unknown): {
  message: string;
  httpStatus?: number;
  errorCode?: string;
} {
  const { httpStatus, errorCode, detail } = extractSdkErrorDetails(error);
  if (detail && httpStatus) {
    return { message: `HTTP ${httpStatus}: ${detail}`, httpStatus, errorCode };
  }
  if (detail) {
    return { message: detail, httpStatus, errorCode };
  }
  if (error instanceof Error) {
    return {
      message:
        sanitizeMessage(error.message) ?? "The agent request failed. Please try again.",
      httpStatus,
      errorCode,
    };
  }
  return { message: "The agent request failed. Please try again." };
}

export async function authorizeAgentRequest(params: {
  request: NextRequest | Request;
  requestedMode?: "mock" | "fal";
  requestId: string;
  operation: LogOperation;
  startedAt: string;
  startedAtMs: number;
}): Promise<{ ok: true; effectiveMode: ProviderMode } | { ok: false; response: Response }> {
  const { request, requestedMode, requestId, operation, startedAt, startedAtMs } = params;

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
    return {
      ok: false,
      response: Response.json(
        { error: message },
        { status: 500, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
      ),
    };
  }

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
    return {
      ok: false,
      response: Response.json(
        { error: "Live fal.ai Mode is disabled on this server." },
        { status: 403, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
      ),
    };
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
      return {
        ok: false,
        response: Response.json(
          {
            error:
              "Live generation is disabled because Live Mode access authentication is not configured on the server.",
          },
          { status: 503, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
        ),
      };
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
        return {
          ok: false,
          response: Response.json(
            {
              error:
                "Live generation is temporarily unavailable because session verification store (Upstash Redis) is not reachable.",
            },
            { status: 503, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
          ),
        };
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
      return {
        ok: false,
        response: Response.json(
          {
            error:
              session.reason === "expired" || session.reason === "revoked"
                ? "Your Live Mode session expired or was locked. Please unlock Live Mode again."
                : "Authentication required to use Live fal.ai Mode.",
          },
          { status: 401, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
        ),
      };
    }
  }

  return { ok: true, effectiveMode };
}

export async function acquireAgentRateLimit(params: {
  request: NextRequest | Request;
  effectiveMode: ProviderMode;
  idempotencyKey?: string;
  requestId: string;
  operation: LogOperation;
  startedAt: string;
  startedAtMs: number;
}): Promise<
  | { ok: true; limiter: RateLimiter | null; clientId: string; release: () => Promise<void> }
  | { ok: false; response: Response }
> {
  const { request, effectiveMode, idempotencyKey, requestId, operation, startedAt, startedAtMs } =
    params;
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
    return {
      ok: false,
      response: Response.json(
        {
          error:
            "Live generation is disabled in production until distributed rate limiting (Upstash Redis) is configured.",
        },
        { status: 503, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
      ),
    };
  }

  const clientId = hashClientIdentifier(resolveTrustedClientIp(request.headers));
  let release: () => Promise<void> = async () => {};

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
          provider: effectiveMode,
          startedAt,
          completedAt: new Date().toISOString(),
          durationMs: Date.now() - startedAtMs,
          status: "rate_limited",
          httpStatus: decision.status,
          rateLimitEvent: decision.reason,
        });
        return {
          ok: false,
          response: Response.json(
            { error: decision.message },
            {
              status: decision.status,
              headers: {
                "Cache-Control": "no-store",
                "X-Request-Id": requestId,
                "Retry-After": String(decision.retryAfterSeconds),
              },
            }
          ),
        };
      }
      release = decision.release;
    } catch {
      if (isProductionFal) {
        return {
          ok: false,
          response: Response.json(
            { error: "Rate limiter unavailable; failing closed to protect generation quota." },
            { status: 503, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
          ),
        };
      }
    }
  }

  return { ok: true, limiter, clientId, release };
}
