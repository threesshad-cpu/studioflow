"use client";

import { FormEvent, KeyboardEvent } from "react";
import type { AspectRatioOption, OutputModeOption } from "@/types/studio";

type FloatingComposerProps = {
  prompt: string;
  busy: boolean;
  hasMessages: boolean;
  isMockMode: boolean;
  aspectRatio: AspectRatioOption;
  outputMode: OutputModeOption;
  onChangePrompt: (value: string) => void;
  onChangeAspectRatio: (ratio: AspectRatioOption) => void;
  onChangeOutputMode: (mode: OutputModeOption) => void;
  onClearPrompt: () => void;
  onSubmit: () => void;
};

const RATIOS: AspectRatioOption[] = ["auto", "1:1", "16:9", "9:16"];
const MODES: { id: OutputModeOption; label: string; disabled?: boolean }[] = [
  { id: "auto", label: "Auto" },
  { id: "image", label: "Image" },
  { id: "video", label: "Video · Soon", disabled: true },
];

export function FloatingComposer({
  prompt,
  busy,
  hasMessages,
  isMockMode,
  aspectRatio,
  outputMode,
  onChangePrompt,
  onChangeAspectRatio,
  onChangeOutputMode,
  onClearPrompt,
  onSubmit,
}: FloatingComposerProps) {
  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      onSubmit();
    }
  }

  return (
    <form className="floating-composer" onSubmit={handleFormSubmit}>
      <textarea
        className="composer-textarea"
        aria-label="Creative prompt"
        value={prompt}
        onChange={(e) => onChangePrompt(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={
          hasMessages
            ? "Describe a refinement, answer the agent, or start a new direction…"
            : "Describe what you want to create…"
        }
        rows={hasMessages ? 2 : 3}
      />

      <div className="composer-controls">
        <div className="composer-pills">
          <div
            className="pill-group"
            role="group"
            aria-label="Output mode"
            title={
              isMockMode
                ? "Image-first V1 mode (Video planned for V2)"
                : "Image-first V1 mode — fal Agent SDK orchestrates image generation"
            }
          >
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={m.disabled}
                title={m.disabled ? "Video generation is planned for Version 2" : undefined}
                className={`pill-btn ${outputMode === m.id ? "active" : ""}`}
                onClick={() => !m.disabled && onChangeOutputMode(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div
            className="pill-group"
            role="group"
            aria-label="Aspect ratio"
            title={
              isMockMode
                ? "UI preference only in mock mode"
                : "Forwarded via fal.generation_settings_overrides.preferences.aspect_ratio"
            }
          >
            {RATIOS.map((r) => (
              <button
                key={r}
                type="button"
                className={`pill-btn ${aspectRatio === r ? "active" : ""}`}
                onClick={() => onChangeAspectRatio(r)}
              >
                {r === "auto" ? "Ratio: Auto" : r}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="attach-disabled-btn"
            disabled
            title="Reference image uploads are planned for Version 2"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
            <span>Attach · Soon</span>
          </button>

          <span className="composer-ui-note">
            {isMockMode
              ? "Mock mode · sample assets only"
              : "fal Agent SDK · ratio preference supported"}
          </span>
        </div>

        <div className="composer-actions">
          <span className="composer-hint">Enter to send · Shift + Enter newline</span>
          {prompt.length > 0 && (
            <button
              type="button"
              className="clear-btn"
              onClick={onClearPrompt}
              disabled={busy}
            >
              Clear
            </button>
          )}
          <button
            type="submit"
            className="send-btn"
            disabled={!prompt.trim() || busy}
            aria-label="Send prompt"
          >
            {busy ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                <circle cx="12" cy="12" r="9" strokeDasharray="40 20" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                <line x1="12" y1="19" x2="12" y2="5" />
                <polyline points="5 12 12 5 19 12" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </form>
  );
}
