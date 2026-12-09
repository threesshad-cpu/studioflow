import Link from "next/link";
import styles from "@/components/landing/landing.module.css";

export function FinalCTA() {
  return (
    <>
      <section id="access" className={styles.finalCtaSection}>
        <div className={styles.container}>
          <div className={styles.finalCtaBox}>
            <div className={styles.sectionEyebrow}>Open Access</div>
            <h2 className={styles.finalCtaTitle}>Enter the StudioFlow workspace</h2>
            <p className={styles.finalCtaCopy}>
              Free to run locally in development mock mode with sample assets, or connect your own
              server-side fal API key in <code>.env.local</code> for live fal Agent SDK runs.
            </p>
            <Link href="/studio" className={styles.ctaPrimary}>
              <span>Get Started Free</span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <line x1="5" y1="12" x2="19" y2="12" />
                <polyline points="12 5 19 12 12 19" />
              </svg>
            </Link>
          </div>
        </div>
      </section>

      <footer className={styles.footer}>
        <div className={`${styles.container} ${styles.footerInner}`}>
          <span>StudioFlow · Creative Studio</span>
          <span>Built with Next.js &amp; the fal Agent SDK</span>
        </div>
      </footer>
    </>
  );
}
