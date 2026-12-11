"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AssetDock } from "@/components/AssetDock";
import { CreativeThread } from "@/components/CreativeThread";
import { FeaturedStage } from "@/components/FeaturedStage";
import { FloatingComposer } from "@/components/FloatingComposer";
import { LiveAccessModal } from "@/components/LiveAccessModal";
import { SessionSidebar } from "@/components/SessionSidebar";
import { SpatialHeader } from "@/components/SpatialHeader";

const MediaLightbox = dynamic(
  () => import("@/components/MediaLightbox").then((mod) => mod.MediaLightbox),
  { ssr: false }
);
import {
  applySnapshotToMessages,
  deserializeSessions,
  extractSessionAssets,
  FINAL_RECOVERY_FAILURE_MESSAGE,
  getProgressiveRecoveryDelayMs,
  markStreamIncomplete,
  MAX_STORED_SESSIONS,
  parseHealthPayload,
  pollRecoveredResponse,
  RECOVERY_MAX_ATTEMPTS,
  RECOVERY_POLL_INTERVAL_MS,
  saveSessionsToStorage,
  type LiveAccessState,
} from "@/lib/studio-state";
import {
  type AspectRatioOption,
  type AssetEntry,
  type ClarificationAnswerPayload,
  type HealthState,
  type Message,
  type OutputModeOption,
  type RuntimeProvider,
  type SessionRecord,
} from "@/types/studio";

const STORAGE_KEY = "studioflow.sessions.v1";

const PROJECT_LABELS: Record<string, string> = {
  "creative-agent": "Image studio",
};

