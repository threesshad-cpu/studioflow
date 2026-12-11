"use client";

import type { HealthState, RuntimeProvider } from "@/types/studio";

type SpatialHeaderProps = {
  sidebarCollapsed: boolean;
  dockOpen: boolean;
  assetCount: number;
  projectLabel: string;
  sessionTitle: string;
  runtimeProvider: RuntimeProvider;
  healthStatus: HealthState;
  healthLabel: string;
  healthMessage: string;
  liveUnlocked?: boolean;
  onOpenAccessModal?: () => void;
  onToggleSidebar: () => void;
  onToggleDock: () => void;
};

export function SpatialHeader({
  sidebarCollapsed,
  dockOpen,
  assetCount,
  projectLabel,
  sessionTitle,
  runtimeProvider,
  healthStatus,
  healthLabel,
  healthMessage,
  liveUnlocked = false,
  onOpenAccessModal,
  onToggleSidebar,
  onToggleDock,
}: SpatialHeaderProps) {
  const providerBadge =
    runtimeProvider === "fal"
      ? {
          className: "live-pill",
          label: "Live fal.ai Mode",
          title: "Live fal.ai Mode: requests run via the server-side @fal-ai/client Agent SDK.",
        }
      : runtimeProvider === "mock"
        ? {
            className: "mock-pill",
            label: "Demo Mode — Simulated Generation",
            title: "Demo Mode — Simulated Generation: local demo assets are used with zero external AI calls.",
          }
        : healthStatus === "error"
          ? {
              className: "unknown-pill",
              label: "Provider status unavailable",
              title: "Could not verify which backend provider is active.",
            }
          : {
              className: "unknown-pill",
              label: "Checking provider...",
              title: "Checking active backend provider...",
            };

  return (
    <header className="spatial-header">
      <div className="header-left">
        {sidebarCollapsed && (
          <button
            type="button"
            className="icon-btn"
            onClick={onToggleSidebar}
            aria-label="Open sidebar"
            title="Open sidebar"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <line x1="9" y1="4" x2="9" y2="20" />
            </svg>
          </button>
        )}
        <div className="header-breadcrumb">
          <span>{projectLabel}</span>
          <span aria-hidden="true">/</span>
          <strong>{sessionTitle}</strong>
        </div>
      </div>

      <div className="header-right">
        <span className={providerBadge.className} title={providerBadge.title}>
          {providerBadge.label}
        </span>
        <div
          className={`health-pill ${healthStatus}`}
          title={healthMessage}
          role="status"
          aria-live="polite"
        >
          <span className="health-dot" aria-hidden="true" />
          <span>{healthLabel}</span>
        </div>
        {onOpenAccessModal && (
          <button
            type="button"
            className={`access-header-btn ${liveUnlocked ? "unlocked" : ""}`}
            onClick={onOpenAccessModal}
            aria-label={liveUnlocked ? "Manage or lock Live Mode" : "Unlock Live Mode"}
            title={
              liveUnlocked
                ? "Authenticated Live fal.ai Mode — click to lock"
                : "Unlock Live fal.ai Mode with access password"
            }
          >
            <span aria-hidden="true">{liveUnlocked ? "🔓" : "🔒"}</span>
            <span>{liveUnlocked ? "Live · Lock" : "Unlock Live"}</span>
          </button>
        )}
        <button
          type="button"
          className={`dock-toggle-btn ${dockOpen ? "active" : ""}`}
          onClick={onToggleDock}
          aria-expanded={dockOpen}
          aria-label="Toggle asset dock"
        >
          <span>Assets</span>
          <span className="dock-count">{assetCount}</span>
        </button>
      </div>
    </header>
  );
}
