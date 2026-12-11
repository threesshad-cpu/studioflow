"use client";

import Link from "next/link";
import { useRef } from "react";
import type { SessionRecord } from "@/types/studio";

type SessionSidebarProps = {
  collapsed: boolean;
  busy: boolean;
  isMockMode: boolean;
  dockOpen: boolean;
  assetCount: number;
  sessions: SessionRecord[];
  activeSessionId: string;
  activeProject: string;
  onSelectProject: (project: string) => void;
  onNewCreation: () => void;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onApplySkill: (promptText: string) => void;
  onToggleDock: () => void;
  onOpenGallery: () => void;
  onFocusThread: () => void;
  onToggleCollapse: () => void;
  onOpenAccessModal?: () => void;
};

const PROJECTS = [
  { id: "creative-agent", label: "Image studio (V1)", disabled: false },
  { id: "video-studio", label: "Video studio (V2)", disabled: true },
];

const PROMPT_STARTERS = [
  {
    id: "product-hero",
    name: "Studio product hero",
    description: "Dramatic rim lighting & glass reflections",
    prompt: "Create a cinematic product photo of a cobalt-blue perfume bottle on obsidian stone",
  },
  {
    id: "editorial-scene",
    name: "Editorial architecture",
    description: "Atmospheric daylight & soft clouds",
    prompt: "Make a dreamy editorial image of a glasshouse in the clouds at golden hour",
  },
  {
    id: "tokyo-night",
    name: "Tokyo night concept",
    description: "Rain-slicked reflections & neon contrast",
    prompt: "Create a cinematic night photograph of a futuristic electric car on rain-slicked Tokyo streets",
  },
];