function deriveSessionTitle(messages: Message[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  if (!firstUser) return "Untitled creation";
  const clean = firstUser.text.trim();
  return clean.length > 36 ? `${clean.slice(0, 35)}…` : clean;
}

export function CreativeWorkspace() {
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>("session-initial");
  const [hydrated, setHydrated] = useState(false);

  const [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState("");
  const [conversation, setConversation] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const [runtimeProvider, setRuntimeProvider] = useState<RuntimeProvider>("unknown");
  const [serverProvider, setServerProvider] = useState<RuntimeProvider>("unknown");
  const [liveAccess, setLiveAccess] = useState<LiveAccessState>({
    serverLiveConfigured: false,
    passwordAuthConfigured: false,
    unlocked: false,
    expiresAt: null,
  });
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [accessModalError, setAccessModalError] = useState("");
  const [healthStatus, setHealthStatus] = useState<HealthState>("loading");
  const [healthMessage, setHealthMessage] = useState("Checking provider...");

  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [dockOpen, setDockOpen] = useState(false);
  const [activeProject, setActiveProject] = useState("creative-agent");
  const [aspectRatio, setAspectRatio] = useState<AspectRatioOption>("auto");
  const [outputMode, setOutputMode] = useState<OutputModeOption>("image");
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [lightboxAsset, setLightboxAsset] = useState<AssetEntry | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  const activeStreamAbortRef = useRef<AbortController | null>(null);

  // Abort any in-flight SSE stream on unmount
  useEffect(() => {
    return () => {
      activeStreamAbortRef.current?.abort();
    };
  }, []);

  // Safe client-only hydration for localStorage sessions & responsive panels
  useEffect(() => {
    if (typeof window !== "undefined") {
      const mqSidebar = window.matchMedia("(max-width: 1060px)");
      const mqDock = window.matchMedia("(max-width: 1120px)");
      if (mqDock.matches) setDockOpen(false);
      setSidebarCollapsed(mqSidebar.matches);

      let storedRaw: string | null = null;
      try {
        storedRaw = window.localStorage.getItem(STORAGE_KEY);
      } catch {
        storedRaw = null;
      }

      const parsed = deserializeSessions(storedRaw);
      if (parsed.length > 0) {
        setSessions(parsed);
        const latest = parsed[0];
        setActiveSessionId(latest.id);
        setMessages(latest.messages);
        setConversation(latest.conversationId ?? null);
        if (!mqDock.matches && extractSessionAssets(latest.messages).length > 0) {
          setDockOpen(true);
        }
      } else {
        setActiveSessionId(crypto.randomUUID());
      }

      const onSidebarMq = (e: MediaQueryListEvent) => {
        if (e.matches) setSidebarCollapsed(true);
      };
      const onDockMq = (e: MediaQueryListEvent) => {
        if (e.matches) setDockOpen(false);
      };
      mqSidebar.addEventListener("change", onSidebarMq);
      mqDock.addEventListener("change", onDockMq);
      setHydrated(true);
      return () => {
        mqSidebar.removeEventListener("change", onSidebarMq);
        mqDock.removeEventListener("change", onDockMq);
      };
    }
    setHydrated(true);
  }, []);

  // Persist active session to localStorage when messages update
  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    if (messages.length === 0) return;

    const cleanMessages = messages.map((m) => ({ ...m, pending: false }));
    const updatedRecord: SessionRecord = {
      id: activeSessionId,
      title: deriveSessionTitle(cleanMessages),
      conversationId: conversation,
      updatedAt: Date.now(),
      messages: cleanMessages,
      isMock: cleanMessages.some((m) => m.isMock),
    };

    setSessions((prev) => {
      const others = prev.filter((s) => s.id !== activeSessionId);
      const next = [updatedRecord, ...others].slice(0, MAX_STORED_SESSIONS);
      saveSessionsToStorage(window.localStorage, STORAGE_KEY, next);
      return next;
    });
  }, [messages, conversation, activeSessionId, hydrated]);

  const refreshHealth = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/health", {
        cache: "no-store",
        signal,
      });
      if (!response.ok) {
        throw new Error(`Health check returned ${response.status}`);
      }
      const data = await response.json();
      const parsed = parseHealthPayload(data);
      setRuntimeProvider(parsed.runtimeProvider);
      setServerProvider(parsed.serverProvider);
      setLiveAccess(parsed.liveAccess);
      setHealthStatus(parsed.healthStatus);
      setHealthMessage(parsed.healthMessage);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setRuntimeProvider("unknown");
      setServerProvider("unknown");
      setLiveAccess({
        serverLiveConfigured: false,
        passwordAuthConfigured: false,
        unlocked: false,
        expiresAt: null,
      });
      setHealthStatus("error");
      setHealthMessage("Provider status unavailable");
    }
  }, []);

  // Authoritative runtime provider check on mount and when returning to the tab
  useEffect(() => {
    const controller = new AbortController();
    void refreshHealth(controller.signal);

    const handleFocus = () => {
      void refreshHealth();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshHealth();
      }
    };

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      controller.abort();
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [refreshHealth]);

  const isLiveUnlocked = runtimeProvider === "fal" && liveAccess.unlocked;
  const effectiveRuntimeProvider: RuntimeProvider =
    runtimeProvider === "fal" && !liveAccess.unlocked ? "mock" : runtimeProvider;
  const isMockRuntime = !isLiveUnlocked;

  const healthLabel =
    healthStatus === "loading"
      ? "Checking provider..."
      : healthStatus === "error" || effectiveRuntimeProvider === "unknown"
        ? "Provider status unavailable"
        : !isLiveUnlocked
          ? "Mock Active · No External API"
          : healthStatus === "configured"
            ? "FAL key configured · Agent access unverified"
            : "API key missing";

  const sessionAssets = useMemo<AssetEntry[]>(
    () => extractSessionAssets(messages),
    [messages]
  );

  // Keep selectedAssetId synchronized with the latest asset in the active session
  const prevAssetCountRef = useRef(0);
  useEffect(() => {
    if (sessionAssets.length === 0) {
      prevAssetCountRef.current = 0;
      setSelectedAssetId(null);
      return;
    }
    if (
      prevAssetCountRef.current === 0 &&
      sessionAssets.length > 0 &&
      typeof window !== "undefined" &&
      window.innerWidth >= 1120
    ) {
      setDockOpen(true);
    }
    prevAssetCountRef.current = sessionAssets.length;
    if (!selectedAssetId || !sessionAssets.some((a) => a.id === selectedAssetId)) {
      setSelectedAssetId(sessionAssets[sessionAssets.length - 1].id);
    }
  }, [sessionAssets, selectedAssetId]);

  function finalizeIncomplete(assistantId: string, errMsg: string, fallbackPrompt?: string) {
    setNotice(errMsg);
    if (fallbackPrompt) {
      setPrompt((curr) => (curr.trim() ? curr : fallbackPrompt));
    }
    setMessages((current) => markStreamIncomplete(current, assistantId, errMsg));
  }

  async function recoverResponse(options: {
    responseId: string;
    assistantId: string;
    requestedMode: "mock" | "fal";
    fallbackPrompt?: string;
    signal?: AbortSignal;
  }) {
    const { responseId, assistantId, requestedMode, fallbackPrompt, signal } = options;

    setNotice("Stream interrupted. Recovering existing generation result...");

    const outcome = await pollRecoveredResponse({
      responseId,
      requestedMode,
      signal,
      maxAttempts: RECOVERY_MAX_ATTEMPTS,
      pollIntervalMs: RECOVERY_POLL_INTERVAL_MS,
      getPollDelayMs: getProgressiveRecoveryDelayMs,
      onSnapshot: (snapshot) => {
        if (typeof snapshot.conversation_id === "string" && snapshot.conversation_id) {
          setConversation(snapshot.conversation_id);
        }
        setMessages((current) => applySnapshotToMessages(current, assistantId, snapshot).messages);
      },
    });

    if (outcome.status === "aborted") {
      return;
    }

    if (outcome.status === "unauthorized") {
      void refreshHealth();
      setAccessModalError(outcome.message);
      setAccessModalOpen(true);
      finalizeIncomplete(assistantId, outcome.message, fallbackPrompt);
      return;
    }

    if (outcome.status === "rate_limited" || outcome.status === "incomplete") {
      finalizeIncomplete(assistantId, outcome.message, fallbackPrompt);
      return;
    }

    const { snapshot, snapshotStatus } = outcome;
    if (typeof snapshot.error === "string" && snapshot.error) {
      setNotice(snapshot.error);
    } else if (snapshot.error) {
      setNotice("The agent reported an error.");
    } else if (
      snapshotStatus === "failed" ||
      snapshotStatus === "incomplete" ||
      snapshotStatus === "cancelled"
    ) {
      setNotice(`The agent run ended with status "${snapshotStatus}". Please try again.`);
    } else {
      setNotice("");
    }
    if (
      fallbackPrompt &&
      (snapshotStatus === "failed" ||
        snapshotStatus === "incomplete" ||
        snapshotStatus === "cancelled")
    ) {
      setPrompt((curr) => (curr.trim() ? curr : fallbackPrompt));
    }
    setMessages((current) =>
      current.map((message) =>
        message.id === assistantId ? { ...message, pending: false } : message
      )
    );
  }

  async function consumeStream(
    response: Response,
    assistantId: string,
    fallbackPrompt?: string,
    requestedMode: "mock" | "fal" = "mock",
    signal?: AbortSignal,
    initialResponseId = ""
  ) {
    if (!response.ok || !response.body) {
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        void refreshHealth();
        setAccessModalError(
          data.error || "Live Mode session expired or unauthorized. Enter password to unlock."
        );
        setAccessModalOpen(true);
      }
      throw new Error(data.error || "Could not start the agent.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let receivedTerminalEvent = false;
    let waitingForInput = false;
    let lastResponseId = initialResponseId;
    let recoverableTimeout = false;
    let timeoutErrorMessage = "";

    try {
      while (true) {
        const { value: chunk, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(chunk, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const lines = frame.split(/\r?\n/);
          let event = "";
          const dataLines: string[] = [];
          for (const line of lines) {
            if (line.startsWith("event:")) {
              event = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trimStart());
            }
          }
          if (!event || dataLines.length === 0) continue;

          let data: Record<string, unknown>;
          try {
            data = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
          } catch {
            continue;
          }

          if (event === "snapshot") {
            if (typeof data?.id === "string" && data.id) {
              lastResponseId = data.id;
            }
            if (typeof data?.conversation_id === "string" && data.conversation_id) {
              setConversation(data.conversation_id);
            }
            waitingForInput = data?.phase === "waiting_for_input";
            if (typeof data?.error === "string") {
              setNotice(data.error);
            } else if (data?.error) {
              setNotice("The agent reported an error.");
            }
            if (
              fallbackPrompt &&
              (data?.status === "failed" || data?.status === "incomplete" || data?.status === "cancelled")
            ) {
              setPrompt((curr) => (curr.trim() ? curr : fallbackPrompt));
            }
            setMessages((current) => applySnapshotToMessages(current, assistantId, data).messages);
          }
          if (event === "failure") {
            const errMsg =
              typeof data.error === "string" && data.error
                ? data.error
                : "The agent request failed.";
            const effectiveResponseId =
              lastResponseId || (typeof data.responseId === "string" ? data.responseId : "");
            if (effectiveResponseId) {
              lastResponseId = effectiveResponseId;
            }
            const isRecoverable =
              data?.recoverable === true || data?.code === "stream_timeout";
            if (isRecoverable && effectiveResponseId && !signal?.aborted) {
              recoverableTimeout = true;
              timeoutErrorMessage = errMsg;
              await reader.cancel().catch(() => undefined);
              break;
            }
            const displayErrMsg =
              isRecoverable && !effectiveResponseId
                ? "Generation stream timed out before a response ID was received. Your prompt has been saved — you can retry."
                : errMsg;
            receivedTerminalEvent = true;
            setNotice(displayErrMsg);
            if (fallbackPrompt) {
              setPrompt((curr) => (curr.trim() ? curr : fallbackPrompt));
            }
            setMessages((current) =>
              current.map((message) =>
                message.id === assistantId
                  ? { ...message, pending: false, status: "failed", errorText: displayErrMsg }
                  : message
              )
            );
          }
          if (event === "done") {
            receivedTerminalEvent = true;
            setMessages((current) =>
              current.map((message) =>
                message.id === assistantId ? { ...message, pending: false } : message
              )
            );
          }
        }
      }
    } catch (streamError) {
      if (
        signal?.aborted ||
        (streamError instanceof Error && streamError.name === "AbortError") ||
        !lastResponseId
      ) {
        throw streamError;
      }
    }

    if (!receivedTerminalEvent && !waitingForInput) {
      if (lastResponseId && !signal?.aborted) {
        await recoverResponse({
          responseId: lastResponseId,
          assistantId,
          requestedMode,
          fallbackPrompt,
          signal,
        });
        return;
      }

      const incompleteMsg = recoverableTimeout
        ? FINAL_RECOVERY_FAILURE_MESSAGE
        : timeoutErrorMessage || "Stream ended unexpectedly before completion. Please try again.";
      finalizeIncomplete(assistantId, incompleteMsg, fallbackPrompt);
      return;
    }

    setMessages((current) =>
      current.map((message) =>
        message.id === assistantId ? { ...message, pending: false } : message
      )
    );
  }

  async function submitPrompt(value: string) {
    const clean = value.trim();
    if (!clean || busy) return;

    setNotice("");
    setPrompt("");
    setBusy(true);

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: "user",
      text: clean,
    };
    const assistantId = crypto.randomUUID();
    const idempotencyKey = crypto.randomUUID();
    const optimisticProvider: "fal" | "mock" | undefined =
      effectiveRuntimeProvider === "unknown" ? undefined : effectiveRuntimeProvider;
    const requestedMode: "fal" | "mock" = isLiveUnlocked ? "fal" : "mock";
    const controller = new AbortController();
    activeStreamAbortRef.current = controller;

    setMessages((current) => [
      ...current,
      userMessage,
      {
        id: assistantId,
        role: "assistant",
        text:
          isLiveUnlocked
            ? "Connecting to fal Agent SDK…"
            : "Starting Demo Mode — Simulated Generation…",
        status: "queued",
        pending: true,
        isMock: !isLiveUnlocked,
        provider: optimisticProvider,
        model: isLiveUnlocked ? "fal-agent-sdk" : undefined,
        prompt: clean,
      },
    ]);
    requestAnimationFrame(() =>
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })
    );

    try {
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          input: clean,
          conversation: conversation ?? undefined,
          aspectRatio,
          outputMode,
          requestedMode,
          idempotencyKey,
        }),
      });
      await consumeStream(response, assistantId, clean, requestedMode, controller.signal);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      const message = error instanceof Error ? error.message : "Something went wrong.";
      setNotice(message);
      setPrompt((curr) => (curr.trim() ? curr : clean));
      setMessages((current) =>
        current.map((item) =>
          item.id === assistantId
            ? {
                ...item,
                text: "I couldn't complete that request.",
                errorText: message,
                status: "failed",
                pending: false,
              }
            : item
        )
      );
    } finally {
      activeStreamAbortRef.current = null;
      setBusy(false);
      requestAnimationFrame(() =>
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })
      );
    }
  }

  async function submitClarification(
    assistantId: string,
    responseId: string,
    inputRequestId: string,
    answer: ClarificationAnswerPayload
  ) {
    if (busy) return;
    setNotice("");
    setBusy(true);

    const idempotencyKey = crypto.randomUUID();
    const controller = new AbortController();
    activeStreamAbortRef.current = controller;

    setMessages((current) =>
      current.map((item) =>
        item.id === assistantId
          ? { ...item, pending: true, pendingInputs: [], status: "in_progress" }
          : item
      )
    );

    const requestedMode: "fal" | "mock" = isLiveUnlocked ? "fal" : "mock";

    try {
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          responseId,
          inputRequestId,
          answer,
          conversation: conversation ?? undefined,
          requestedMode,
          idempotencyKey,
        }),
      });
      await consumeStream(response, assistantId, undefined, requestedMode, controller.signal, responseId);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      const message = error instanceof Error ? error.message : "Could not submit your answer.";
      setNotice(message);
      setMessages((current) =>
        current.map((item) =>
          item.id === assistantId
            ? { ...item, pending: false, status: "failed", errorText: message }
            : item
        )
      );
    } finally {
      activeStreamAbortRef.current = null;
      setBusy(false);
    }
  }

  async function checkExistingResponse(assistantId: string, responseId: string) {
    if (!responseId || busy) return;
    const target = messages.find((item) => item.id === assistantId);
    const requestedMode: "fal" | "mock" =
      target?.provider === "mock" || target?.isMock ? "mock" : "fal";

    setNotice("");
    setBusy(true);
    const controller = new AbortController();
    activeStreamAbortRef.current = controller;

    setMessages((current) =>
      current.map((item) =>
        item.id === assistantId
          ? { ...item, pending: true, errorText: undefined, status: "in_progress" }
          : item
      )
    );

    try {
      await recoverResponse({
        responseId,
        assistantId,
        requestedMode,
        fallbackPrompt: target?.prompt,
        signal: controller.signal,
      });
    } finally {
      activeStreamAbortRef.current = null;
      setBusy(false);
    }
  }

  function handleNewCreation() {
    if (busy) return;
    setActiveSessionId(crypto.randomUUID());
    setMessages([]);
    setConversation(null);
    setSelectedAssetId(null);
    setNotice("");
    setPrompt("");
    if (typeof window !== "undefined" && window.innerWidth <= 1060) {
      setSidebarCollapsed(true);
    }
    requestAnimationFrame(() => composerInputRef.current?.focus());
  }

  function handleSelectSession(sessionId: string) {
    if (busy) return;
    const found = sessions.find((s) => s.id === sessionId);
    if (!found) return;
    setActiveSessionId(found.id);
    setMessages(found.messages ?? []);
    setConversation(found.conversationId ?? null);
    setSelectedAssetId(null);
    setNotice("");
    if (typeof window !== "undefined" && window.innerWidth <= 1060) {
      setSidebarCollapsed(true);
    }
  }

  function handleDeleteSession(sessionId: string) {
    if (busy) return;
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== sessionId);
      if (typeof window !== "undefined") {
        saveSessionsToStorage(window.localStorage, STORAGE_KEY, next);
      }
      return next;
    });
    if (sessionId === activeSessionId) {
      handleNewCreation();
    }
  }

  function populatePromptAndFocus(nextPrompt: string) {
    setPrompt(nextPrompt);
    requestAnimationFrame(() => {
      composerInputRef.current?.focus();
    });
  }

  function handleReuseAsset(asset: AssetEntry) {
    if (asset.prompt) {
      populatePromptAndFocus(asset.prompt);
      return;
    }
    const label = asset.media.mime?.startsWith("video/") ? "video" : "image";
    populatePromptAndFocus(`Create a new ${label} variation with refined lighting and composition`);
  }

  const activeTitle = deriveSessionTitle(messages);
  const hasMessages = messages.length > 0;

  const composerElement = (
    <FloatingComposer
      prompt={prompt}
      busy={busy}
      hasMessages={hasMessages}
      isMockMode={isMockRuntime}
      aspectRatio={aspectRatio}
      outputMode={outputMode}
      variant={hasMessages ? "docked" : "welcome"}
      inputRef={composerInputRef}
      onChangePrompt={setPrompt}
      onChangeAspectRatio={setAspectRatio}
      onChangeOutputMode={setOutputMode}
      onClearPrompt={() => setPrompt("")}
      onSubmit={() => void submitPrompt(prompt)}
    />
  );

  return (
    <main className="spatial-shell">
      <div className="spatial-grid-backdrop" aria-hidden="true" />
      <div className="spatial-aurora-wave" aria-hidden="true" />

      {(!sidebarCollapsed || dockOpen) && (
        <div
          className="mobile-panel-backdrop"
          aria-hidden="true"
          onClick={() => {
            if (typeof window !== "undefined" && window.innerWidth <= 1060) {
              setSidebarCollapsed(true);
            }
            if (typeof window !== "undefined" && window.innerWidth < 1120) {
              setDockOpen(false);
            }
          }}
        />
      )}

      <SessionSidebar
        collapsed={sidebarCollapsed}
        busy={busy}
        isMockMode={isMockRuntime}
        dockOpen={dockOpen}
        assetCount={sessionAssets.length}
        sessions={sessions}
        activeSessionId={activeSessionId}
        activeProject={activeProject}
        onSelectProject={setActiveProject}
        onNewCreation={handleNewCreation}
        onSelectSession={handleSelectSession}
        onDeleteSession={handleDeleteSession}
        onApplySkill={(text) => {
          if (typeof window !== "undefined" && window.innerWidth <= 1060) {
            setSidebarCollapsed(true);
          }
          populatePromptAndFocus(text);
        }}
        onToggleDock={() => setDockOpen((o) => !o)}
        onOpenGallery={() => {
          const target =
            sessionAssets.find((a) => a.id === selectedAssetId) ??
            sessionAssets[sessionAssets.length - 1];
          if (target) {
            setSelectedAssetId(target.id);
            setLightboxAsset(target);
          } else {
            setDockOpen(true);
            setNotice("No demo assets in this session yet — submit a prompt to generate one.");
          }
        }}
        onFocusThread={() => {
          if (typeof window !== "undefined" && window.innerWidth <= 1060) {
            setSidebarCollapsed(true);
          }
          requestAnimationFrame(() => composerInputRef.current?.focus());
        }}
        onToggleCollapse={() => setSidebarCollapsed(true)}
        onOpenAccessModal={() => {
          setAccessModalError("");
          setAccessModalOpen(true);
        }}
      />

      <section className="spatial-stage">
        <SpatialHeader
          sidebarCollapsed={sidebarCollapsed}
          dockOpen={dockOpen}
          assetCount={sessionAssets.length}
          projectLabel={PROJECT_LABELS[activeProject] ?? "Creative agent"}
          sessionTitle={activeTitle}
          runtimeProvider={effectiveRuntimeProvider}
          healthStatus={healthStatus}
          healthLabel={healthLabel}
          healthMessage={healthMessage}
          liveUnlocked={isLiveUnlocked}
          onOpenAccessModal={() => {
            setAccessModalError("");
            setAccessModalOpen(true);
          }}
          onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
          onToggleDock={() => setDockOpen((o) => !o)}
        />

        {!hasMessages ? (
          <CreativeThread
            messages={messages}
            busy={busy}
            notice={notice}
            selectedAssetId={selectedAssetId}
            scrollRef={scrollRef}
            welcomeComposer={composerElement}
            onSelectInspiration={(text) => populatePromptAndFocus(text)}
            onSubmitClarification={(aId, rId, reqId, ans) =>
              void submitClarification(aId, rId, reqId, ans)
            }
            onSelectAsset={(asset) => setSelectedAssetId(asset.id)}
            onInspectAsset={(asset) => {
              setSelectedAssetId(asset.id);
              setLightboxAsset(asset);
            }}
            onReuseAsset={handleReuseAsset}
            onRetryPrompt={(text) => void submitPrompt(text)}
            onCheckStatus={(aId, rId) => void checkExistingResponse(aId, rId)}
          />
        ) : (
          <>
            <div className={`studio-active-body ${sessionAssets.length > 0 ? "has-featured" : ""}`}>
              <div className="studio-thread-column">
                <CreativeThread
                  messages={messages}
                  busy={busy}
                  notice={notice}
                  selectedAssetId={selectedAssetId}
                  hasFeaturedStage={sessionAssets.length > 0}
                  scrollRef={scrollRef}
                  onSelectInspiration={(text) => populatePromptAndFocus(text)}
                  onSubmitClarification={(aId, rId, reqId, ans) =>
                    void submitClarification(aId, rId, reqId, ans)
                  }
                  onSelectAsset={(asset) => setSelectedAssetId(asset.id)}
                  onInspectAsset={(asset) => {
                    setSelectedAssetId(asset.id);
                    setLightboxAsset(asset);
                  }}
                  onReuseAsset={handleReuseAsset}
                  onRetryPrompt={(text) => void submitPrompt(text)}
                  onCheckStatus={(aId, rId) => void checkExistingResponse(aId, rId)}
                />
              </div>

              {sessionAssets.length > 0 && (
                <FeaturedStage
                  assets={sessionAssets}
                  selectedAssetId={selectedAssetId}
                  busy={busy}
                  onSelectAsset={(asset) => setSelectedAssetId(asset.id)}
                  onInspectAsset={(asset) => {
                    setSelectedAssetId(asset.id);
                    setLightboxAsset(asset);
                  }}
                  onReuseAsset={handleReuseAsset}
                  onRegenerate={(asset) => {
                    if (asset.prompt) {
                      void submitPrompt(asset.prompt);
                    }
                  }}
                />
              )}
            </div>

            <div className="composer-dock">
              {composerElement}
              <footer className="footer-note">
                {isMockRuntime
                  ? "StudioFlow may make mistakes. Review simulated demo results before using them."
                  : "StudioFlow may make mistakes. Review generated results before using them."}
              </footer>
            </div>
          </>
        )}

        <nav className="mobile-studio-tabs" aria-label="Studio workspace views">
          <button
            type="button"
            className={`mobile-studio-tab ${sidebarCollapsed && !dockOpen ? "active" : ""}`}
            onClick={() => {
              setSidebarCollapsed(true);
              setDockOpen(false);
            }}
          >
            Chat
          </button>
          <button
            type="button"
            className={`mobile-studio-tab ${dockOpen ? "active" : ""}`}
            onClick={() => {
              setSidebarCollapsed(true);
              setDockOpen((o) => !o);
            }}
          >
            Assets ({sessionAssets.length})
          </button>
          <button
            type="button"
            className={`mobile-studio-tab ${!sidebarCollapsed ? "active" : ""}`}
            onClick={() => {
              setDockOpen(false);
              setSidebarCollapsed((c) => !c);
            }}
          >
            History
          </button>
        </nav>
      </section>

      <AssetDock
        open={dockOpen}
        assets={sessionAssets}
        selectedAssetId={selectedAssetId}
        onClose={() => setDockOpen(false)}
        onSelectAsset={(asset) => setSelectedAssetId(asset.id)}
        onInspect={(asset) => {
          setSelectedAssetId(asset.id);
          setLightboxAsset(asset);
        }}
        onReuseAsset={handleReuseAsset}
        onNewCreation={handleNewCreation}
      />

      <MediaLightbox
        asset={lightboxAsset}
        assets={sessionAssets}
        onSelectAsset={(asset) => {
          setSelectedAssetId(asset.id);
          setLightboxAsset(asset);
        }}
        onReuseAsset={(asset) => {
          handleReuseAsset(asset);
          setLightboxAsset(null);
        }}
        onClose={() => setLightboxAsset(null)}
      />

      <LiveAccessModal
        open={accessModalOpen}
        serverProvider={serverProvider}
        liveAccess={liveAccess}
        initialError={accessModalError}
        onClose={() => {
          setAccessModalOpen(false);
          setAccessModalError("");
        }}
        onUnlocked={async () => {
          await refreshHealth();
          setNotice("Live fal.ai Mode unlocked for this session.");
        }}
        onLocked={async () => {
          await refreshHealth();
          setNotice("Locked Live Mode. Returned to zero-credit Demo Mode.");
        }}
      />
    </main>
  );
}
