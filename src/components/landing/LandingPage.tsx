"use client";

import { useEffect, useState } from "react";
import { FeatureSection } from "@/components/landing/FeatureSection";
import { FinalCTA } from "@/components/landing/FinalCTA";
import { HeroSection } from "@/components/landing/HeroSection";
import { LandingHeader } from "@/components/landing/LandingHeader";
import { ScrollReveal } from "@/components/landing/ScrollReveal";
import { ShowcaseSection } from "@/components/landing/ShowcaseSection";
import { WorkflowSection } from "@/components/landing/WorkflowSection";
import styles from "@/components/landing/landing.module.css";

export function LandingPage() {
  const [atmosphere, setAtmosphere] = useState<"midnight" | "deep">("midnight");
  const [tabHidden, setTabHidden] = useState(false);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibility = () => {
      setTabHidden(document.visibilityState === "hidden");
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  return (
    <div
      className={`${styles.page} ${atmosphere === "deep" ? styles.pageDeep : ""} ${tabHidden ? styles.pagePaused : ""}`}
    >
      <div className={styles.pageGrid} aria-hidden="true" />
      <LandingHeader
        atmosphere={atmosphere}
        onToggleAtmosphere={() =>
          setAtmosphere((prev) => (prev === "midnight" ? "deep" : "midnight"))
        }
      />
      <main>
        <HeroSection />
        <ScrollReveal>
          <FeatureSection />
        </ScrollReveal>
        <ScrollReveal>
          <ShowcaseSection />
        </ScrollReveal>
        <ScrollReveal>
          <WorkflowSection />
        </ScrollReveal>
        <ScrollReveal>
          <FinalCTA />
        </ScrollReveal>
      </main>
    </div>
  );
}
