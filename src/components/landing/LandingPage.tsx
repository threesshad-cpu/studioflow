"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  CLARIFY_BRANCHES,
  DESCRIBE_BRIEFS,
  GALLERY_ARTWORKS,
  STORY_STAGES,
  type StoryStageId,
} from "@/components/landing/nexusData";
import { hashToStageId } from "@/lib/story-navigation";
import styles from "@/components/landing/nexus3d.module.css";

const NexusCanvas3D = dynamic(
  () => import("@/components/landing/NexusCanvas3D").then((m) => m.NexusCanvas3D),
  { ssr: false }
);

const WORKFLOW_PREVIEW_STEPS = [
  { label: "Understanding prompt", state: "done" as const },
  { label: "Refining creative direction", state: "done" as const },
  { label: "Preparing composition", state: "done" as const },
  { label: "Simulated generation", state: "active" as const },
  { label: "Demo output", state: "pending" as const },
];

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

function getInitialStageIndex(): number {
  if (typeof window === "undefined") return 0;
  const stageId = hashToStageId(window.location.hash);
  if (!stageId) return 0;
  const idx = STORY_STAGES.findIndex((stage) => stage.id === stageId);
  return idx >= 0 ? idx : 0;
}

export function LandingPage() {
  const [activeStageIdx, setActiveStageIdx] = useState<number>(0);
  const [selectedBriefIdx, setSelectedBriefIdx] = useState(0);
  const [customBrief, setCustomBrief] = useState(DESCRIBE_BRIEFS[0].prompt);
  const [selectedBranchIdx, setSelectedBranchIdx] = useState(0);
  const [selectedArtworkIdx, setSelectedArtworkIdx] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [enteringStudio, setEnteringStudio] = useState(false);

  const [clientReady, setClientReady] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [webglDisabled, setWebglDisabled] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const [indicatorRect, setIndicatorRect] = useState({ left: 4, width: 64, ready: false });

  const topNavBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const scrollProgressRef = useRef(0);
  const activeStageIdxRef = useRef(0);
  const wheelLockUntilRef = useRef(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const handleWebglFallback = useCallback(() => {
    setWebglDisabled(true);
  }, []);

  const goToStage = useCallback((stageId: StoryStageId, pushHistory = true) => {
    const idx = STORY_STAGES.findIndex((stage) => stage.id === stageId);
    if (idx < 0) return;

    setMobileMenuOpen(false);
    activeStageIdxRef.current = idx;
    setActiveStageIdx(idx);
    scrollProgressRef.current =
      STORY_STAGES.length > 1 ? idx / (STORY_STAGES.length - 1) : 0;

    if (pushHistory && typeof window !== "undefined") {
      const nextHash = `#${stageId}`;
      if (window.location.hash !== nextHash) {
        window.history.pushState({ stageId }, "", nextHash);
      }
    }
  }, []);

  // Measure moving top navigation pill position whenever active stage changes
  useEffect(() => {
    const syncIndicator = () => {
      const activeBtn = topNavBtnRefs.current[activeStageIdx];
      if (!activeBtn) return;
      setIndicatorRect({
        left: activeBtn.offsetLeft,
        width: activeBtn.offsetWidth,
        ready: activeBtn.offsetWidth > 0,
      });
    };
    syncIndicator();
    window.addEventListener("resize", syncIndicator, { passive: true });
    return () => window.removeEventListener("resize", syncIndicator);
  }, [activeStageIdx]);

  // Detect viewport size, reduced-motion, initial hash, and tab visibility before first paint
  useIsomorphicLayoutEffect(() => {
    if (typeof window === "undefined") return;

    const mqMobile = window.matchMedia("(max-width: 920px)");
    const mqReduced = window.matchMedia("(prefers-reduced-motion: reduce)");

    const updateEnv = () => {
      setIsMobile(mqMobile.matches);
      setReducedMotion(mqReduced.matches);
    };
    updateEnv();

    const initialIdx = getInitialStageIndex();
    if (initialIdx !== activeStageIdxRef.current) {
      activeStageIdxRef.current = initialIdx;
      setActiveStageIdx(initialIdx);
      scrollProgressRef.current =
        STORY_STAGES.length > 1 ? initialIdx / (STORY_STAGES.length - 1) : 0;
    }
    setClientReady(true);

    mqMobile.addEventListener("change", updateEnv);
    mqReduced.addEventListener("change", updateEnv);

    const onVisibility = () => setTabHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      mqMobile.removeEventListener("change", updateEnv);
      mqReduced.removeEventListener("change", updateEnv);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Sync URL hashes on browser Back/Forward (popstate) and hashchange
  useEffect(() => {
    if (typeof window === "undefined") return;

    const syncHash = () => {
      const resolvedId = hashToStageId(window.location.hash) ?? "enter";
      goToStage(resolvedId, false);
    };

    window.addEventListener("hashchange", syncHash);
    window.addEventListener("popstate", syncHash);
    return () => {
      window.removeEventListener("hashchange", syncHash);
      window.removeEventListener("popstate", syncHash);
    };
  }, [goToStage]);

  // Mouse-wheel & vertical touch-swipe stepping between the 5 3D stages (page itself never scrolls)
  useEffect(() => {
    if (typeof window === "undefined") return;

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      if (Math.abs(event.deltaY) < 18) return;
      event.preventDefault();

      const now = performance.now();
      if (now < wheelLockUntilRef.current) return;
      wheelLockUntilRef.current = now + 520;

      const delta = event.deltaY > 0 ? 1 : -1;
      const nextIdx = Math.max(
        0,
        Math.min(STORY_STAGES.length - 1, activeStageIdxRef.current + delta)
      );
      if (nextIdx !== activeStageIdxRef.current) {
        goToStage(STORY_STAGES[nextIdx].id, true);
      }
    };

    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!touch) return;
      touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    };

    const onTouchEnd = (event: TouchEvent) => {
      const start = touchStartRef.current;
      touchStartRef.current = null;
      if (!start) return;
      const touch = event.changedTouches[0];
      if (!touch) return;

      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dy) < 48 || Math.abs(dy) < Math.abs(dx) * 1.4) return;

      const delta = dy < 0 ? 1 : -1;
      const nextIdx = Math.max(
        0,
        Math.min(STORY_STAGES.length - 1, activeStageIdxRef.current + delta)
      );
      if (nextIdx !== activeStageIdxRef.current) {
        goToStage(STORY_STAGES[nextIdx].id, true);
      }
    };

    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, [goToStage]);

  // Keyboard shortcuts: 1-5 jump to stage, ArrowDown/Up move stages, ArrowLeft/Right cycle gallery in Inspect (or step stages elsewhere), Escape -> close mobile menu or return to Enter
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.isContentEditable ||
        target?.closest("input, textarea, select, [contenteditable='true'], [role='slider']")
      ) {
        return;
      }
      if (e.key >= "1" && e.key <= "5") {
        const stage = STORY_STAGES[Number(e.key) - 1];
        if (stage) goToStage(stage.id, true);
      } else if (e.key === "ArrowDown" || e.key === "PageDown") {
        const nextStage = STORY_STAGES[Math.min(STORY_STAGES.length - 1, activeStageIdx + 1)];
        if (nextStage && nextStage.id !== STORY_STAGES[activeStageIdx]?.id) {
          e.preventDefault();
          goToStage(nextStage.id, true);
        }
      } else if (e.key === "ArrowUp" || e.key === "PageUp") {
        const prevStage = STORY_STAGES[Math.max(0, activeStageIdx - 1)];
        if (prevStage && prevStage.id !== STORY_STAGES[activeStageIdx]?.id) {
          e.preventDefault();
          goToStage(prevStage.id, true);
        }
      } else if (e.key === "ArrowRight") {
        if (STORY_STAGES[activeStageIdx]?.id === "inspect") {
          setSelectedArtworkIdx((prev) => (prev + 1) % GALLERY_ARTWORKS.length);
        } else {
          const nextStage = STORY_STAGES[Math.min(STORY_STAGES.length - 1, activeStageIdx + 1)];
          if (nextStage && nextStage.id !== STORY_STAGES[activeStageIdx]?.id) {
            goToStage(nextStage.id, true);
          }
        }
      } else if (e.key === "ArrowLeft") {
        if (STORY_STAGES[activeStageIdx]?.id === "inspect") {
          setSelectedArtworkIdx((prev) => (prev - 1 + GALLERY_ARTWORKS.length) % GALLERY_ARTWORKS.length);
        } else {
          const prevStage = STORY_STAGES[Math.max(0, activeStageIdx - 1)];
          if (prevStage && prevStage.id !== STORY_STAGES[activeStageIdx]?.id) {
            goToStage(prevStage.id, true);
          }
        }
      } else if (e.key === "Escape") {
        if (mobileMenuOpen) setMobileMenuOpen(false);
        else goToStage("enter", true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeStageIdx, mobileMenuOpen, goToStage]);

  const activeStage = STORY_STAGES[activeStageIdx] ?? STORY_STAGES[0];
  const activeBrief = DESCRIBE_BRIEFS[selectedBriefIdx] ?? DESCRIBE_BRIEFS[0];
  const activeBranch = CLARIFY_BRANCHES[selectedBranchIdx] ?? CLARIFY_BRANCHES[0];
  const activeArtwork = GALLERY_ARTWORKS[selectedArtworkIdx] ?? GALLERY_ARTWORKS[0];
  const fallbackSrc =
    activeStage.id === "describe"
      ? selectedBriefIdx === 1
        ? "/samples/cobalt-perfume.svg"
        : selectedBriefIdx === 2
          ? "/images/hero-island.jpg"
          : "/samples/glasshouse-clouds.svg"
      : activeStage.id === "generate"
        ? "/samples/cobalt-perfume.svg"
        : activeStage.id === "inspect"
          ? activeArtwork.src
          : "/images/hero-island.jpg";

  return (
    <div className={styles.root}>
      {/* Immediate Midnight Sapphire atmospheric backdrop */}
      <div
        className={styles.fallbackBackdrop}
        data-stage={activeStage.id}
        aria-hidden="true"
      />
      <div className={styles.staticGrid} aria-hidden="true" />

      {webglDisabled && (
        <div className={styles.desktopFallbackScene} aria-hidden="true" data-stage={activeStage.id}>
          <div className={styles.fallbackSceneAura} />
          <div className={styles.fallbackSceneFrame}>
            <Image
              src={fallbackSrc}
              alt=""
              fill
              sizes="(max-width: 1200px) 60vw, 760px"
              priority
              unoptimized
              className={styles.fallbackSceneImage}
            />
          </div>
          <span className={styles.fallbackSceneLabel}>
            {activeStage.num} / {activeStage.label}
          </span>
        </div>
      )}

      {/* Single Fixed WebGL 3D World across all 5 camera waypoints */}
      {clientReady && !webglDisabled && (
        <div className={styles.canvasLayer}>
          <NexusCanvas3D
            scrollProgressRef={scrollProgressRef}
            selectedBriefIdx={selectedBriefIdx}
            selectedBranchIdx={selectedBranchIdx}
            selectedArtworkIdx={selectedArtworkIdx}
            onSelectArtwork={setSelectedArtworkIdx}
            onEnterDescribe={() => goToStage("describe", true)}
            onSelectBrief={setSelectedBriefIdx}
            onSelectBranch={setSelectedBranchIdx}
            isMobile={isMobile}
            paused={tabHidden}
            reducedMotion={reducedMotion}
            onFallback={handleWebglFallback}
          />
        </div>
      )}

      {/* Fixed Top Bar with Gliding Active Stage Pill */}
      <header className={styles.topBar}>
        <button
          type="button"
          className={styles.brandBtn}
          onClick={() => goToStage("enter", true)}
          aria-label="StudioFlow Enter"
        >
          <span className={styles.brandMark} aria-hidden="true">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
              <path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3z" />
            </svg>
          </span>
          <span>
            <span className={styles.brandName}>StudioFlow</span>
            <span className={styles.brandSub}>NEXUS · IMAGE-FIRST V1</span>
          </span>
        </button>

        {/* Moving Sliding-Pill Navigation */}
        <nav className={styles.topNav} aria-label="Primary story navigation">
          {indicatorRect.ready && (
            <span
              className={styles.topNavIndicator}
              aria-hidden="true"
              style={{
                width: `${indicatorRect.width}px`,
                transform: `translate3d(${indicatorRect.left}px, 0, 0)`,
              }}
            />
          )}
          {STORY_STAGES.map((stage, idx) => {
            const active = activeStage.id === stage.id;
            return (
              <button
                key={stage.id}
                ref={(el) => {
                  topNavBtnRefs.current[idx] = el;
                }}
                type="button"
                aria-current={active ? "page" : undefined}
                className={`${styles.topNavBtn} ${active ? styles.topNavBtnActive : ""}`}
                onClick={() => goToStage(stage.id, true)}
              >
                {stage.navLabel}
              </button>
            );
          })}
        </nav>

        <div className={styles.topActions}>
          <Link
            href="/studio"
            prefetch
            className={styles.topStudioBtn}
            onClick={() => setEnteringStudio(true)}
          >
            <span>{enteringStudio ? "Opening Studio…" : "Enter Studio"}</span>
            <span aria-hidden="true">→</span>
          </Link>
        </div>
      </header>

      {/* Single Fixed 100dvh Viewport Hosting All 5 3D Stages In-Place */}
      <main className={styles.storyMain}>
        {/* 01 — ENTER */}
        <section
          id="enter"
          className={`${styles.stageSection} ${activeStage.id === "enter" ? styles.stageSectionActive : ""}`}
          aria-label="01 Enter"
          aria-hidden={activeStage.id !== "enter"}
          inert={activeStage.id !== "enter"}
        >
          <div className={styles.heroRibbonWrap} aria-hidden="true">
            <svg viewBox="0 0 1440 280" preserveAspectRatio="none" fill="none" className={styles.heroRibbonSvg}>
              <defs>
                <linearGradient id="nexusRibbonFill" x1="0" y1="70" x2="1440" y2="230" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#1e3a8a" stopOpacity="0" />
                  <stop offset="22%" stopColor="#1d4ed8" stopOpacity="0.34" />
                  <stop offset="52%" stopColor="#38bdf8" stopOpacity="0.3" />
                  <stop offset="80%" stopColor="#6366f1" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="#1e3a8a" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="nexusRibbonFill2" x1="0" y1="120" x2="1440" y2="270" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#0f172a" stopOpacity="0" />
                  <stop offset="35%" stopColor="#2563eb" stopOpacity="0.32" />
                  <stop offset="70%" stopColor="#7c3aed" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#0f172a" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="nexusRibbonA" x1="0" y1="140" x2="1440" y2="140" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#2468b7" stopOpacity="0" />
                  <stop offset="18%" stopColor="#38bdf8" stopOpacity="0.95" />
                  <stop offset="55%" stopColor="#bae6fd" stopOpacity="0.9" />
                  <stop offset="82%" stopColor="#8b5cf6" stopOpacity="0.68" />
                  <stop offset="100%" stopColor="#d6c29a" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="nexusRibbonB" x1="0" y1="180" x2="1440" y2="180" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#1e3a8a" stopOpacity="0" />
                  <stop offset="32%" stopColor="#60a5fa" stopOpacity="0.72" />
                  <stop offset="68%" stopColor="#38bdf8" stopOpacity="0.6" />
                  <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d="M-60 158 C 210 42, 540 245, 890 105 C 1130 15, 1310 165, 1500 84 L 1500 285 L -60 285 Z"
                fill="url(#nexusRibbonFill)"
              />
              <path
                d="M-60 202 C 260 104, 600 260, 940 142 C 1170 64, 1340 192, 1500 132 L 1500 285 L -60 285 Z"
                fill="url(#nexusRibbonFill2)"
              />
              <path
                d="M-60 158 C 210 42, 540 245, 890 105 C 1130 15, 1310 165, 1500 84"
                stroke="url(#nexusRibbonA)"
                strokeWidth="3.6"
              />
              <path
                d="M-60 202 C 260 104, 600 260, 940 142 C 1170 64, 1340 192, 1500 132"
                stroke="url(#nexusRibbonB)"
                strokeWidth="2.4"
              />
            </svg>
          </div>

          <div className={styles.stageContainer}>
            <div className={styles.storyBlock}>
              <div className={styles.eyebrow}>
                <span className={styles.eyebrowDot} aria-hidden="true" />
                <span>01 · {STORY_STAGES[0].eyebrow}</span>
              </div>
              <h1 className={styles.heroTitle}>
                Enter a Spatial <em>Creative Universe</em>
              </h1>
              <p className={styles.stageCopy}>{STORY_STAGES[0].description}</p>
              <div className={styles.ctaRow}>
                <button
                  type="button"
                  className={styles.primaryCta}
                  onClick={() => goToStage("describe", true)}
                >
                  <span>Begin Story</span>
                  <span aria-hidden="true">→</span>
                </button>
              </div>
            </div>

            <div className={styles.stageSlotRight} aria-hidden="true" />
          </div>
        </section>

        {/* 02 — DESCRIBE */}
        <section
          id="describe"
          className={`${styles.stageSection} ${activeStage.id === "describe" ? styles.stageSectionActive : ""}`}
          aria-label="02 Describe"
          aria-hidden={activeStage.id !== "describe"}
          inert={activeStage.id !== "describe"}
        >
          <div className={styles.stageContainer}>
            <div className={styles.storyBlock}>
              <div className={styles.eyebrow}>
                <span className={styles.eyebrowDot} aria-hidden="true" />
                <span>02 · {STORY_STAGES[1].eyebrow}</span>
              </div>
              <h2 className={styles.stageTitle}>
                Describe Your <em>Vision</em>
              </h2>
              <p className={styles.stageCopy}>{STORY_STAGES[1].description}</p>

              <div className={styles.briefChips} role="group" aria-label="Sample creative briefs">
                {DESCRIBE_BRIEFS.map((b, idx) => (
                  <button
                    key={b.id}
                    type="button"
                    aria-pressed={idx === selectedBriefIdx}
                    className={`${styles.briefChip} ${idx === selectedBriefIdx ? styles.briefChipActive : ""}`}
                    onClick={() => {
                      setSelectedBriefIdx(idx);
                      setCustomBrief(b.prompt);
                    }}
                  >
                    {b.label}
                  </button>
                ))}
              </div>

              <div className={styles.describePromptBox}>
                <label className={styles.floatingPromptLabel} htmlFor="landing-describe-input">
                  INTERACTIVE BRIEF INPUT
                </label>
                <input
                  id="landing-describe-input"
                  type="text"
                  className={styles.describePromptInput}
                  value={customBrief}
                  onChange={(e) => setCustomBrief(e.target.value)}
                  placeholder="A glasshouse above the clouds at sunset."
                />
                <div className={styles.describeActionsRow}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => goToStage("clarify", true)}
                  >
                    <span>Refine in Clarify</span>
                    <span aria-hidden="true">→</span>
                  </button>
                  <Link
                    href="/studio"
                    prefetch
                    className={styles.galleryStudioLink}
                    onClick={() => setEnteringStudio(true)}
                  >
                    Open in Studio →
                  </Link>
                </div>
              </div>
            </div>

            <div className={styles.describeRightWrap}>
              <div className={styles.floatingPromptCard} aria-live="polite">
                <span className={styles.floatingPromptLabel}>NATURAL-LANGUAGE BRIEF</span>
                <p>
                  &ldquo;{customBrief.trim() || activeBrief.prompt}
                  <span className={styles.briefCursor} aria-hidden="true" />
                  &rdquo;
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 03 — CLARIFY */}
        <section
          id="clarify"
          className={`${styles.stageSection} ${activeStage.id === "clarify" ? styles.stageSectionActive : ""}`}
          aria-label="03 Clarify"
          aria-hidden={activeStage.id !== "clarify"}
          inert={activeStage.id !== "clarify"}
        >
          <div className={styles.stageContainer}>
            <div className={styles.storyBlock}>
              <div className={styles.eyebrow}>
                <span className={styles.eyebrowDot} aria-hidden="true" />
                <span>03 · {STORY_STAGES[2].eyebrow}</span>
              </div>
              <h2 className={styles.stageTitle}>
                Refine Through <em>Dialogue</em>
              </h2>
              <p className={styles.stageCopy}>{STORY_STAGES[2].description}</p>
              <div className={styles.clarifyBranches} role="group" aria-label="Clarification directions">
                {CLARIFY_BRANCHES.map((branch, idx) => (
                  <button
                    key={branch.id}
                    type="button"
                    aria-pressed={idx === selectedBranchIdx}
                    className={`${styles.branchItem} ${idx === selectedBranchIdx ? styles.branchItemActive : ""}`}
                    onClick={() => setSelectedBranchIdx(idx)}
                  >
                    <div className={styles.branchTagRow}>
                      <span>{branch.tag}</span>
                      <span className={styles.branchPillValue}>{branch.pill}</span>
                    </div>
                    <div className={styles.branchDesc}>{branch.label}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.describeRightWrap}>
              <div className={styles.clarifyAgentCard} aria-live="polite">
                <div className={styles.clarifyAgentIcon} aria-hidden="true">✦</div>
                <div>
                  <p>Active direction focus:</p>
                  <strong className={styles.clarifyAgentHighlight}>
                    {activeBranch.label}
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 04 — GENERATE */}
        <section
          id="generate"
          className={`${styles.stageSection} ${activeStage.id === "generate" ? styles.stageSectionActive : ""}`}
          aria-label="04 Generate"
          aria-hidden={activeStage.id !== "generate"}
          inert={activeStage.id !== "generate"}
        >
          <div className={styles.stageContainer}>
            <div className={styles.storyBlock}>
              <div className={styles.eyebrow}>
                <span className={styles.eyebrowDot} aria-hidden="true" />
                <span>04 · {STORY_STAGES[3].eyebrow}</span>
              </div>
              <h2 className={styles.stageTitle}>{STORY_STAGES[3].title}</h2>
              <p className={styles.stageCopy}>{STORY_STAGES[3].description}</p>
              <div className={styles.pipelinePreview} aria-label="Creative workflow preview, not live generation status">
                <div className={styles.floatingPromptLabel}>THE AGENT WORKFLOW</div>
                <div className={styles.pipelineStepsVertical}>
                  {WORKFLOW_PREVIEW_STEPS.map((step, idx) => (
                    <div
                      key={step.label}
                      className={
                        step.state === "done"
                          ? styles.pipelineRowDone
                          : step.state === "active"
                            ? styles.pipelineRowActive
                            : styles.pipelineRowPending
                      }
                    >
                      {step.state === "done" ? (
                        <span className={styles.pipelineCheck} aria-hidden="true">
                          ✓
                        </span>
                      ) : step.state === "active" ? (
                        <span className={styles.pipelineDot} aria-hidden="true" />
                      ) : (
                        <span className={styles.pipelineCircle} aria-hidden="true">
                          0{idx + 1}
                        </span>
                      )}
                      <div className={styles.pipelineRowMain}>
                        <span>{step.label}</span>
                        {step.state === "active" && (
                          <span className={styles.pipelineProgressTrack} aria-hidden="true">
                            <span className={styles.pipelineProgressFill} />
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <p className={styles.workflowNote}>
                  Simulated demo sequence — zero external AI API calls. Interactive Demo Mode runs in /studio.
                </p>
              </div>
              <div className={styles.ctaRow}>
                <Link
                  href="/studio"
                  prefetch
                  className={styles.primaryCta}
                  onClick={() => setEnteringStudio(true)}
                >
                  <span>{enteringStudio ? "Opening Studio…" : "Open Creative Studio"}</span>
                  <span aria-hidden="true">→</span>
                </Link>
              </div>
            </div>

            <div className={styles.stageSlotRight} aria-hidden="true" />
          </div>
        </section>

        {/* 05 — INSPECT */}
        <section
          id="inspect"
          className={`${styles.stageSection} ${activeStage.id === "inspect" ? styles.stageSectionActive : ""}`}
          aria-label="05 Inspect"
          aria-hidden={activeStage.id !== "inspect"}
          inert={activeStage.id !== "inspect"}
        >
          <div className={styles.stageContainer}>
            <div className={styles.storyBlock}>
              <div className={styles.eyebrow}>
                <span className={styles.eyebrowDot} aria-hidden="true" />
                <span>05 · {STORY_STAGES[4].eyebrow}</span>
              </div>
              <h2 className={styles.stageTitle}>{STORY_STAGES[4].title}</h2>
              <p className={styles.stageCopy}>{STORY_STAGES[4].description}</p>

              <aside className={styles.galleryMetaCard} aria-live="polite">
                <div className={styles.provenanceBadge}>{activeArtwork.provenance}</div>
                <h3>{activeArtwork.title}</h3>
                <p>{activeArtwork.caption}</p>
                <div className={styles.galleryControls} role="listbox" aria-label="Select sample artwork">
                  {GALLERY_ARTWORKS.map((art, idx) => (
                    <button
                      key={art.id}
                      type="button"
                      role="option"
                      aria-selected={idx === selectedArtworkIdx}
                      className={`${styles.thumbBtn} ${idx === selectedArtworkIdx ? styles.thumbBtnActive : ""}`}
                      onClick={() => setSelectedArtworkIdx(idx)}
                    >
                      {art.title}
                    </button>
                  ))}
                </div>
                <div className={styles.galleryFooterRow}>
                  <span className={styles.galleryKeyHint}>Click 3D artwork, drag to tilt, or ← / →</span>
                  <Link href="/studio" className={styles.galleryStudioLink} onClick={() => setEnteringStudio(true)}>
                    Continue Creating →
                  </Link>
                </div>
              </aside>
            </div>

            <div className={styles.inspectRightWrap}>
              <div className={styles.inspectThumbsBar} role="group" aria-label="Gallery quick thumbnails">
                {GALLERY_ARTWORKS.map((art, idx) => (
                  <button
                    key={art.id}
                    type="button"
                    aria-label={`Inspect ${art.title}`}
                    aria-pressed={idx === selectedArtworkIdx}
                    className={`${styles.inspectThumbBtn} ${idx === selectedArtworkIdx ? styles.inspectThumbActive : ""}`}
                    onClick={() => setSelectedArtworkIdx(idx)}
                  >
                    <Image src={art.src} alt="" fill sizes="96px" unoptimized />
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Desktop Bottom Interactive 3D Stage Stepper */}
      <div className={styles.bottomCueWrap}>
        <div className={styles.bottomStageBar} role="group" aria-label="3D stage controls">
          <button
            type="button"
            className={styles.stageStepBtn}
            disabled={activeStageIdx === 0}
            aria-label="Previous 3D stage"
            onClick={() => {
              const prev = STORY_STAGES[Math.max(0, activeStageIdx - 1)];
              if (prev) goToStage(prev.id, true);
            }}
          >
            ‹
          </button>
          <div className={styles.stageDots}>
            {STORY_STAGES.map((stage, idx) => (
              <button
                key={stage.id}
                type="button"
                aria-label={`Go to ${stage.num} ${stage.navLabel}`}
                aria-current={idx === activeStageIdx ? "step" : undefined}
                className={`${styles.stageDotBtn} ${idx === activeStageIdx ? styles.stageDotActive : ""}`}
                onClick={() => goToStage(stage.id, true)}
              />
            ))}
          </div>
          <button
            type="button"
            className={styles.stageStepBtn}
            disabled={activeStageIdx === STORY_STAGES.length - 1}
            aria-label="Next 3D stage"
            onClick={() => {
              const next = STORY_STAGES[Math.min(STORY_STAGES.length - 1, activeStageIdx + 1)];
              if (next) goToStage(next.id, true);
            }}
          >
            ›
          </button>
          <span className={styles.desktopScrollCue}>Wheel · or keys 1–5</span>
        </div>
      </div>

      {/* Mobile Compact Launcher */}
      <nav className={styles.navHubWrap} aria-label="Mobile story navigation">
        {mobileMenuOpen && (
          <div className={styles.mobileNavDrawer} role="menu">
            {STORY_STAGES.map((stage) => {
              const active = activeStage.id === stage.id;
              return (
                <button
                  key={stage.id}
                  type="button"
                  role="menuitem"
                  className={`${styles.navBtn} ${active ? styles.navBtnActive : ""}`}
                  onClick={() => goToStage(stage.id, true)}
                >
                  {stage.num} · {stage.navLabel}
                </button>
              );
            })}
          </div>
        )}

        <div className={styles.mobileNavRow}>
          <button
            type="button"
            className={styles.mobileLauncherBtn}
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            <span>
              {activeStage.num} {activeStage.navLabel}
            </span>
            <span aria-hidden="true">{mobileMenuOpen ? "✕" : "▴"}</span>
          </button>
          <Link
            href="/studio"
            prefetch
            className={styles.navStudio}
            onClick={() => setEnteringStudio(true)}
          >
            <span>{enteringStudio ? "Opening…" : "Enter Studio"}</span>
            <span aria-hidden="true">→</span>
          </Link>
        </div>
      </nav>
    </div>
  );
}
