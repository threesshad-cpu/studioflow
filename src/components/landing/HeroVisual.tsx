"use client";

import { useEffect, useRef } from "react";
import styles from "@/components/landing/landing.module.css";

const PARTICLES = [
  { top: "16%", left: "44%", delay: "0s" },
  { top: "24%", left: "86%", delay: "1.1s" },
  { top: "62%", left: "52%", delay: "2.0s" },
  { top: "38%", left: "92%", delay: "0.7s" },
  { top: "14%", left: "68%", delay: "1.6s" },
  { top: "74%", left: "80%", delay: "2.6s" },
  { top: "48%", left: "60%", delay: "3.1s" },
  { top: "28%", left: "74%", delay: "1.9s" },
];

export function HeroVisual() {
  const layerRef = useRef<HTMLDivElement>(null);
  const fgRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const bgEl = layerRef.current;
    const fgEl = fgRef.current;
    if (!bgEl || !fgEl || typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia("(max-width: 900px)").matches) return;

    let rafId = 0;

    const handleMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const nx = event.clientX / window.innerWidth - 0.5;
      const ny = event.clientY / window.innerHeight - 0.5;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        bgEl.style.setProperty("--px", `${(nx * 10).toFixed(2)}px`);
        bgEl.style.setProperty("--py", `${(ny * 7).toFixed(2)}px`);
        fgEl.style.setProperty("--fgx", `${(nx * 18).toFixed(2)}px`);
        fgEl.style.setProperty("--fgy", `${(ny * 12).toFixed(2)}px`);
      });
    };

    const handleLeave = () => {
      cancelAnimationFrame(rafId);
      bgEl.style.setProperty("--px", "0px");
      bgEl.style.setProperty("--py", "0px");
      fgEl.style.setProperty("--fgx", "0px");
      fgEl.style.setProperty("--fgy", "0px");
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerleave", handleLeave);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerleave", handleLeave);
    };
  }, []);

  return (
    <div className={styles.heroBackdrop} aria-hidden="true">
      <div className={styles.heroBackdropInner} ref={layerRef}>
        <div className={styles.heroFloatLayer}>
          <img
            src="/images/hero-island.jpg"
            alt=""
            className={styles.heroBackdropImg}
          />
          <div className={styles.pavilionInteriorGlow} />
          <div className={styles.glassReflectionSweep} />
        </div>

        <div className={styles.heroBackdropBlend} />
        <div className={styles.cloudDriftLayer} />

        {/* Depth-layered foreground motion overlays */}
        <div className={styles.heroForegroundMotion} ref={fgRef}>
          <div className={styles.champagneHalo} />
          <div className={styles.sapphireOrbital}>
            <span className={styles.orbitalNode} />
          </div>

          <svg
            className={styles.lightTrailsSvg}
            viewBox="0 0 1000 700"
            preserveAspectRatio="xMidYMid slice"
            fill="none"
          >
            <defs>
              <linearGradient id="trailGradA" x1="200" y1="420" x2="960" y2="260" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#2468B7" stopOpacity="0" />
                <stop offset="45%" stopColor="#78AEEA" stopOpacity="0.9" />
                <stop offset="80%" stopColor="#D6C29A" stopOpacity="0.55" />
                <stop offset="100%" stopColor="#78AEEA" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="trailGradB" x1="280" y1="520" x2="980" y2="340" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#78AEEA" stopOpacity="0" />
                <stop offset="50%" stopColor="#78AEEA" stopOpacity="0.75" />
                <stop offset="100%" stopColor="#2468B7" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M 270 390 C 370 500, 740 530, 910 355 C 970 290, 900 215, 760 225"
              stroke="url(#trailGradA)"
              strokeWidth="2.2"
              strokeLinecap="round"
              className={styles.trailPathA}
            />
            <path
              d="M 310 470 C 480 585, 830 560, 955 390"
              stroke="url(#trailGradB)"
              strokeWidth="1.6"
              strokeLinecap="round"
              className={styles.trailPathB}
            />
          </svg>

          {PARTICLES.map((p, idx) => (
            <span
              key={idx}
              className={styles.particle}
              style={{ top: p.top, left: p.left, animationDelay: p.delay }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
