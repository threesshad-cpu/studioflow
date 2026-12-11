import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { getProviderSelection, ProviderConfigError } from "@/lib/agent-provider";
import {
  createLiveSessionToken,
  isLiveAccessAuthConfigured,
  serializeLiveSessionCookie,
  shouldUseSecureCookie,
  verifyAccessPassword,
} from "@/lib/live-auth";
import { logServerEvent } from "@/lib/logger";
import {
  getLoginRateLimiter,
  hashClientIdentifier,
  resolveTrustedClientIp,
} from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_AUTH_BODY_BYTES = 4 * 1024;

const unlockSchema = z
  .object({
    password: z
      .string()
      .min(1, "Enter the access password.")
      .max(256, "Password exceeds maximum length."),
  })
  .strict();

export async function POST(request: NextRequest) {
  const requestId = crypto.randomUUID();
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_AUTH_BODY_BYTES) {
    return Response.json(
      { error: "Request payload too large." },
      { status: 413, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  }

  let rawText = "";
  try {
    rawText = await request.text();
  } catch {
    return Response.json(
      { error: "Failed to read request body." },
      { status: 400, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  }

  if (Buffer.byteLength(rawText, "utf8") > MAX_AUTH_BODY_BYTES) {
    return Response.json(
      { error: "Request payload too large." },
      { status: 413, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return Response.json(
      { error: "Request body must be valid JSON." },
      { status: 400, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  }

  const parsed = unlockSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid unlock request." },
      { status: 400, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  }

  try {
    const selection = getProviderSelection();
    if (selection.mode !== "fal") {
      return Response.json(
        { error: "Live fal.ai Mode is disabled on this server (currently running in Mock Mode)." },
        { status: 403, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
      );
    }
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof ProviderConfigError
            ? error.message
            : "Invalid provider configuration.",
      },
      { status: 500, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  }

  if (!isLiveAccessAuthConfigured()) {
    logServerEvent({
      timestamp: new Date().toISOString(),
      requestId,
      operation: "auth.unlock",
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: "rejected",
      httpStatus: 503,
      errorClass: "live_auth_unconfigured",
    });
    return Response.json(
      { error: "Live Mode access authentication is not configured on this server." },
      { status: 503, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  }

  const isProduction = process.env.NODE_ENV === "production";
  const limiter = getLoginRateLimiter();
  if (isProduction && !limiter) {
    logServerEvent({
      timestamp: new Date().toISOString(),
      requestId,
      operation: "auth.unlock",
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: "rejected",
      httpStatus: 503,
      errorClass: "login_rate_limiter_unconfigured",
    });
    return Response.json(
      {
        error:
          "Live Mode login is disabled in production until distributed rate limiting (Upstash Redis) is configured.",
      },
      { status: 503, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  }

  const clientId = hashClientIdentifier(resolveTrustedClientIp(request.headers));
  if (limiter) {
    try {
      const decision = await limiter.checkAttempt(clientId);
      if (!decision.allowed) {
        logServerEvent({
          timestamp: new Date().toISOString(),
          requestId,
          operation: "auth.unlock",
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
              "Cache-Control": "no-store",
              "Retry-After": String(decision.retryAfterSeconds),
              "X-Request-Id": requestId,
            },
          }
        );
      }
    } catch {
      if (isProduction) {
        return Response.json(
          { error: "Login rate limiter unavailable; failing closed." },
          { status: 503, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
        );
      }
    }
  }

  if (!verifyAccessPassword(parsed.data.password)) {
    if (limiter) {
      await limiter.recordFailure(clientId).catch(() => {});
    }
    logServerEvent({
      timestamp: new Date().toISOString(),
      requestId,
      operation: "auth.unlock",
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: "rejected",
      httpStatus: 401,
      errorClass: "invalid_access_password",
    });
    return Response.json(
      { error: "Invalid access password." },
      { status: 401, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  }

  if (limiter) {
    await limiter.recordSuccess(clientId).catch(() => {});
  }

  const { token, expiresAt, maxAgeSeconds } = createLiveSessionToken();
  const cookieHeader = serializeLiveSessionCookie(
    token,
    maxAgeSeconds,
    shouldUseSecureCookie(request)
  );

  logServerEvent({
    timestamp: new Date().toISOString(),
    requestId,
    operation: "auth.unlock",
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAtMs,
    status: "ok",
    httpStatus: 200,
  });

  return Response.json(
    { unlocked: true, expiresAt },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": cookieHeader,
        "X-Request-Id": requestId,
      },
    }
  );
}
