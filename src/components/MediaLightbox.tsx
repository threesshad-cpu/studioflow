"use client";

import Image from "next/image";
import { useEffect } from "react";
import { downloadMediaAsset } from "@/lib/studio-state";
import { isVideoMedia, type AssetEntry } from "@/types/studio";

type MediaLightboxProps = {
  asset: AssetEntry | null;
  assets?: AssetEntry[];
  onSelectAsset?: (asset: AssetEntry) => void;
  onReuseAsset?: (asset: AssetEntry) => void;
  onClose: () => void;
};

export function MediaLightbox({
  asset,
  assets = [],
  onSelectAsset,
  onReuseAsset,
  onClose,
}: MediaLightboxProps) {
  const currentIdx = asset ? assets.findIndex((a) => a.id === asset.id) : -1;
  const hasMultiple = assets.length > 1 && currentIdx >= 0;

  useEffect(() => {
    if (!asset) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      } else if (hasMultiple && onSelectAsset && event.key === "ArrowRight") {
        onSelectAsset(assets[(currentIdx + 1) % assets.length]);
      } else if (hasMultiple && onSelectAsset && event.key === "ArrowLeft") {
        onSelectAsset(assets[(currentIdx - 1 + assets.length) % assets.length]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [asset, assets, currentIdx, hasMultiple, onClose, onSelectAsset]);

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
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <strong style={{ fontSize: "12.5px" }}>
              {video ? "Video Preview" : "Image Preview"}
            </strong>
            {hasMultiple && (
              <span className="lightbox-counter">
                {currentIdx + 1} / {assets.length}
              </span>
            )}
            {asset.isMock !== false ? (
              <span className="mock-badge">DEMO SAMPLE · SIMULATED GENERATION</span>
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
            <Image
              src={asset.media.url}
              alt={asset.isMock ? "Local development mock sample" : "Generated creative result"}
              width={asset.media.width ?? 1200}
              height={asset.media.height ?? 900}
              unoptimized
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
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexShrink: 0 }}>
            {hasMultiple && onSelectAsset && (
              <>
                <button
                  type="button"
                  className="media-inspect-btn"
                  onClick={() => onSelectAsset(assets[(currentIdx - 1 + assets.length) % assets.length])}
                  aria-label="Previous asset"
                >
                  ← Prev
                </button>
                <button
                  type="button"
                  className="media-inspect-btn"
                  onClick={() => onSelectAsset(assets[(currentIdx + 1) % assets.length])}
                  aria-label="Next asset"
                >
                  Next →
                </button>
              </>
            )}
            {onReuseAsset && (
              <button
                type="button"
                className="media-inspect-btn"
                onClick={() => onReuseAsset(asset)}
              >
                Reuse prompt
              </button>
            )}
            <button
              type="button"
              className="media-link"
              onClick={() => void downloadMediaAsset(asset.media.url, `${asset.id}.jpg`)}
            >
              Download ↓
            </button>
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
    </div>
  );
}
