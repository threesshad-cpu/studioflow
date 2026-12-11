"use client";

import Image from "next/image";
import { RefObject, useState, type ReactNode } from "react";
import { ClarificationCard } from "@/components/ClarificationCard";
import { OperationTimeline } from "@/components/OperationTimeline";
import { resolveArtifactAssets } from "@/lib/studio-state";
import {
  isVideoMedia,
  type AssetEntry,
  type ClarificationAnswerPayload,
  type MediaItem,
  type Message,
} from "@/types/studio";

const INSPIRATION_CHIPS = [
  {
    label: "Product hero",
    prompt: "Create a cinematic product photo of a cobalt-blue perfume bottle on dark pedestal",
  },
  {
    label: "Editorial scene",
    prompt: "Make a dreamy editorial image of a glasshouse above the clouds at sunset",
  },
  {
    label: "Concept art",
    prompt: "Dreamy editorial architectural photograph of illuminated glass bridges in sapphire mist at twilight",
  },
  {
    label: "Environment",
    prompt: "Floating architectural creative pavilion ringed by champagne orbital light at dusk",
  },
];

function VideoPreview({ media, isMock }: { media: MediaItem; isMock: boolean }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="video-fallback">
        {media.poster ? (
          <Image
            src={media.poster}
            alt={isMock ? "Local mock video poster" : "Video preview thumbnail"}
            width={media.width ?? 1024}
            height={media.height ?? 640}
            unoptimized
          />
        ) : (
          <div className="video-fallback-box">
            <strong>Video preview unavailable</strong>
            <span>Use Open media below to view or download.</span>
          </div>
        )}
        <div className="video-fallback-note">
          Browser could not render inline video playback.
        </div>
      </div>
    );
  }

  return (
    <video
      src={media.url}
      poster={media.poster}
      controls
      playsInline
      preload="metadata"
      onError={() => setFailed(true)}
    />
  );
}

type CreativeThreadProps = {
  messages: Message[];
  busy: boolean;
  notice: string;
  selectedAssetId: string | null;
  hasFeaturedStage?: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  welcomeComposer?: ReactNode;
  onSelectInspiration: (text: string) => void;
  onSubmitClarification: (
    assistantId: string,
    responseId: string,
    inputRequestId: string,
    answer: ClarificationAnswerPayload
  ) => void;
  onSelectAsset: (asset: AssetEntry) => void;
  onInspectAsset: (asset: AssetEntry) => void;
  onReuseAsset: (asset: AssetEntry) => void;
  onRetryPrompt?: (promptText: string) => void;
  onCheckStatus?: (assistantId: string, responseId: string) => void;
};

