"use client";

import Link from "next/link";
import { useState } from "react";
import styles from "@/components/landing/landing.module.css";

const NAV_ITEMS = [
  { id: "top", label: "Home", href: "#top" },
  { id: "features", label: "Features", href: "#features" },
  { id: "showcase", label: "Showcase", href: "#showcase" },
  { id: "workflows", label: "Workflows", href: "#workflows" },
  { id: "access", label: "Pricing", href: "#access" },
];

type LandingHeaderProps = {
  atmosphere: "midnight" | "deep";
  onToggleAtmosphere: () => void;
};

export function LandingHeader({ atmosphere, onToggleAtmosphere }: LandingHeaderProps) {
  const [activeId, setActiveId] = useState("top");
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className={styles.header}>
      <div className={`${styles.container} ${styles.headerInner}`}>
        <Link href="/" className={styles.brandLink} onClick={() => setActiveId("top")}>
          <span className={styles.brandMark} aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 36 36" fill="none">
              <defs>
                <linearGradient id="sfRibbon" x1="6" y1="4" x2="30" y2="32" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#78AEEA" />
                  <stop offset="55%" stopColor="#2468B7" />
                  <stop offset="100%" stopColor="#122746" />
                </linearGradient>
              </defs>
              <path
                d="M25.5 6.5C19.5 4.2 12 6.8 11.2 12.2C10.5 17 17.5 17.6 22.8 19.6C27.5 21.4 27.8 27.6 21.5 29.8C16.2 31.6 10.5 29.5 8.5 26.8"
                stroke="url(#sfRibbon)"
                strokeWidth="4.4"
                strokeLinecap="round"
              />
              <path
                d="M23.5 9.2C18.5 7.5 14 9.2 13.5 12.6C13 15.8 18.8 16.5 23 18.2"
                stroke="#D6C29A"
                strokeOpacity="0.65"
                strokeWidth="1.3"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <span className={styles.brandText}>
            <span className={styles.brandWordmark}>StudioFlow</span>
            <span className={styles.brandDescriptor}>CREATIVE STUDIO</span>
          </span>
        </Link>

        <nav className={styles.nav} aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.id}
              href={item.href}
              className={`${styles.navLink} ${activeId === item.id ? styles.navLinkActive : ""}`}
              onClick={() => setActiveId(item.id)}
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.themeToggleBtn}
            onClick={onToggleAtmosphere}
            aria-label={
              atmosphere === "midnight"
                ? "Switch to deep slate contrast"
                : "Switch to midnight sapphire"
            }
            title="Toggle midnight contrast"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          </button>

          <Link href="/studio" className={styles.signInBtn}>
            Sign In
          </Link>

          <Link href="/studio" className={styles.ctaChampagne}>
            <span>Get Started</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <line x1="5" y1="12" x2="19" y2="12" />
              <polyline points="12 5 19 12 12 19" />
            </svg>
          </Link>

          <button
            type="button"
            className={styles.mobileMenuBtn}
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
          >
            {mobileOpen ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="4" y1="7" x2="20" y2="7" />
                <line x1="4" y1="12" x2="20" y2="12" />
                <line x1="4" y1="17" x2="20" y2="17" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav className={styles.mobileDrawer} aria-label="Mobile navigation">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.id}
              href={item.href}
              className={styles.mobileDrawerLink}
              onClick={() => {
                setActiveId(item.id);
                setMobileOpen(false);
              }}
            >
              {item.label}
            </a>
          ))}
          <div style={{ display: "flex", gap: "10px", marginTop: "8px" }}>
            <Link
              href="/studio"
              className={styles.signInBtn}
              style={{ flex: 1, justifyContent: "center" }}
              onClick={() => setMobileOpen(false)}
            >
              Sign In
            </Link>
            <Link
              href="/studio"
              className={styles.ctaChampagne}
              style={{ flex: 1, justifyContent: "center" }}
              onClick={() => setMobileOpen(false)}
            >
              Get Started
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}
