import {
  collectMediaUrls,
  getArtifactAssetId,
  type Artifact,
  type AssetEntry,
  type HealthState,
  type Message,
  type RuntimeProvider,
  type SessionRecord,
  type Snapshot,
} from "@/types/studio";

export type LiveAccessState = {
  serverLiveConfigured: boolean;
  passwordAuthConfigured: boolean;
  unlocked: boolean;
  expiresAt: number | null;
};

export type HealthCheckResult = {
  runtimeProvider: RuntimeProvider;
  serverProvider: RuntimeProvider;
  healthStatus: HealthState;
  healthMessage: string;
  liveAccess: LiveAccessState;
};

const EMPTY_LIVE_ACCESS: LiveAccessState = {
  serverLiveConfigured: false,
  passwordAuthConfigured: false,
  unlocked: false,
  expiresAt: null,
};

export function parseHealthPayload(data: unknown): HealthCheckResult {
  if (!data || typeof data !== "object") {
    return {
      runtimeProvider: "unknown",
      serverProvider: "unknown",
      healthStatus: "error",
      healthMessage: "Provider status unavailable",
      liveAccess: EMPTY_LIVE_ACCESS,
    };
  }

  const obj = data as {
    configured?: unknown;
    status?: unknown;
    message?: unknown;
    provider?: unknown;
    isMock?: unknown;
    providerError?: unknown;
    liveAccess?: unknown;
  };

  if (typeof obj.providerError === "string" && obj.providerError.trim()) {
    return {
      runtimeProvider: "unknown",
      serverProvider: "unknown",
      healthStatus: "error",
      healthMessage: obj.providerError,
      liveAccess: EMPTY_LIVE_ACCESS,
    };
  }

  let serverProvider: RuntimeProvider = "unknown";
  if (obj.provider === "mock" || obj.isMock === true) {
    serverProvider = "mock";
  } else if (obj.provider === "fal" && obj.isMock === false) {
    serverProvider = "fal";
  }

  const hasLiveAccessObj = Boolean(obj.liveAccess && typeof obj.liveAccess === "object");
  const rawAccess = hasLiveAccessObj ? (obj.liveAccess as Record<string, unknown>) : null;
  const liveAccess: LiveAccessState = rawAccess
    ? {
        serverLiveConfigured: rawAccess.serverLiveConfigured === true,
        passwordAuthConfigured: rawAccess.passwordAuthConfigured === true,
        unlocked: serverProvider === "fal" && rawAccess.unlocked === true,
        expiresAt:
          typeof rawAccess.expiresAt === "number" && Number.isFinite(rawAccess.expiresAt)
            ? rawAccess.expiresAt
            : null,
      }
    : EMPTY_LIVE_ACCESS;

  // Never silently upgrade public visitors to Live Mode when liveAccess is reported locked.
  const runtimeProvider: RuntimeProvider =
    serverProvider === "fal" && hasLiveAccessObj
      ? liveAccess.unlocked
        ? "fal"
        : "mock"
      : serverProvider;

  let healthStatus: HealthState = "error";
  if (obj.status === "configured" || obj.configured === true) {
    healthStatus = "configured";
  } else if (obj.status === "missing_key" || obj.configured === false) {
    healthStatus = "missing_key";
  }

  const healthMessage =
    typeof obj.message === "string" && obj.message.trim()
      ? obj.message
      : runtimeProvider === "fal"
        ? "Live fal provider active."
        : runtimeProvider === "mock"
          ? "Development mock provider active."
          : "Provider status unavailable.";

  return { runtimeProvider, serverProvider, healthStatus, healthMessage, liveAccess };
}

export function normalizeSnapshot(raw: unknown): Snapshot {
  if (!raw || typeof raw !== "object") return {};
  const s = raw as Record<string, unknown>;

  const provider: "fal" | "mock" | undefined =
    s.provider === "fal" || s.provider === "mock" ? s.provider : undefined;

  const is_mock: boolean | undefined =
    typeof s.is_mock === "boolean"
      ? s.is_mock
      : typeof s.isMock === "boolean"
        ? s.isMock
        : provider === "mock"
          ? true
          : provider === "fal"
            ? false
            : undefined;

  return {
    id: typeof s.id === "string" ? s.id : undefined,
    status: typeof s.status === "string" ? s.status : undefined,
    output_text: typeof s.output_text === "string" ? s.output_text : undefined,
    artifacts: Array.isArray(s.artifacts) ? (s.artifacts as Artifact[]) : undefined,
    pending_inputs: Array.isArray(s.pending_inputs)
      ? (s.pending_inputs as Snapshot["pending_inputs"])
      : undefined,
    operations: Array.isArray(s.operations)
      ? (s.operations as Snapshot["operations"])
      : undefined,
    error: s.error,
    conversation_id:
      typeof s.conversation_id === "string" || s.conversation_id === null
        ? s.conversation_id
        : undefined,
    phase: typeof s.phase === "string" || s.phase === null ? s.phase : undefined,
    provider,
    is_mock,
    model: typeof s.model === "string" ? s.model : undefined,
    prompt: typeof s.prompt === "string" ? s.prompt : undefined,
  };
}

