export type Artifact = Record<string, unknown>;

export type OperationProgress = {
  id: string;
  name: string;
  kind: string;
  status: string;
  completed?: number;
  total?: number;
  message?: string;
};

export type QuestionOption = {
  id: string;
  label: string;
  description?: string;
};

export type AgentQuestion = {
  id: string;
  text: string;
  multiple: boolean;
  options: QuestionOption[];
  allow_text: boolean;
};

export type PendingInput = {
  id: string;
  type: string;
  status: string;
  kind: "clarification" | "approval";
  prompt: string;
  questions?: AgentQuestion[];
  accepted_answers?: Array<"approve" | "reject">;
};

export type Snapshot = {
  id?: string;
  status?: string;
  output_text?: string;
  artifacts?: Artifact[];
  pending_inputs?: PendingInput[];
  operations?: OperationProgress[];
  error?: unknown;
  conversation_id?: string | null;
  phase?: string | null;
  provider?: "fal" | "mock";
  is_mock?: boolean;
  model?: string;
  prompt?: string;
};

export type Message = {
  id: string;
  role: "user" | "assistant";
  text: string;
  responseId?: string;
  status?: string;
  phase?: string | null;
  artifacts?: Artifact[];
  operations?: OperationProgress[];
  pendingInputs?: PendingInput[];
  pending?: boolean;
  isMock?: boolean;
  provider?: "fal" | "mock";
  model?: string;
  prompt?: string;
  errorText?: string;
};

export type RuntimeProvider = "unknown" | "mock" | "fal";
export type HealthState = "loading" | "configured" | "missing_key" | "error";

export type MediaItem = {
  url: string;
  mime?: string;
  poster?: string;
  width?: number;
  height?: number;
};

export type AssetEntry = {
  id: string;
  messageId: string;
  media: MediaItem;
  isMock: boolean;
  provider?: "fal" | "mock";
  model?: string;
  prompt?: string;
};

export type SessionRecord = {
  id: string;
  title: string;
  conversationId: string | null;
  updatedAt: number;
  messages: Message[];
  isMock: boolean;
};

export type AspectRatioOption = "auto" | "1:1" | "16:9" | "9:16";
export type OutputModeOption = "auto" | "image" | "video";

export type ClarificationAnswerPayload =
  | {
      kind: "answers";
      answers: Array<{ question_id: string; selected_option_ids: string[]; text?: string }>;
    }
  | { kind: "approval"; decision: "approve" | "reject" };

export function getArtifactAssetId(
  artifact: Artifact,
  messageId: string,
  index: number,
  url: string
): string {
  const explicitId = typeof artifact.id === "string" && artifact.id.trim() ? artifact.id.trim() : null;
  return explicitId ? `${messageId}:${explicitId}:${url}` : `${messageId}-${index}-${url}`;
}

export function collectMediaUrls(value: unknown, found: MediaItem[] = []): MediaItem[] {
  if (!value || typeof value !== "object") return found;
  if (Array.isArray(value)) {
    value.forEach((item) => collectMediaUrls(item, found));
    return found;
  }
  const obj = value as Record<string, unknown>;
  const url =
    typeof obj.url === "string"
      ? obj.url
      : typeof obj.file_url === "string"
        ? obj.file_url
        : null;
  const mime =
    typeof obj.mime_type === "string"
      ? obj.mime_type
      : typeof obj.content_type === "string"
        ? obj.content_type
        : undefined;
  const poster =
    typeof obj.poster_url === "string" ? obj.poster_url : undefined;
  const width = typeof obj.width === "number" ? obj.width : undefined;
  const height = typeof obj.height === "number" ? obj.height : undefined;

  if (url && /^(\/|https?:\/\/)/.test(url) && !found.some((item) => item.url === url)) {
    found.push({ url, mime, poster, width, height });
  }
  Object.values(obj).forEach((item) => collectMediaUrls(item, found));
  return found;
}

export function isVideoMedia(item: MediaItem): boolean {
  return Boolean(item.mime?.startsWith("video/") || /\.(mp4|webm|mov)(\?|$)/i.test(item.url));
}
