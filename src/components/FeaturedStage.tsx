"use client";

import Image from "next/image";
import { downloadMediaAsset } from "@/lib/studio-state";
import { isVideoMedia, type AssetEntry } from "@/types/studio";

type FeaturedStageProps = {
  assets: AssetEntry[];
  selectedAssetId: string | null;
  busy?: boolean;
  onSelectAsset: (asset: AssetEntry) => void;
  onInspectAsset: (asset: AssetEntry) => void;
  onReuseAsset: (asset: AssetEntry) => void;
  onRegenerate?: (asset: AssetEntry) => void;
};

/**
 * Center-right featured preview canvas with halo backdrop and thumbnail carousel
 * for reviewing generated or sample assets beside the conversation thread.
 */
export function FeaturedStage({
  assets,
  selectedAssetId,
  busy = false,
  onSelectAsset,
  onInspectAsset,
  onReuseAsset,
  onRegenerate,
}: FeaturedStageProps) {
  if (assets.length === 0) return null;

  const activeIdx = Math.max(
    0,
    assets.findIndex((a) => a.id === selectedAssetId)
  );
  const current = assets[activeIdx] ?? assets[assets.length - 1];
  const video = isVideoMedia(current.media);

  const stepAsset = (delta: number) => {
    const nextIdx = (activeIdx + delta + assets.length) % assets.length;
    onSelectAsset(assets[nextIdx]);
  };

  return (
    <section className="featured-stage" aria-label="Featured asset preview">
      <div className="featured-stage-card">
        <div className="featured-stage-topbar">
          {current.isMock !== false ? (
            <span className="mock-badge">
              {video ? "VIDEO" : "IMAGE (V1)"} · Simulated Demo
            </span>
          ) : (
            <span className="live-badge">
              LIVE AI · {current.model ?? "fal-agent-sdk"}
            </span>
          )}
          <div className="featured-stage-actions">
            <button
              type="button"
              className="media-inspect-btn"
              onClick={() => onReuseAsset(current)}
              title="Reuse this prompt"
            >
              Reuse prompt
            </button>
            <button
              type="button"
              className="media-inspect-btn"
              onClick={() => onInspectAsset(current)}
              aria-label="Open full-screen preview"
              title="Inspect full screen"
            >
              ⛶ Expand
            </button>
          </div>
        </div>

        <div className="featured-stage-viewport">
          <div className="featured-stage-halo" aria-hidden="true" />
          <div
            className="featured-stage-media"
            onClick={() => onInspectAsset(current)}
            role="button"
            tabIndex={0}
            aria-label="Inspect active visual in full screen"
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onInspectAsset(current);
              }
            }}
          >
            {video ? (
              <video
                src={current.media.url}
                poster={current.media.poster}
                controls
                playsInline
                preload="metadata"
              />
            ) : (
              <Image
                src={current.media.url}
                alt={
                  current.isMock
                    ? "Local development mock sample"
                    : current.prompt || "Generated creative result"
                }
                width={current.media.width ?? 1200}
                height={current.media.height ?? 780}
                unoptimized
              />
            )}
          </div>
        </div>

        <div className="featured-stage-meta">
          <span className="featured-stage-prompt">
            {current.prompt
              ? `"${current.prompt}"`
              : current.isMock !== false
                ? "Selected demo asset"
                : "Selected live asset"}
          </span>
          <div className="featured-stage-meta-links">
            <button
              type="button"
              className="media-link"
              onClick={() => void downloadMediaAsset(current.media.url, `${current.id}.jpg`)}
            >
              Download ↓
            </button>
            <a
              href={current.media.url}
              target="_blank"
              rel="noreferrer"
              className="media-link"
            >
              Open ↗
            </a>
          </div>
        </div>

        <div className="featured-variations-header">
          <span>Variations ({assets.length})</span>
          {onRegenerate && current.prompt && (
            <button
              type="button"
              className="media-inspect-btn"
              disabled={busy}
              onClick={() => onRegenerate(current)}
              title="Re-run simulated generation with this prompt"
            >
              ↻ Regenerate
            </button>
          )}
        </div>

        {assets.length > 1 && (
          <div className="featured-carousel-row">
            <button
              type="button"
              className="carousel-arrow-btn"
              onClick={() => stepAsset(-1)}
              aria-label="Previous asset"
            >
              ‹
            </button>
            <div className="featured-carousel-thumbs" role="listbox" aria-label="Session asset carousel">
              {assets.map((asset, idx) => {
                const isSelected = asset.id === current.id;
                const isVid = isVideoMedia(asset.media);
                const thumbSrc = isVid ? asset.media.poster : asset.media.url;
                return (
                  <button
                    key={asset.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`featured-thumb-btn ${isSelected ? "active" : ""}`}
                    onClick={() => onSelectAsset(asset)}
                    aria-label={`Select asset ${idx + 1}`}
                  >
                    {thumbSrc ? (
                      <Image
                        src={thumbSrc}
                        alt=""
                        width={96}
                        height={60}
                        unoptimized
                      />
                    ) : (
                      <span className="featured-thumb-video">VID</span>
                    )}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="carousel-arrow-btn"
              onClick={() => stepAsset(1)}
              aria-label="Next asset"
            >
              ›
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
