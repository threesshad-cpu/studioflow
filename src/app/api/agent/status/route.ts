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
export const maxDuration = 30;

const querySchema = z
  .object({
    responseId: z.string().trim().regex(SAFE_ID_PATTERN, "Invalid responseId."),
    requestedMode: z.enum(["mock", "fal"]).optional(),
  })
  .strict();

const TERMINAL_STATUSES = new Set(["completed", "failed", "incomplete", "cancelled"]);

export async function GET(request: NextRequest) {
  const requestId = crypto.randomUUID();
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const operation = "retrieveResponse" as const;

  const url = new URL(request.url);
  const rawResponseId = url.searchParams.get("responseId") ?? "";
  const rawMode = url.searchParams.get("requestedMode") ?? undefined;

  const parsed = querySchema.safeParse({
    responseId: rawResponseId,
    ...(rawMode !== undefined ? { requestedMode: rawMode } : {}),
  });
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid recovery parameters." },
      { status: 400, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  }

  const { responseId, requestedMode } = parsed.data;

  const auth = await authorizeAgentRequest({
    request,
    requestedMode,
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
    requestId,
    operation,
    startedAt,
    startedAtMs,
  });
  if (!rateLimit.ok) return rateLimit.response;
  const { release: releaseLimit } = rateLimit;

  try {
    const provider = await getAgentProvider(effectiveMode);
    if (typeof provider.retrieveResponse !== "function") {
      return Response.json(
        { error: "Background response recovery is unavailable for this provider." },
        { status: 501, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
      );
    }

    const snapshot = await provider.retrieveResponse({
      responseId,
      timeoutMs: 20_000,
      signal: request.signal,
    });

    if (!snapshot) {
      return Response.json(
        { error: "Response not found." },
        { status: 404, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
      );
    }

    const terminal =
      TERMINAL_STATUSES.has(snapshot.status) || snapshot.phase === "waiting_for_input";

    logServerEvent({
      timestamp: new Date().toISOString(),
      requestId,
      operation,
      provider: provider.mode,
      model: snapshot.model,
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: "ok",
      httpStatus: 200,
    });

    return Response.json(
      { snapshot, terminal, requestId },
      { status: 200, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  } catch (error) {
    if (error instanceof ProviderConfigError) {
      return Response.json(
        { error: error.message },
        { status: 500, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
      );
    }
    const safe = safeAgentError(error);
    const status = safe.httpStatus && safe.httpStatus >= 400 ? safe.httpStatus : 502;
    logServerEvent({
      timestamp: new Date().toISOString(),
      requestId,
      operation,
      provider: effectiveMode,
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: "error",
      httpStatus: status,
      errorClass: error instanceof Error ? error.name : "UnknownError",
      errorCode: safe.errorCode,
    });
    return Response.json(
      { error: safe.message },
      { status, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  } finally {
    await releaseLimit().catch(() => {});
  }
}
