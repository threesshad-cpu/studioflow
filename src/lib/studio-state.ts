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

export type HealthCheckResult = {
  runtimeProvider: RuntimeProvider;
  healthStatus: HealthState;
  healthMessage: string;
};

export function parseHealthPayload(data: unknown): HealthCheckResult {
  if (!data || typeof data !== "object") {
    return {
      runtimeProvider: "unknown",
      healthStatus: "error",
      healthMessage: "Provider status unavailable",
    };
  }

  const obj = data as {
    configured?: unknown;
    status?: unknown;
    message?: unknown;
    provider?: unknown;
    isMock?: unknown;
    providerError?: unknown;
  };

  if (typeof obj.providerError === "string" && obj.providerError.trim()) {
    return {
      runtimeProvider: "unknown",
      healthStatus: "error",
      healthMessage: obj.providerError,
    };
  }

  let runtimeProvider: RuntimeProvider = "unknown";
  if (obj.provider === "mock" || obj.isMock === true) {
    runtimeProvider = "mock";
  } else if (obj.provider === "fal" && obj.isMock === false) {
    runtimeProvider = "fal";
  }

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

  return { runtimeProvider, healthStatus, healthMessage };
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

  const errorText = snapshot.error
    ? typeof snapshot.error === "string"
      ? snapshot.error
      : "The agent reported an error."
    : undefined;

  const waitingForInput = snapshot.phase === "waiting_for_input";
  const isTerminal =
    snapshot.status === "completed" ||
    snapshot.status === "failed" ||
    snapshot.status === "incomplete" ||
    snapshot.status === "cancelled";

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

