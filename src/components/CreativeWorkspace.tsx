"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AssetDock } from "@/components/AssetDock";
import { CreativeThread } from "@/components/CreativeThread";
import { FloatingComposer } from "@/components/FloatingComposer";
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
  MAX_STORED_SESSIONS,
  parseHealthPayload,
  saveSessionsToStorage,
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
  const [healthStatus, setHealthStatus] = useState<HealthState>("loading");
  const [healthMessage, setHealthMessage] = useState("Checking provider...");

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [dockOpen, setDockOpen] = useState(true);
  const [activeProject, setActiveProject] = useState("creative-agent");
  const [aspectRatio, setAspectRatio] = useState<AspectRatioOption>("auto");
  const [outputMode, setOutputMode] = useState<OutputModeOption>("auto");
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [lightboxAsset, setLightboxAsset] = useState<AssetEntry | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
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
      if (window.innerWidth < 1120) setDockOpen(false);
      if (window.innerWidth < 820) setSidebarCollapsed(true);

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
      } else {
        setActiveSessionId(crypto.randomUUID());
      }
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
      setHealthStatus(parsed.healthStatus);
      setHealthMessage(parsed.healthMessage);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setRuntimeProvider("unknown");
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

  const isMockRuntime = runtimeProvider === "mock";

  const healthLabel =
    healthStatus === "loading"
      ? "Checking provider..."
      : healthStatus === "error" || runtimeProvider === "unknown"
        ? "Provider status unavailable"
        : runtimeProvider === "mock"
          ? healthStatus === "configured"
            ? "Mock active · key present"
            : "Mock active · key missing"
          : healthStatus === "configured"
            ? "fal Agent SDK ready"
            : "API key missing";

  const sessionAssets = useMemo<AssetEntry[]>(
    () => extractSessionAssets(messages),
    [messages]
  );

  // Keep selectedAssetId synchronized with the latest asset in the active session
  useEffect(() => {
    if (sessionAssets.length === 0) {
      setSelectedAssetId(null);
      return;
    }
    if (!selectedAssetId || !sessionAssets.some((a) => a.id === selectedAssetId)) {
      setSelectedAssetId(sessionAssets[sessionAssets.length - 1].id);
    }
  }, [sessionAssets, selectedAssetId]);

  async function consumeStream(response: Response, assistantId: string) {
    if (!response.ok || !response.body) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Could not start the agent.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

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
          if (typeof data?.conversation_id === "string" && data.conversation_id) {
            setConversation(data.conversation_id);
          }
          if (typeof data?.error === "string") {
            setNotice(data.error);
          } else if (data?.error) {
            setNotice("The agent reported an error.");
          }
          setMessages((current) => applySnapshotToMessages(current, assistantId, data).messages);
        }
        if (event === "failure") {
          const errMsg =
            typeof data.error === "string" && data.error
              ? data.error
              : "The agent request failed.";
          setNotice(errMsg);
          setMessages((current) =>
            current.map((message) =>
              message.id === assistantId
                ? { ...message, pending: false, status: "failed", errorText: errMsg }
                : message
            )
          );
        }
        if (event === "done") {
          setMessages((current) =>
            current.map((message) =>
              message.id === assistantId ? { ...message, pending: false } : message
            )
          );
        }
      }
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
    const optimisticProvider = runtimeProvider === "unknown" ? undefined : runtimeProvider;
    const controller = new AbortController();
    activeStreamAbortRef.current = controller;

    setMessages((current) => [
      ...current,
      userMessage,
      {
        id: assistantId,
        role: "assistant",
        text:
          runtimeProvider === "mock"
            ? "Connecting to local development mock…"
            : "Connecting to fal Agent SDK…",
        status: "queued",
        pending: true,
        isMock: runtimeProvider === "mock" ? true : runtimeProvider === "fal" ? false : undefined,
        provider: optimisticProvider,
        model: runtimeProvider === "fal" ? "fal-agent-sdk" : undefined,
        prompt: clean,
      },
    ]);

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
          idempotencyKey,
        }),
      });
      await consumeStream(response, assistantId);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      const message = error instanceof Error ? error.message : "Something went wrong.";
      setNotice(message);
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
          idempotencyKey,
        }),
      });
      await consumeStream(response, assistantId);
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

  function handleNewCreation() {
    if (busy) return;
    setActiveSessionId(crypto.randomUUID());
    setMessages([]);
    setConversation(null);
    setSelectedAssetId(null);
    setNotice("");
    setPrompt("");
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

  function handleReuseAsset(asset: AssetEntry) {
    if (asset.prompt) {
      setPrompt(asset.prompt);
      return;
    }
    const label = asset.media.mime?.startsWith("video/") ? "video" : "image";
    setPrompt(`Create a new ${label} variation with refined lighting and composition`);
  }

  const activeTitle = deriveSessionTitle(messages);

  return (
    <main className="spatial-shell">
      <div className="spatial-grid-backdrop" aria-hidden="true" />

      <SessionSidebar
        collapsed={sidebarCollapsed}
        busy={busy}
        isMockMode={isMockRuntime}
        sessions={sessions}
        activeSessionId={activeSessionId}
        activeProject={activeProject}
        onSelectProject={setActiveProject}
        onNewCreation={handleNewCreation}
        onSelectSession={handleSelectSession}
        onDeleteSession={handleDeleteSession}
        onApplySkill={(text) => setPrompt(text)}
        onToggleCollapse={() => setSidebarCollapsed(true)}
      />

      <section className="spatial-stage">
        <SpatialHeader
          sidebarCollapsed={sidebarCollapsed}
          dockOpen={dockOpen}
          assetCount={sessionAssets.length}
          projectLabel={PROJECT_LABELS[activeProject] ?? "Creative agent"}
          sessionTitle={activeTitle}
          runtimeProvider={runtimeProvider}
          healthStatus={healthStatus}
          healthLabel={healthLabel}
          healthMessage={healthMessage}
          onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
          onToggleDock={() => setDockOpen((o) => !o)}
        />

        <CreativeThread
          messages={messages}
          busy={busy}
          notice={notice}
          selectedAssetId={selectedAssetId}
          scrollRef={scrollRef}
          onSelectInspiration={(text) => setPrompt(text)}
          onSubmitClarification={(aId, rId, reqId, ans) =>
            void submitClarification(aId, rId, reqId, ans)
          }
          onSelectAsset={(asset) => setSelectedAssetId(asset.id)}
          onInspectAsset={(asset) => {
            setSelectedAssetId(asset.id);
            setLightboxAsset(asset);
          }}
          onReuseAsset={handleReuseAsset}
        />

        <div className="composer-dock">
          <FloatingComposer
            prompt={prompt}
            busy={busy}
            hasMessages={messages.length > 0}
            isMockMode={isMockRuntime}
            aspectRatio={aspectRatio}
            outputMode={outputMode}
            onChangePrompt={setPrompt}
            onChangeAspectRatio={setAspectRatio}
            onChangeOutputMode={setOutputMode}
            onClearPrompt={() => setPrompt("")}
            onSubmit={() => void submitPrompt(prompt)}
          />
          <footer className="footer-note">
            StudioFlow may make mistakes. Review generated results before using them.
          </footer>
        </div>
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
      />

      <MediaLightbox asset={lightboxAsset} onClose={() => setLightboxAsset(null)} />
    </main>
  );
}