export function applySnapshotToMessages(
  current: Message[],
  assistantId: string,
  rawSnapshot: unknown
): { messages: Message[]; conversationId?: string; errorText?: string } {
  const snapshot = normalizeSnapshot(rawSnapshot);

  const rawErrorText = snapshot.error
    ? typeof snapshot.error === "string"
      ? snapshot.error
      : "The agent reported an error."
    : undefined;

  const waitingForInput = snapshot.phase === "waiting_for_input";
  const isFailureStatus =
    snapshot.status === "failed" ||
    snapshot.status === "incomplete" ||
    snapshot.status === "cancelled";
  const isTerminal = snapshot.status === "completed" || isFailureStatus;

  const errorText =
    rawErrorText ??
    (isFailureStatus
      ? `The agent run ended with status "${snapshot.status}". Please try again.`
      : undefined);

  const messages = current.map((message) => {
    if (message.id !== assistantId) return message;
    const nextProvider = snapshot.provider ?? message.provider;
    const nextIsMock =
      typeof snapshot.is_mock === "boolean"
        ? snapshot.is_mock
        : nextProvider === "mock"
          ? true
          : nextProvider === "fal"
            ? false
            : message.isMock;

    return {
      ...message,
      responseId: snapshot.id ?? message.responseId,
      text: snapshot.output_text || message.text,
      status: snapshot.status || snapshot.phase || "in_progress",
      phase: snapshot.phase ?? message.phase,
      artifacts: snapshot.artifacts ?? message.artifacts ?? [],
      operations: snapshot.operations ?? message.operations ?? [],
      pendingInputs: snapshot.pending_inputs ?? [],
      pending: !isTerminal && !waitingForInput,
      isMock: nextIsMock,
      provider: nextProvider,
      model: snapshot.model ?? message.model,
      prompt: snapshot.prompt ?? message.prompt,
      errorText,
    };
  });

  return {
    messages,
    conversationId: snapshot.conversation_id ?? undefined,
    errorText,
  };
}

export function resolveArtifactAssets(
  message: Message,
  artifact: Artifact,
  index: number
): AssetEntry[] {
  const rec = artifact as {
    is_mock?: unknown;
    isMock?: unknown;
    provider?: unknown;
    model?: unknown;
    prompt?: unknown;
  };

  const explicitProvider =
    rec.provider === "fal" || rec.provider === "mock" ? rec.provider : message.provider;

  const explicitIsMock =
    typeof rec.is_mock === "boolean"
      ? rec.is_mock
      : typeof rec.isMock === "boolean"
        ? rec.isMock
        : typeof message.isMock === "boolean"
          ? message.isMock
          : undefined;

  const artifactModel =
    typeof rec.model === "string" ? rec.model : message.model;
  const artifactPrompt =
    typeof rec.prompt === "string" ? rec.prompt : message.prompt;

  return collectMediaUrls(artifact).map((media) => {
    const inferredMock =
      explicitIsMock !== undefined
        ? explicitIsMock
        : explicitProvider === "mock"
          ? true
          : explicitProvider === "fal"
            ? false
            : media.url.startsWith("/samples/");

    const resolvedProvider: "fal" | "mock" | undefined =
      explicitProvider ?? (inferredMock ? "mock" : "fal");

    return {
      id: getArtifactAssetId(artifact, message.id, index, media.url),
      messageId: message.id,
      media,
      isMock: inferredMock,
      provider: resolvedProvider,
      model: artifactModel,
      prompt: artifactPrompt,
    };
  });
}

export function extractSessionAssets(messages: Message[]): AssetEntry[] {
  const items: AssetEntry[] = [];
  for (const msg of messages) {
    if (!msg.artifacts || msg.artifacts.length === 0) continue;
    msg.artifacts.forEach((artifact, index) => {
      items.push(...resolveArtifactAssets(msg, artifact, index));
    });
  }
  return items;
}

