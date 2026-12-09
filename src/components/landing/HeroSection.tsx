import Link from "next/link";
import { HeroVisual } from "@/components/landing/HeroVisual";
import styles from "@/components/landing/landing.module.css";

const CAPABILITIES = [
  {
    title: "Create",
    text: "From concept to visual",
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65">
        <polygon points="12 2 2 7 12 12 22 7 12 2" />
        <polyline points="2 12 12 17 22 12" />
        <polyline points="2 17 12 22 22 17" />
      </svg>
    ),
  },
  {
    title: "Automate",
    text: "Streamline your creative workflow",
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65">
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
      </svg>
    ),
  },
  {
    title: "Inspire",
    text: "Explore endless creative possibilities",
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65">
        <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
        <path d="M19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9L19 16z" />
      </svg>
    ),
  },
];

export function HeroSection() {
  return (
    <section id="top" className={styles.hero}>
      <HeroVisual />

      <div className={`${styles.container} ${styles.heroInner}`}>
        <div className={styles.heroContent}>
          <div className={styles.eyebrow}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
            </svg>
            <span>AI Creative Production Suite</span>
          </div>

          <h1 className={styles.heroTitle}>
            <span className={styles.heroTitleLine1}>Turn Ideas into</span>
            <span className={styles.heroTitleLine2}>Visual Reality</span>
          </h1>

          <p className={styles.heroCopy}>
            A next-generation creative workspace for creating, editing and orchestrating visual
            content with AI.
          </p>

          <div className={styles.capabilitiesRow}>
            {CAPABILITIES.map((item) => (
              <div className={styles.capabilityCol} key={item.title}>
                <div className={styles.capabilityIcon} aria-hidden="true">
                  {item.icon}
                </div>
                <div className={styles.capabilityTitle}>{item.title}</div>
                <div className={styles.capabilityText}>{item.text}</div>
              </div>
            ))}
          </div>

          <div className={styles.heroCtas}>
            <Link href="/studio" className={styles.ctaPrimary}>
              <span>Get Started Free</span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <line x1="5" y1="12" x2="19" y2="12" />
                <polyline points="12 5 19 12 12 19" />
              </svg>
            </Link>
            <a href="#showcase" className={styles.ctaSecondary}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <polygon points="7 4 20 12 7 20 7 4" />
              </svg>
              <span>Watch Demo</span>
            </a>
          </div>
        </div>
      </div>

      {/* Bottom flowing sapphire ribbon waves + Scroll to Explore positioned above */}
      <div className={styles.scrollCue}>
        <a href="#features" className={styles.scrollCueLink}>
          <span className={styles.scrollMouse} aria-hidden="true">
            <svg width="14" height="22" viewBox="0 0 16 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="2" y="1.5" width="12" height="21" rx="6" />
              <line x1="8" y1="6" x2="8" y2="11" />
              <polyline points="5.5 9.5 8 12 10.5 9.5" />
            </svg>
          </span>
          <span className={styles.scrollCueText}>Scroll to Explore</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <polyline points="7 8 12 13 17 8" />
            <polyline points="7 13 12 18 17 13" />
          </svg>
        </a>
      </div>

      <div className={styles.bottomAtmosphere} aria-hidden="true">
        <svg
          className={`${styles.ribbonSvg} ${styles.ribbonLayerSlow}`}
          viewBox="0 0 2880 160"
          preserveAspectRatio="none"
          fill="none"
        >
          <defs>
            <linearGradient id="ribbonFill1" x1="0" y1="40" x2="2880" y2="140" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#122746" stopOpacity="0.16" />
              <stop offset="25%" stopColor="#2468B7" stopOpacity="0.38" />
              <stop offset="50%" stopColor="#78AEEA" stopOpacity="0.24" />
              <stop offset="75%" stopColor="#2468B7" stopOpacity="0.38" />
              <stop offset="100%" stopColor="#122746" stopOpacity="0.16" />
            </linearGradient>
            <linearGradient id="ribbonEdge1" x1="0" y1="80" x2="2880" y2="80" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#2468B7" stopOpacity="0.25" />
              <stop offset="25%" stopColor="#78AEEA" stopOpacity="0.9" />
              <stop offset="50%" stopColor="#2468B7" stopOpacity="0.45" />
              <stop offset="75%" stopColor="#78AEEA" stopOpacity="0.9" />
              <stop offset="100%" stopColor="#2468B7" stopOpacity="0.25" />
            </linearGradient>
          </defs>
          <path
            d="M0 90 C 360 32, 720 134, 1080 86 C 1260 62, 1350 48, 1440 90 C 1800 32, 2160 134, 2520 86 C 2700 62, 2790 48, 2880 90 L 2880 165 L 0 165 Z"
            fill="url(#ribbonFill1)"
          />
          <path
            d="M0 90 C 360 32, 720 134, 1080 86 C 1260 62, 1350 48, 1440 90 C 1800 32, 2160 134, 2520 86 C 2700 62, 2790 48, 2880 90"
            stroke="url(#ribbonEdge1)"
            strokeWidth="2.2"
          />
        </svg>

        <svg
          className={`${styles.ribbonSvg} ${styles.ribbonLayerFast}`}
          viewBox="0 0 2880 160"
          preserveAspectRatio="none"
          fill="none"
        >
          <defs>
            <linearGradient id="ribbonFill2" x1="0" y1="70" x2="2880" y2="150" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#2468B7" stopOpacity="0.28" />
              <stop offset="50%" stopColor="#122746" stopOpacity="0.2" />
              <stop offset="100%" stopColor="#2468B7" stopOpacity="0.28" />
            </linearGradient>
            <linearGradient id="ribbonEdge2" x1="0" y1="110" x2="2880" y2="110" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#78AEEA" stopOpacity="0.55" />
              <stop offset="50%" stopColor="#2468B7" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#78AEEA" stopOpacity="0.55" />
            </linearGradient>
          </defs>
          <path
            d="M0 116 C 360 66, 720 146, 1080 104 C 1260 84, 1350 76, 1440 116 C 1800 66, 2160 146, 2520 104 C 2700 84, 2790 76, 2880 116 L 2880 165 L 0 165 Z"
            fill="url(#ribbonFill2)"
          />
          <path
            d="M0 116 C 360 66, 720 146, 1080 104 C 1260 84, 1350 76, 1440 116 C 1800 66, 2160 146, 2520 104 C 2700 84, 2790 76, 2880 116"
            stroke="url(#ribbonEdge2)"
            strokeWidth="1.5"
          />
        </svg>
      </div>
    </section>
  );
}