export function SessionSidebar({
  collapsed,
  busy,
  isMockMode,
  dockOpen,
  assetCount,
  sessions,
  activeSessionId,
  activeProject,
  onSelectProject,
  onNewCreation,
  onSelectSession,
  onDeleteSession,
  onApplySkill,
  onToggleDock,
  onOpenGallery,
  onFocusThread,
  onToggleCollapse,
  onOpenAccessModal,
}: SessionSidebarProps) {
  const historyRef = useRef<HTMLDivElement>(null);

  return (
    <aside
      className={`spatial-sidebar ${collapsed ? "collapsed" : ""}`}
      aria-label="Workspace navigation"
    >
      <div className="sidebar-top">
        <Link href="/" className="brand" style={{ textDecoration: "none" }}>
          <span className="brand-mark" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M12 2L15.2 8.8L22 12L15.2 15.2L12 22L8.8 15.2L2 12L8.8 8.8L12 2Z" />
            </svg>
          </span>
          <span>StudioFlow</span>
        </Link>
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleCollapse}
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <line x1="9" y1="4" x2="9" y2="20" />
          </svg>
        </button>
      </div>

      <button
        type="button"
        className="new-creation-btn"
        onClick={onNewCreation}
        disabled={busy}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
        <span>New Session</span>
      </button>

      <div className="sidebar-scroll">
      <div className="rail-section">
        <div className="rail-label">Studio</div>
        <div className="rail-list">
          <button
            type="button"
            className="rail-item active"
            onClick={onFocusThread}
          >
            <span className="rail-item-main">
              <span aria-hidden="true">✦</span>
              <span className="rail-item-title">Creative Thread</span>
            </span>
          </button>
          <button
            type="button"
            className={`rail-item ${dockOpen ? "active" : ""}`}
            onClick={onToggleDock}
          >
            <span className="rail-item-main">
              <span aria-hidden="true">▧</span>
              <span className="rail-item-title">Asset Dock</span>
            </span>
            {assetCount > 0 && <span className="rail-item-meta">{assetCount}</span>}
          </button>
          <button
            type="button"
            className="rail-item"
            disabled={assetCount === 0}
            style={assetCount === 0 ? { opacity: 0.45, cursor: "not-allowed" } : undefined}
            title={assetCount === 0 ? "Generate or load an asset to inspect in Gallery" : "Open Gallery preview"}
            onClick={onOpenGallery}
          >
            <span className="rail-item-main">
              <span aria-hidden="true">▤</span>
              <span className="rail-item-title">Gallery</span>
            </span>
          </button>
          <button
            type="button"
            className="rail-item"
            onClick={() => historyRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })}
          >
            <span className="rail-item-main">
              <span aria-hidden="true">◷</span>
              <span className="rail-item-title">History</span>
            </span>
            {sessions.length > 0 && <span className="rail-item-meta">{sessions.length}</span>}
          </button>
        </div>
      </div>

      <div className="rail-section">
        <div className="rail-label">Workspace</div>
        <div className="rail-list">
          {PROJECTS.map((project) => (
            <button
              type="button"
              key={project.id}
              disabled={project.disabled}
              title={project.disabled ? "Planned for Version 2" : "Active V1 image workspace"}
              className={`rail-item ${activeProject === project.id ? "active" : ""}`}
              style={project.disabled ? { opacity: 0.45, cursor: "not-allowed" } : undefined}
              onClick={() => !project.disabled && onSelectProject(project.id)}
            >
              <span className="rail-item-main">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <polygon points="12 2 2 7 12 12 22 7 12 2" />
                  <polyline points="2 17 12 22 22 17" />
                </svg>
                <span className="rail-item-title">{project.label}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="rail-section" ref={historyRef}>
        <div className="rail-label">Recent sessions</div>
        <div className="rail-list">
          {sessions.length === 0 ? (
            <div className="rail-item" style={{ cursor: "default" }}>
              <span className="rail-item-title" style={{ color: "var(--text-muted)" }}>
                No saved sessions yet
              </span>
            </div>
          ) : (
            sessions.map((session) => (
              <div
                key={session.id}
                className={`rail-item ${session.id === activeSessionId ? "active" : ""}`}
                style={{ paddingRight: "6px" }}
              >
                <button
                  type="button"
                  className="rail-item-main"
                  style={{ background: "transparent", border: 0, color: "inherit", padding: 0, textAlign: "left" }}
                  onClick={() => onSelectSession(session.id)}
                  title={session.title}
                >
                  <span className="rail-item-title">{session.title}</span>
                </button>
                <span className="rail-item-meta">{session.messages.length}</span>
                <button
                  type="button"
                  className="session-delete"
                  onClick={() => onDeleteSession(session.id)}
                  aria-label={`Delete session ${session.title}`}
                  title="Remove session"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rail-section">
        <div className="rail-label">Prompt starters</div>
        <div className="rail-list">
          {PROMPT_STARTERS.map((starter) => (
            <button
              type="button"
              key={starter.id}
              className="skill-chip"
              onClick={() => onApplySkill(starter.prompt)}
            >
              <strong>{starter.name}</strong>
              <span>{starter.description}</span>
            </button>
          ))}
        </div>
      </div>
      </div>

      <div className="sidebar-footer">
        <div className="workspace-avatar" aria-hidden="true">
          {isMockMode ? "D" : "N"}
        </div>
        <div className="workspace-meta">
          <strong>{isMockMode ? "Demo Mode — Simulated Generation" : "Live fal.ai Mode"}</strong>
          <small>
            {isMockMode
              ? "Local demo assets · Zero API calls"
              : "Authenticated Live Session · Credits apply"}
          </small>
        </div>
        {onOpenAccessModal && (
          <button
            type="button"
            className="sidebar-access-btn"
            onClick={onOpenAccessModal}
            title={isMockMode ? "Unlock Live Mode" : "Lock Live Mode"}
            aria-label={isMockMode ? "Unlock Live Mode" : "Lock Live Mode"}
          >
            {isMockMode ? "Unlock" : "Lock"}
          </button>
        )}
      </div>
    </aside>
  );
}