export const SESSION_SCHEMA_VERSION = 1;

export function markStreamIncomplete(
  current: Message[],
  assistantId: string,
  reason = "Stream ended unexpectedly before completion. Please try again."
): Message[] {
  return current.map((message) =>
    message.id === assistantId
      ? {
          ...message,
          pending: false,
          status:
            message.status === "failed" || message.status === "cancelled"
              ? message.status
              : "incomplete",
          errorText: message.errorText ?? reason,
        }
      : message
  );
}
export const MAX_STORED_SESSIONS = 15;
export const MAX_MESSAGES_PER_SESSION = 60;

type VersionedSessionEnvelope = {
  version: number;
  sessions: SessionRecord[];
};

function sanitizeSessionList(items: unknown[]): SessionRecord[] {
  return items
    .filter(
      (item): item is SessionRecord =>
        Boolean(item && typeof item === "object" && typeof (item as SessionRecord).id === "string")
    )
    .slice(0, MAX_STORED_SESSIONS)
    .map((session) => ({
      ...session,
      title: typeof session.title === "string" && session.title.trim() ? session.title : "Untitled creation",
      updatedAt: typeof session.updatedAt === "number" ? session.updatedAt : Date.now(),
      messages: Array.isArray(session.messages)
        ? session.messages
            .filter((m): m is Message => Boolean(m && typeof m === "object" && typeof m.id === "string"))
            .slice(-MAX_MESSAGES_PER_SESSION)
            .map((m) => ({ ...m, pending: false }))
        : [],
    }));
}

export function serializeSessions(sessions: SessionRecord[]): string {
  const payload: VersionedSessionEnvelope = {
    version: SESSION_SCHEMA_VERSION,
    sessions: sanitizeSessionList(sessions),
  };
  return JSON.stringify(payload);
}

export function saveSessionsToStorage(
  storage: Pick<Storage, "setItem">,
  key: string,
  sessions: SessionRecord[]
): { saved: boolean; trimmed: boolean } {
  const candidates = [
    sessions.slice(0, MAX_STORED_SESSIONS),
    sessions.slice(0, 5),
    sessions.slice(0, 1),
  ];

  for (let i = 0; i < candidates.length; i++) {
    try {
      storage.setItem(key, serializeSessions(candidates[i]));
      return { saved: true, trimmed: i > 0 };
    } catch {
      // Retry with smaller bounded slice if storage quota is exceeded
    }
  }

  return { saved: false, trimmed: false };
}

export function deserializeSessions(raw: string | null): SessionRecord[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      // Migrate legacy v0 unversioned session arrays safely
      return sanitizeSessionList(parsed);
    }
    if (
      parsed &&
      typeof parsed === "object" &&
      "sessions" in parsed &&
      Array.isArray((parsed as VersionedSessionEnvelope).sessions)
    ) {
      return sanitizeSessionList((parsed as VersionedSessionEnvelope).sessions);
    }
    return [];
  } catch {
    return [];
  }
}

export function inferAssetFilename(url: string, fallbackName = "studioflow-asset.jpg"): string {
  try {
    const clean = url.split("?")[0]?.split("#")[0] ?? "";
    const last = clean.split("/").pop()?.trim();
    if (last && /\.[a-z0-9]{2,5}$/i.test(last)) return last;
  } catch {
    // ignore URL parse error
  }
  return fallbackName;
}

