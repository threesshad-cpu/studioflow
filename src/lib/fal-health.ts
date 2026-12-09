export type AgentHealthStatus = "verified" | "authentication_failed" | "unsupported" | "error";

export type ForbiddenReason =
  | "invalid_or_revoked_key"
  | "missing_permission"
  | "entitlement_required"
  | "unsupported_programmatic_api"
  | "other_forbidden";

export type DiagnosticResponse = {
  status: AgentHealthStatus;
  httpStatus?: number;
  errorCode?: string;
  reason?: ForbiddenReason;
  message: string;
  detail?: string;
  method: string;
  scope?: string;
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function sanitizeMessage(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/\b(Key|Bearer)\s+[A-Za-z0-9._:-]{16,}/gi, "$1 [REDACTED]")
    .replace(/\bfal_[A-Za-z0-9_:-]+/gi, "[REDACTED]")
    .replace(/\b[a-f0-9]{24,}:[a-f0-9]{24,}\b/gi, "[REDACTED]")
    .replace(/[\r\n]+/g, " ")
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > 220 ? `${cleaned.slice(0, 217)}...` : cleaned;
}

export function extractSdkErrorDetails(error: unknown): {
  httpStatus?: number;
  errorCode?: string;
  detail?: string;
} {
  const errObj = asRecord(error);
  const causeObj = asRecord(errObj?.cause);

  const httpStatus =
    typeof errObj?.status === "number"
      ? errObj.status
      : typeof causeObj?.status === "number"
        ? causeObj.status
        : undefined;

  const bodyObj = asRecord(errObj?.body) ?? asRecord(causeObj?.body);
  const bodyErrorObj = asRecord(bodyObj?.error);

  const errorCode =
    asNonEmptyString(bodyErrorObj?.code) ??
    asNonEmptyString(bodyObj?.code) ??
    asNonEmptyString(errObj?.code) ??
    asNonEmptyString(causeObj?.code);

  const rawMessage =
    asNonEmptyString(bodyErrorObj?.message) ??
    asNonEmptyString(bodyObj?.message) ??
    asNonEmptyString(bodyObj?.detail) ??
    (error instanceof Error ? asNonEmptyString(error.message) : undefined);

  return {
    httpStatus,
    errorCode: sanitizeMessage(errorCode),
    detail: sanitizeMessage(rawMessage),
  };
}

export function classifyForbiddenReason(errorCode?: string, detail?: string): ForbiddenReason {
  const combined = `${errorCode ?? ""} ${detail ?? ""}`.toLowerCase();

  if (/(invalid|revoked|expired|malformed).*key|key.*(invalid|revoked|expired)|unauthorized/.test(combined)) {
    return "invalid_or_revoked_key";
  }

  if (/(permission|scope|preset|role|not allowed|insufficient|missing.*access|access.*denied)/.test(combined)) {
    return "missing_permission";
  }

  if (/(entitlement|subscription|subscribe|plan|tier|billing|waitlist|beta|not enabled|upgrade|credit)/.test(combined)) {
    return "entitlement_required";
  }

  if (/(unsupported|not supported|programmatic|deprecated|disabled|unavailable)/.test(combined)) {
    return "unsupported_programmatic_api";
  }

  return "other_forbidden";
}

function forbiddenMessageForReason(reason: ForbiddenReason): string {
  switch (reason) {
    case "invalid_or_revoked_key":
      return "fal API rejected the key as invalid or revoked (HTTP 403).";
    case "missing_permission":
      return "FAL_KEY is missing the required permission (HTTP 403).";
    case "entitlement_required":
      return "Product entitlement or subscription is required for this account (HTTP 403).";
    case "unsupported_programmatic_api":
      return "Programmatic API access is not supported for this endpoint or account (HTTP 403).";
    case "other_forbidden":
      return "fal API denied access with HTTP 403 Forbidden.";
  }
}

export function buildSdkErrorResponse(
  error: unknown,
  method: string,
  scope?: string
): DiagnosticResponse {
  const { httpStatus, errorCode, detail } = extractSdkErrorDetails(error);

  if (httpStatus === 401) {
    return {
      status: "authentication_failed",
      httpStatus,
      ...(errorCode ? { errorCode } : {}),
      reason: "invalid_or_revoked_key",
      message: "fal API rejected the configured credentials as invalid or expired (HTTP 401).",
      ...(detail ? { detail } : {}),
      method,
      ...(scope ? { scope } : {}),
    };
  }

  if (httpStatus === 403) {
    const reason = classifyForbiddenReason(errorCode, detail);
    return {
      status: reason === "unsupported_programmatic_api" ? "unsupported" : "authentication_failed",
      httpStatus,
      ...(errorCode ? { errorCode } : {}),
      reason,
      message: forbiddenMessageForReason(reason),
      ...(detail ? { detail } : {}),
      method,
      ...(scope ? { scope } : {}),
    };
  }

  if (httpStatus === 404 || httpStatus === 405 || httpStatus === 501) {
    return {
      status: "unsupported",
      httpStatus,
      ...(errorCode ? { errorCode } : {}),
      message: `Diagnostic endpoint is not supported by the upstream API (HTTP ${httpStatus}).`,
      ...(detail ? { detail } : {}),
      method,
      ...(scope ? { scope } : {}),
    };
  }

  return {
    status: "error",
    ...(httpStatus ? { httpStatus } : {}),
    ...(errorCode ? { errorCode } : {}),
    message: httpStatus
      ? `fal API diagnostic failed (HTTP ${httpStatus}).`
      : "fal API diagnostic failed due to a network or timeout error.",
    ...(detail ? { detail } : {}),
    method,
    ...(scope ? { scope } : {}),
  };
}