export function CreativeThread({
  messages,
  busy,
  notice,
  selectedAssetId,
  hasFeaturedStage = false,
  scrollRef,
  welcomeComposer,
  onSelectInspiration,
  onSubmitClarification,
  onSelectAsset,
  onInspectAsset,
  onReuseAsset,
  onRetryPrompt,
  onCheckStatus,
}: CreativeThreadProps) {
  const hasMessages = messages.length > 0;

  return (
    <div className={`canvas-scroll ${!hasMessages ? "canvas-scroll-welcome" : ""}`} ref={scrollRef}>
      {!hasMessages ? (
        <div className="welcome-stage welcome-stage-centered">
          <div className="welcome-eyebrow">
            <span className="welcome-eyebrow-dot" aria-hidden="true" />
            <span>Spatial Creative Agent</span>
          </div>
          <h1 className="welcome-title">
            What do you want to <em>create?</em>
          </h1>

          <div className="welcome-wave-wrap" aria-hidden="true">
            <svg viewBox="0 0 900 130" fill="none" className="welcome-wave-svg">
              <defs>
                <linearGradient id="studioWave1" x1="0" y1="0" x2="900" y2="0" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity="0" />
                  <stop offset="30%" stopColor="#38bdf8" stopOpacity="0.85" />
                  <stop offset="65%" stopColor="#8b5cf6" stopOpacity="0.85" />
                  <stop offset="100%" stopColor="#d6c29a" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="studioWave2" x1="0" y1="0" x2="900" y2="0" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#2468b7" stopOpacity="0" />
                  <stop offset="40%" stopColor="#78aeea" stopOpacity="0.55" />
                  <stop offset="75%" stopColor="#a78bfa" stopOpacity="0.6" />
                  <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d="M0 78 C 180 22, 340 122, 520 56 C 680 -2, 780 108, 900 44"
                stroke="url(#studioWave1)"
                strokeWidth="2.4"
                className="welcome-wave-path welcome-wave-a"
              />
              <path
                d="M0 92 C 210 118, 360 18, 560 82 C 710 126, 800 28, 900 72"
                stroke="url(#studioWave2)"
                strokeWidth="1.6"
                className="welcome-wave-path welcome-wave-b"
              />
              <path
                d="M0 64 C 150 96, 380 42, 540 68 C 700 94, 810 46, 900 58"
                stroke="url(#studioWave1)"
                strokeWidth="1.1"
                strokeOpacity="0.55"
                className="welcome-wave-path welcome-wave-c"
              />
            </svg>
          </div>

          <p className="welcome-subtitle">
            Describe an image, get guidance, and generate.
          </p>

          {welcomeComposer && <div className="welcome-composer-slot">{welcomeComposer}</div>}

          <div className="inspiration-chips-row">
            {INSPIRATION_CHIPS.map((item) => (
              <button
                type="button"
                key={item.label}
                className="inspiration-chip-btn"
                onClick={() => onSelectInspiration(item.prompt)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <footer className="footer-note">
            StudioFlow may make mistakes. Review generated results before using them.
          </footer>
        </div>
      ) : (
        <div className="thread-container">
          {messages.map((message) => (
            <article className={`message-row ${message.role}`} key={message.id}>
              <div className="message-avatar" aria-hidden="true">
                {message.role === "user" ? "Y" : "S"}
              </div>
              <div className="message-body">
                <div className="message-header">
                  <span className="message-author">
                    {message.role === "user" ? "You" : "StudioFlow"}
                  </span>
                  {message.isMock && message.role === "assistant" && (
                    <span className="mock-badge">MOCK SAMPLE</span>
                  )}
                  {!message.isMock && message.provider === "fal" && message.role === "assistant" && (
                    <span className="live-badge">
                      LIVE AI · {message.model ?? "fal-agent-sdk"}
                    </span>
                  )}
                  {message.pending && <span className="working-pill">Streaming…</span>}
                </div>

                {message.text && <p className="message-text">{message.text}</p>}

                {message.operations && message.operations.length > 0 && (
                  <OperationTimeline operations={message.operations} />
                )}

                {message.pendingInputs &&
                  message.pendingInputs
                    .filter((req) => req.status === "pending")
                    .map((req) =>
                      message.responseId ? (
                        <ClarificationCard
                          key={req.id}
                          input={req}
                          disabled={busy}
                          onAnswer={(reqId, ans) =>
                            onSubmitClarification(message.id, message.responseId!, reqId, ans)
                          }
                        />
                      ) : null
                    )}

                {message.errorText && (
                  <div className="error-card" role="alert">
                    <div className="error-card-top">
                      <div>
                        <strong>Request error</strong>
                        <span>{message.errorText}</span>
                      </div>
                      {!busy && (
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "8px",
                            flexShrink: 0,
                          }}
                        >
                          {message.responseId &&
                            message.status !== "completed" &&
                            onCheckStatus && (
                              <button
                                type="button"
                                className="media-inspect-btn"
                                onClick={() => onCheckStatus(message.id, message.responseId!)}
                              >
                                Check status
                              </button>
                            )}
                          {message.prompt && onRetryPrompt && (
                            <button
                              type="button"
                              className="error-retry-btn"
                              onClick={() => onRetryPrompt(message.prompt!)}
                            >
                              Retry
                            </button>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {!message.errorText &&
                  !message.pending &&
                  message.responseId &&
                  message.status !== "completed" &&
                  message.status !== "failed" &&
                  message.status !== "cancelled" &&
                  (!message.artifacts || message.artifacts.length === 0) &&
                  onCheckStatus &&
                  !busy && (
                    <div className="error-card" role="status">
                      <div className="error-card-top">
                        <div>
                          <strong>Generation still unfinished</strong>
                          <span>
                            Check the saved response status without starting a new generation.
                          </span>
                        </div>
                        <button
                          type="button"
                          className="media-inspect-btn"
                          onClick={() => onCheckStatus(message.id, message.responseId!)}
                        >
                          Check status
                        </button>
                      </div>
                    </div>
                  )}

                {message.artifacts && message.artifacts.length > 0 && (
                  hasFeaturedStage ? (
                    <div className="media-stage-refs">
                      {message.artifacts.map((artifact, index) =>
                        resolveArtifactAssets(message, artifact, index).map((entry) => {
                          const isSelected = entry.id === selectedAssetId;
                          return (
                            <button
                              type="button"
                              key={entry.id}
                              className={`media-inspect-btn ${isSelected ? "active" : ""}`}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "8px",
                                marginTop: "8px",
                                marginRight: "8px",
                              }}
                              onClick={() => onSelectAsset(entry)}
                            >
                              <span>
                                {entry.isMock !== false
                                  ? "Demo output"
                                  : `Live output (${entry.model ?? "fal-agent-sdk"})`}
                              </span>
                              <span>·</span>
                              <span>{isSelected ? "Active on Stage" : "Show on Stage"}</span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  ) : (
                    <div className="media-grid">
                      {message.artifacts.map((artifact, index) =>
                        resolveArtifactAssets(message, artifact, index).map((entry) => {
                          const isSelected = entry.id === selectedAssetId;
                          return (
                            <div
                              className={`media-card ${isSelected ? "selected" : ""}`}
                              key={entry.id}
                              onClick={() => onSelectAsset(entry)}
                            >
                              <div
                                className={
                                  entry.isMock !== false ? "media-mock-tag" : "media-live-tag"
                                }
                              >
                                {entry.isMock !== false
                                  ? "DEMO SAMPLE · SIMULATED GENERATION"
                                  : `LIVE AI · ${entry.model ?? "fal-agent-sdk"}`}
                                {entry.media.width && entry.media.height
                                  ? ` · ${entry.media.width}×${entry.media.height}`
                                  : ""}
                              </div>
                              <div className="media-frame">
                                {isVideoMedia(entry.media) ? (
                                  <VideoPreview media={entry.media} isMock={entry.isMock} />
                                ) : (
                                  <Image
                                    src={entry.media.url}
                                    alt={
                                      entry.isMock
                                        ? "Local development mock sample"
                                        : entry.prompt || "Generated creative result"
                                    }
                                    width={entry.media.width ?? 1024}
                                    height={entry.media.height ?? 768}
                                    unoptimized
                                  />
                                )}
                              </div>
                              <div className="media-card-footer">
                                <a
                                  href={entry.media.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="media-link"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  Open media ↗
                                </a>
                                <div className="media-card-actions">
                                  <button
                                    type="button"
                                    className="media-inspect-btn"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onSelectAsset(entry);
                                      onReuseAsset(entry);
                                    }}
                                  >
                                    Reuse prompt
                                  </button>
                                  <button
                                    type="button"
                                    className="media-inspect-btn"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onSelectAsset(entry);
                                      onInspectAsset(entry);
                                    }}
                                  >
                                    Inspect
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )
                )}

                {message.status && message.role === "assistant" && (
                  <div className="status-footer">
                    <span
                      className={`status-dot ${message.pending ? "pulse" : ""}`}
                      aria-hidden="true"
                    />
                    <span>{message.status.replaceAll("_", " ")}</span>
                  </div>
                )}
              </div>
            </article>
          ))}
          {notice && (
            <div className="thread-notice" role="alert">
              {notice}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
