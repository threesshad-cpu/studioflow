"use client";

import { useEffect } from "react";
import { isVideoMedia, type AssetEntry } from "@/types/studio";

type MediaLightboxProps = {
  asset: AssetEntry | null;
  onClose: () => void;
};

export function MediaLightbox({ asset, onClose }: MediaLightboxProps) {
  useEffect(() => {
    if (!asset) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [asset, onClose]);

  if (!asset) return null;

  const video = isVideoMedia(asset.media);

  return (
    <div
      className="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Media preview"
      onClick={onClose}
    >
      <div className="lightbox-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="lightbox-header">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <strong style={{ fontSize: "12.5px" }}>
              {video ? "Video Preview" : "Image Preview"}
            </strong>
            {asset.isMock ? (
              <span className="mock-badge">DEV MOCK SAMPLE · NOT REAL AI</span>
            ) : (
              <span className="live-badge">
                LIVE AI · {asset.model ?? "fal-agent-sdk"}
              </span>
            )}
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close preview"
            autoFocus
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="lightbox-body">
          {video ? (
            <video
              src={asset.media.url}
              poster={asset.media.poster}
              controls
              playsInline
              preload="metadata"
            />
          ) : (
            <img
              src={asset.media.url}
              alt={asset.isMock ? "Local development mock sample" : "Generated creative result"}
            />
          )}
        </div>

        <div className="lightbox-footer">
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {asset.media.mime ?? (video ? "video" : "image")}
            {asset.media.width && asset.media.height
              ? ` · ${asset.media.width}×${asset.media.height}`
              : ""}
            {asset.prompt ? ` · "${asset.prompt}"` : ""}
          </span>
          <a
            href={asset.media.url}
            target="_blank"
            rel="noopener noreferrer"
            className="media-link"
          >
            Open media ↗
          </a>
        </div>
      </div>
    </div>
  );
}