export async function downloadMediaAsset(
  url: string,
  fallbackName?: string
): Promise<{ ok: boolean; mode: "blob" | "opened" | "error"; message?: string }> {
  if (!url || typeof document === "undefined") {
    return { ok: false, mode: "error", message: "No asset URL available." };
  }

  const filename = inferAssetFilename(url, fallbackName);
  const triggerAnchor = (href: string) => {
    const link = document.createElement("a");
    link.href = href;
    link.download = filename;
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (url.startsWith("/") || url.startsWith("data:") || url.startsWith("blob:")) {
    triggerAnchor(url);
    return { ok: true, mode: "blob" };
  }

  try {
    const res = await fetch(url, { mode: "cors" });
    if (!res.ok) {
      return {
        ok: false,
        mode: "error",
        message: `Asset download failed (HTTP ${res.status}). The remote URL may have expired.`,
      };
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    triggerAnchor(objectUrl);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    return { ok: true, mode: "blob" };
  } catch {
    // Cross-origin CDN may disallow CORS fetch; open in a new tab as a safe fallback.
    window.open(url, "_blank", "noopener,noreferrer");
    return {
      ok: true,
      mode: "opened",
      message: "Opened asset in a new tab because direct cross-origin download was blocked.",
    };
  }
}

export const RECOVERY_MAX_ATTEMPTS = 12;
export const RECOVERY_POLL_INTERVAL_MS = 4000;
export const FINAL_RECOVERY_FAILURE_MESSAGE =
  "Unable to recover the generation. Your prompt has been saved — you can retry.";

export function getProgressiveRecoveryDelayMs(attemptIndex: number): number {
  if (attemptIndex <= 4) return RECOVERY_POLL_INTERVAL_MS;
  if (attemptIndex <= 8) return 8000;
  return 12000;
}

export type RecoveryPollOutcome =
  | { status: "aborted" }
  | { status: "terminal"; snapshot: Record<string, unknown>; snapshotStatus: string }
  | { status: "unauthorized"; message: string }
  | { status: "rate_limited"; message: string }
  | { status: "incomplete"; message: string };

function defaultWaitWithSignal(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function pollRecoveredResponse(options: {
  responseId: string;
  requestedMode: "mock" | "fal";
  signal?: AbortSignal;
  maxAttempts?: number;
  pollIntervalMs?: number;
  getPollDelayMs?: (attemptIndex: number) => number;
  fetchFn?: typeof fetch;
  waitFn?: (ms: number, signal?: AbortSignal) => Promise<boolean>;
  onSnapshot?: (snapshot: Record<string, unknown>) => void;
}): Promise<RecoveryPollOutcome> {
  const {
    responseId,
    requestedMode,
    signal,
    maxAttempts = RECOVERY_MAX_ATTEMPTS,
    pollIntervalMs = RECOVERY_POLL_INTERVAL_MS,
    getPollDelayMs,
    fetchFn = fetch,
    waitFn = defaultWaitWithSignal,
    onSnapshot,
  } = options;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (signal?.aborted) {
      return { status: "aborted" };
    }
    if (attempt > 0) {
      const delayMs = getPollDelayMs ? getPollDelayMs(attempt) : pollIntervalMs;
      const waited = await waitFn(delayMs, signal);
      if (!waited || signal?.aborted) {
        return { status: "aborted" };
      }
    }

    const query = new URLSearchParams({
      responseId,
      requestedMode,
    });

    let statusRes: Response;
    try {
      statusRes = await fetchFn(`/api/agent/status?${query.toString()}`, {
        method: "GET",
        signal,
      });
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
        return { status: "aborted" };
      }
      if (attempt + 1 < maxAttempts) {
        continue;
      }
      return { status: "incomplete", message: FINAL_RECOVERY_FAILURE_MESSAGE };
    }

    const payload = (await statusRes.json().catch(() => ({}))) as {
      snapshot?: Record<string, unknown>;
      terminal?: boolean;
      error?: string;
    };

    if (statusRes.status === 401) {
      return {
        status: "unauthorized",
        message:
          (typeof payload.error === "string" && payload.error.trim() ? payload.error : null) ||
          "Live Mode session expired or unauthorized. Enter password to unlock.",
      };
    }

    if (statusRes.status === 429) {
      return {
        status: "rate_limited",
        message:
          (typeof payload.error === "string" && payload.error.trim() ? payload.error : null) ||
          "Rate limit reached while checking status. Your prompt has been saved — please wait a moment and retry.",
      };
    }

    if (statusRes.status >= 500 && attempt + 1 < maxAttempts) {
      continue;
    }

    if (!statusRes.ok || !payload.snapshot) {
      return {
        status: "incomplete",
        message:
          (typeof payload.error === "string" && payload.error.trim() ? payload.error : null) ||
          FINAL_RECOVERY_FAILURE_MESSAGE,
      };
    }

    const snapshot = payload.snapshot;
    onSnapshot?.(snapshot);

    const snapshotStatus = typeof snapshot.status === "string" ? snapshot.status : "";
    const isTerminalSnapshot =
      Boolean(payload.terminal) ||
      snapshot.phase === "waiting_for_input" ||
      snapshotStatus === "completed" ||
      snapshotStatus === "failed" ||
      snapshotStatus === "incomplete" ||
      snapshotStatus === "cancelled";

    if (isTerminalSnapshot) {
      return { status: "terminal", snapshot, snapshotStatus };
    }
  }

  return { status: "incomplete", message: FINAL_RECOVERY_FAILURE_MESSAGE };
}



