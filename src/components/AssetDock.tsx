"use client";

import Image from "next/image";
import { useState } from "react";
import { downloadMediaAsset } from "@/lib/studio-state";
import { isVideoMedia, type AssetEntry } from "@/types/studio";

type AssetFilter = "all" | "images" | "mock";

type AssetDockProps = {
  open: boolean;
  assets: AssetEntry[];
  selectedAssetId: string | null;
  onClose: () => void;
  onSelectAsset: (asset: AssetEntry) => void;
  onInspect: (asset: AssetEntry) => void;
  onReuseAsset: (asset: AssetEntry) => void;
  onNewCreation?: () => void;
};

export function AssetDock({
  open,
  assets,
  selectedAssetId,
  onClose,
  onSelectAsset,
  onInspect,
  onReuseAsset,
  onNewCreation,
}: AssetDockProps) {
  const [filter, setFilter] = useState<AssetFilter>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  if (!open) return null;

  const selectedAsset =
    assets.find((a) => a.id === selectedAssetId) ?? assets[assets.length - 1] ?? null;

  function handleCopyPrompt(asset: AssetEntry) {
    if (!asset.prompt || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(asset.prompt).then(() => {
      setCopiedId(asset.id);
      setTimeout(() => setCopiedId((prev) => (prev === asset.id ? null : prev)), 1500);
    });
  }

  const filteredAssets = assets.filter((asset) => {
    if (filter === "images") return !isVideoMedia(asset.media);
    if (filter === "mock") return asset.isMock !== false;
    return true;
  });

  return (
    <aside className="asset-dock" aria-label="Session assets">
      <div className="asset-dock-header">
        <span className="asset-dock-title">Session assets ({assets.length})</span>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="Close asset dock"
          title="Close asset dock"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {assets.length > 0 && (
        <div className="asset-dock-filters" role="tablist" aria-label="Filter session assets">
          {(
            [
              { id: "all", label: `All (${assets.length})` },
              { id: "images", label: "Images" },
              { id: "mock", label: "Mock" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              className={`dock-filter-btn ${filter === tab.id ? "active" : ""}`}
              onClick={() => setFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {assets.length === 0 ? (
        <div className="asset-dock-empty">
          <div className="asset-dock-empty-icon" aria-hidden="true">+</div>
          <strong>No assets yet</strong>
          <span>
            Generated images and mock samples from this session will appear here for inspection and
            prompt reuse.
          </span>
        </div>
      ) : filteredAssets.length === 0 ? (
        <div className="asset-dock-empty">
          <strong>No matching assets</strong>
          <span>Switch to All to view every item in this session.</span>
        </div>
      ) : (
        <div className="asset-dock-list">
          {filteredAssets.map((asset, index) => {
            const video = isVideoMedia(asset.media);
            const thumbSrc = video ? asset.media.poster : asset.media.url;
            const isSelected = asset.id === selectedAssetId;

            return (
              <div
                className={`dock-card ${isSelected ? "selected" : ""}`}
                key={asset.id}
                onClick={() => onSelectAsset(asset)}
              >
                {asset.isMock !== false ? (
                  <div className="media-mock-tag dock-card-tag" title="Demo Sample — Simulated Generation">
                    DEMO · SIMULATED
                  </div>
                ) : (
                  <div className="media-live-tag dock-card-tag" title="Live fal.ai generation">
                    LIVE AI
                  </div>
                )}
                {thumbSrc ? (
                  <Image
                    src={thumbSrc}
                    alt={
                      asset.isMock !== false
                        ? `Mock sample asset ${index + 1}`
                        : `Generated asset ${index + 1}`
                    }
                    width={asset.media.width ?? 640}
                    height={asset.media.height ?? 400}
                    unoptimized
                    className="dock-thumb"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectAsset(asset);
                      onInspect(asset);
                    }}
                  />
                ) : (
                  <video
                    src={asset.media.url}
                    className="dock-thumb"
                    muted
                    playsInline
                    preload="metadata"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectAsset(asset);
                      onInspect(asset);
                    }}
                  />
                )}
                <div className="dock-card-body">
                  <div className="dock-card-meta">
                    <span>
                      {video ? "VID" : "IMG"}
                      {asset.media.width && asset.media.height
                        ? ` · ${asset.media.width}×${asset.media.height}`
                        : ` · #${index + 1}`}
                    </span>
                    {isSelected && <span className="dock-selected-tag">Active</span>}
                  </div>
                  <div className="dock-card-actions">
                    <button
                      type="button"
                      className="dock-action-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectAsset(asset);
                        onInspect(asset);
                      }}
                    >
                      Inspect
                    </button>
                    <button
                      type="button"
                      className="dock-action-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectAsset(asset);
                        onReuseAsset(asset);
                      }}
                    >
                      Reuse
                    </button>
                    <button
                      type="button"
                      className="dock-action-btn"
                      style={{ flex: "0 0 auto", padding: "4px 8px" }}
                      onClick={(e) => {
                        e.stopPropagation();
                        void downloadMediaAsset(asset.media.url, `${asset.id}.jpg`);
                      }}
                      title={asset.isMock !== false ? "Download local demo asset" : "Download generated asset"}
                      aria-label={asset.isMock !== false ? "Download local demo asset" : "Download generated asset"}
                    >
                      ↓
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {onNewCreation && (
            <button
              type="button"
              className="dock-add-tile"
              onClick={onNewCreation}
              aria-label="Start new creation"
              title="Start new creation"
            >
              <span>+</span>
              <small>New</small>
            </button>
          )}
        </div>
      )}

      {selectedAsset && (
        <div className="asset-details-card" aria-label="Selected asset details">
          <div className="asset-details-title">Asset Details</div>
          <div className="asset-details-row">
            <span>Name</span>
            <strong>{selectedAsset.media.url.split("/").pop() || selectedAsset.id}</strong>
          </div>
          <div className="asset-details-row">
            <span>Type</span>
            <strong>
              {isVideoMedia(selectedAsset.media)
                ? selectedAsset.isMock !== false
                  ? "Video (Demo)"
                  : "Video (Live AI)"
                : selectedAsset.isMock !== false
                  ? "Image (Demo)"
                  : "Image (Live AI)"}
            </strong>
          </div>
          <div className="asset-details-row">
            <span>Dimensions</span>
            <strong>
              {selectedAsset.media.width && selectedAsset.media.height
                ? `${selectedAsset.media.width} × ${selectedAsset.media.height}`
                : selectedAsset.isMock !== false
                  ? "Local Demo Asset"
                  : "Not reported by provider"}
            </strong>
          </div>
          {selectedAsset.isMock === false && selectedAsset.model && (
            <div className="asset-details-row">
              <span>Provider</span>
              <strong>{selectedAsset.model}</strong>
            </div>
          )}
          {selectedAsset.prompt && (
            <div className="asset-details-prompt">
              <div className="asset-details-prompt-head">
                <span>Prompt</span>
                <button
                  type="button"
                  className="copy-prompt-btn"
                  onClick={() => handleCopyPrompt(selectedAsset)}
                >
                  {copiedId === selectedAsset.id ? "Copied ✓" : "Copy"}
                </button>
              </div>
              <p>{selectedAsset.prompt}</p>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
