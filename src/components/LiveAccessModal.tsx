"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import type { LiveAccessState } from "@/lib/studio-state";
import type { RuntimeProvider } from "@/types/studio";

type LiveAccessModalProps = {
  open: boolean;
  serverProvider: RuntimeProvider;
  liveAccess: LiveAccessState;
  initialError?: string;
  onClose: () => void;
  onUnlocked: () => Promise<void>;
  onLocked: () => Promise<void>;
};

export function LiveAccessModal({
  open,
  serverProvider,
  liveAccess,
  initialError = "",
  onClose,
  onUnlocked,
  onLocked,
}: LiveAccessModalProps) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState(initialError);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setPassword("");
      setShowPassword(false);
      setErrorMessage("");
      return;
    }
    setErrorMessage(initialError);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, initialError]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const isUnlocked = serverProvider === "fal" && liveAccess.unlocked;
  const serverSupportsLive = serverProvider === "fal";
  const authReady = liveAccess.serverLiveConfigured && liveAccess.passwordAuthConfigured;

  async function handleUnlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password || submitting) return;

    setSubmitting(true);
    setErrorMessage("");

    try {
      const response = await fetch("/api/auth/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });

      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setErrorMessage(data.error || "Unable to unlock Live Mode.");
        return;
      }

      setPassword("");
      setShowPassword(false);
      await onUnlocked();
      onClose();
    } catch {
      setErrorMessage("Network error while verifying access password.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLock() {
    if (submitting) return;
    setSubmitting(true);
    setErrorMessage("");
    try {
      await fetch("/api/auth/lock", { method: "POST" });
      await onLocked();
      onClose();
    } catch {
      setErrorMessage("Could not lock Live Mode session.");
    } finally {
      setSubmitting(false);
    }
  }

  const expiryLabel =
    isUnlocked && liveAccess.expiresAt
      ? new Date(liveAccess.expiresAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })
      : null;

  return (
    <div
      className="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-access-title"
      onClick={() => !submitting && onClose()}
    >
      <div className="access-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="lightbox-header">
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <strong id="live-access-title" style={{ fontSize: "13.5px" }}>
              Live fal.ai Mode Access
            </strong>
            <span className={isUnlocked ? "live-pill" : "mock-pill"}>
              {isUnlocked ? "Live Mode Unlocked" : "Demo Mode Active"}
            </span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close access dialog"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="access-dialog-body">
          <p className="access-dialog-copy">
            {isUnlocked
              ? "Your browser holds an authenticated HttpOnly Live Mode session. Requests in this session invoke the server-side fal Agent SDK."
              : "Public visitors always run in zero-credit Demo Mode. Enter the private access password to unlock real fal.ai generation for this session."}
          </p>

          {!serverSupportsLive ? (
            <div className="access-info-box" role="status">
              <strong>Demo Mode Only on This Server</strong>
              <span>
                The backend is configured in Mock Mode (zero external fal.ai API calls). Live Mode
                unlocking becomes available when the owner enables the fal provider and access
                credentials on the server.
              </span>
            </div>
          ) : !authReady ? (
            <div className="access-info-box" role="status">
              <strong>Live Mode Credentials Incomplete</strong>
              <span>
                {!liveAccess.serverLiveConfigured
                  ? "Server fal API credentials are not configured."
                  : "Server access authentication variables are not configured yet."}
              </span>
            </div>
          ) : isUnlocked ? (
            <div className="access-unlocked-card">
              <div className="access-unlocked-meta">
                <strong>Authenticated Live Session</strong>
                <span>
                  {expiryLabel
                    ? `Session active until ${expiryLabel}.`
                    : "Signed HttpOnly session active."}
                </span>
              </div>
              <div className="access-dialog-actions">
                <button
                  type="button"
                  className="access-secondary-btn"
                  onClick={onClose}
                  disabled={submitting}
                >
                  Continue in Live Mode
                </button>
                <button
                  type="button"
                  className="access-lock-btn"
                  onClick={() => void handleLock()}
                  disabled={submitting}
                >
                  {submitting ? "Locking…" : "Lock & Return to Demo Mode"}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleUnlock(e)} className="access-form">
              <label htmlFor="studioflow-access-password" className="access-label">
                Access Password
              </label>
              <div className="access-input-row">
                <input
                  id="studioflow-access-password"
                  ref={inputRef}
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  className="access-input"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errorMessage) setErrorMessage("");
                  }}
                  placeholder="Enter shared owner / evaluator password"
                  disabled={submitting}
                />
                <button
                  type="button"
                  className="access-toggle-btn"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>

              {errorMessage && (
                <div className="access-error" role="alert">
                  {errorMessage}
                </div>
              )}

              <div className="access-dialog-actions">
                <button
                  type="button"
                  className="access-secondary-btn"
                  onClick={onClose}
                  disabled={submitting}
                >
                  Stay in Demo Mode
                </button>
                <button
                  type="submit"
                  className="access-submit-btn"
                  disabled={!password || submitting}
                >
                  {submitting ? "Verifying…" : "Unlock Live Mode"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
