import { sanitizeMessage } from "@/lib/fal-health";

export type LogOperation = "streamTurn" | "answerInput" | "retrieveResponse" | "health" | "auth.unlock";
export type LogStatus = "ok" | "error" | "rate_limited" | "aborted" | "rejected";

export type StructuredLogEvent = {
  timestamp: string;
  requestId: string;
  operation: LogOperation;
  provider?: string;
  model?: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  status: LogStatus;
  httpStatus?: number;
  errorClass?: string;
  errorCode?: string;
  rateLimitEvent?: string;
};

/**
 * Emit a privacy-safe structured JSON log line.
 * Never logs FAL_KEY, Authorization headers, tokens, raw env vars, or user prompts.
 */
export function logServerEvent(event: StructuredLogEvent): void {
  const safeEvent: StructuredLogEvent = {
    timestamp: event.timestamp,
    requestId: event.requestId,
    operation: event.operation,
    provider: event.provider,
    model: event.model,
    startedAt: event.startedAt,
    completedAt: event.completedAt,
    durationMs: Math.max(0, Math.round(event.durationMs)),
    status: event.status,
    ...(typeof event.httpStatus === "number" ? { httpStatus: event.httpStatus } : {}),
    ...(event.errorClass ? { errorClass: sanitizeMessage(event.errorClass) } : {}),
    ...(event.errorCode ? { errorCode: sanitizeMessage(event.errorCode) } : {}),
    ...(event.rateLimitEvent ? { rateLimitEvent: sanitizeMessage(event.rateLimitEvent) } : {}),
  };

  if (safeEvent.status === "error" || safeEvent.status === "rate_limited") {
    console.warn(JSON.stringify(safeEvent));
  } else {
    console.info(JSON.stringify(safeEvent));
  }
}
