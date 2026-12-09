"use client";

import { RefObject, useState } from "react";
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

const INSPIRATION_PROMPTS = [
  "Create a cinematic product photo of a cobalt-blue perfume bottle",
  "Make a dreamy editorial image of a glasshouse in the clouds",
  "Create a cinematic night photograph of a futuristic electric car on rain-slicked Tokyo streets",
];

function VideoPreview({ media, isMock }: { media: MediaItem; isMock: boolean }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="video-fallback">
        {media.poster ? (
          <img
            src={media.poster}
            alt={isMock ? "Local mock video poster" : "Video preview thumbnail"}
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
  scrollRef: RefObject<HTMLDivElement | null>;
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
};

export function CreativeThread({
  messages,
  busy,
  notice,
  selectedAssetId,
  scrollRef,
  onSelectInspiration,
  onSubmitClarification,
  onSelectAsset,
  onInspectAsset,
  onReuseAsset,
}: CreativeThreadProps) {
  const hasMessages = messages.length > 0;

  return (
    <div className="canvas-scroll" ref={scrollRef}>
      {!hasMessages ? (
        <div className="welcome-stage">
          <div className="welcome-eyebrow">
            <span className="welcome-eyebrow-dot" aria-hidden="true" />
            <span>Spatial Creative Agent</span>
          </div>
          <h1 className="welcome-title">
            Direct <em>imagery &amp; motion</em>
            <br />
            in one fluid studio.
          </h1>
          <p className="welcome-subtitle">
            Describe your creative goal. StudioFlow plans the generation steps, clarifies missing
            direction when needed, and brings images and video into your workspace.
          </p>

          <div className="inspiration-label">Starting directions</div>
          <div className="inspiration-grid">
            {INSPIRATION_PROMPTS.map((item, index) => (
              <button
                type="button"
                key={item}
                className="inspiration-card"
                onClick={() => onSelectInspiration(item)}
              >
                <span className="inspiration-index">0{index + 1}</span>
                <span>{item}</span>
              </button>
            ))}
          </div>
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
                    <strong>Request error</strong>
                    <span>{message.errorText}</span>
                  </div>
                )}

                {message.artifacts && message.artifacts.length > 0 && (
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
                            {entry.isMock ? (
                              <div className="media-mock-tag">DEV MOCK SAMPLE · NOT REAL AI</div>
                            ) : (
                              <div className="media-live-tag">
                                LIVE AI · {entry.model ?? "fal-agent-sdk"}
                                {entry.media.width && entry.media.height
                                  ? ` · ${entry.media.width}×${entry.media.height}`
                                  : ""}
                              </div>
                            )}
                            <div className="media-frame">
                              {isVideoMedia(entry.media) ? (
                                <VideoPreview media={entry.media} isMock={entry.isMock} />
                              ) : (
                                <img
                                  src={entry.media.url}
                                  alt={
                                    entry.isMock
                                      ? "Local development mock sample"
                                      : entry.prompt || "Generated creative result"
                                  }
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
