import styles from "@/components/landing/landing.module.css";

const FEATURES = [
  {
    title: "Conversational creative direction",
    status: "Implemented",
    planned: false,
    description:
      "Describe a visual goal in plain language. When a brief is underspecified, StudioFlow pauses with structured clarification questions before proceeding.",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
    ),
  },
  {
    title: "Image generation",
    status: "fal SDK Wired",
    planned: false,
    description:
      "Powered by the fal Agent SDK on the server with streaming SSE snapshots, plus a local development mock mode for zero-spend UX testing.",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <polyline points="21 15 16 10 5 21" />
      </svg>
    ),
  },
  {
    title: "Iterative refinement & follow-ups",
    status: "Implemented",
    planned: false,
    description:
      "Continue in the same conversation thread using persistent fal conversation IDs to adjust lighting, framing, or mood without starting over.",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <polyline points="23 4 23 10 17 10" />
        <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
      </svg>
    ),
  },
  {
    title: "Live production workflow",
    status: "Implemented",
    planned: false,
    description:
      "Track multi-step agent operations through real-time progress timelines and explicit approval gates before costly generation steps run.",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
      </svg>
    ),
  },
  {
    title: "Creative asset organization",
    status: "Implemented",
    planned: false,
    description:
      "Review every output in a contextual Asset Dock, inspect full-screen in the lightbox, and switch between saved local workspace sessions.",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
      </svg>
    ),
  },
  {
    title: "Reference media & URL uploads",
    status: "Planned (V2)",
    planned: true,
    description:
      "Attach your own product photos, video clips, or reference URLs directly in the composer so the agent can edit or restyle existing assets.",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="17 8 12 3 7 8" />
        <line x1="12" y1="3" x2="12" y2="15" />
      </svg>
    ),
  },
];

export function FeatureSection() {
  return (
    <section id="features" className={styles.section}>
      <div className={styles.container}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionEyebrow}>Capabilities</div>
          <h2 className={styles.sectionTitle}>Built for directed creative production</h2>
          <p className={styles.sectionDesc}>
            Every stage of the creative loop—from initial brief and clarification to asset
            inspection—lives inside one calm, spatial interface.
          </p>
        </div>

        <div className={styles.featureGrid}>
          {FEATURES.map((feat, idx) => (
            <article
              className={styles.featureCard}
              key={feat.title}
              style={{ "--stagger": idx } as React.CSSProperties}
            >
              <div className={styles.featureTop}>
                <div className={styles.featureIcon} aria-hidden="true">
                  {feat.icon}
                </div>
                <span
                  className={`${styles.statusBadge} ${feat.planned ? styles.statusBadgePlanned : ""}`}
                >
                  {feat.status}
                </span>
              </div>
              <h3 className={styles.featureTitle}>{feat.title}</h3>
              <p className={styles.featureCopy}>{feat.description}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
