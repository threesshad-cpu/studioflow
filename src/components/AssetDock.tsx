"use client";

import { isVideoMedia, type AssetEntry } from "@/types/studio";

type AssetDockProps = {
  open: boolean;
  assets: AssetEntry[];
  selectedAssetId: string | null;
  onClose: () => void;
  onSelectAsset: (asset: AssetEntry) => void;
  onInspect: (asset: AssetEntry) => void;
  onReuseAsset: (asset: AssetEntry) => void;
};

export function AssetDock({
  open,
  assets,
  selectedAssetId,
  onClose,
  onSelectAsset,
  onInspect,
  onReuseAsset,
}: AssetDockProps) {
  if (!open) return null;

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

      {assets.length === 0 ? (
        <div className="asset-dock-empty">
          Generated images and video clips from this session will appear here for quick inspection and follow-up refinement.
        </div>
      ) : (
        <div className="asset-dock-list">
          {assets.map((asset, index) => {
            const video = isVideoMedia(asset.media);
            const thumbSrc = video ? asset.media.poster : asset.media.url;
            const isSelected = asset.id === selectedAssetId;

            return (
              <div
                className={`dock-card ${isSelected ? "selected" : ""}`}
                key={asset.id}
                onClick={() => onSelectAsset(asset)}
              >
                {asset.isMock ? (
                  <div className="media-mock-tag">DEV MOCK SAMPLE · NOT REAL AI</div>
                ) : (
                  <div className="media-live-tag">
                    LIVE AI · {asset.model ?? "fal-agent-sdk"}
                  </div>
                )}
                {thumbSrc ? (
                  <img
                    src={thumbSrc}
                    alt={
                      asset.isMock
                        ? `Mock sample asset ${index + 1}`
                        : `Generated asset ${index + 1}`
                    }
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
                      {video ? "VIDEO" : "IMAGE"}
                      {asset.media.width && asset.media.height
                        ? ` · ${asset.media.width}×${asset.media.height}`
                        : ` · #${index + 1}`}
                    </span>
                    {isSelected && <span className="dock-selected-tag">Selected</span>}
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
                      Reuse prompt
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
