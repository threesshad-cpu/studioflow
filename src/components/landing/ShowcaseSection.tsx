import styles from "@/components/landing/landing.module.css";

const SAMPLES = [
  {
    id: "perfume",
    title: "Studio Product Key Visual",
    prompt: "Create a cinematic product photo of a cobalt-blue perfume bottle",
    type: "image" as const,
    src: "/samples/cobalt-perfume.svg",
  },
  {
    id: "glasshouse",
    title: "Editorial Architecture Scene",
    prompt: "Make a dreamy editorial image of a glasshouse in the clouds",
    type: "image" as const,
    src: "/samples/glasshouse-clouds.svg",
  },
  {
    id: "tokyo",
    title: "Motion Preview Sample (Video V2)",
    prompt: "Development sample preview demonstrating the inline media player",
    type: "video" as const,
    src: "/samples/tokyo-drive.webm",
    poster: "/samples/tokyo-drive-poster.svg",
  },
];

export function ShowcaseSection() {
  return (
    <section id="showcase" className={styles.section}>
      <div className={styles.container}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionEyebrow}>Showcase &amp; Demo</div>
          <h2 className={styles.sectionTitle}>Preview outputs inside the workspace</h2>
          <p className={styles.sectionDesc}>
            Below are the local development sample assets used to verify StudioFlow&apos;s inline
            image cards, WebM video player, and Asset Dock at zero spend. Live AI outputs require an
            active fal Agent balance.
          </p>
        </div>

        <div className={styles.showcaseGrid}>
          {SAMPLES.map((item, idx) => (
            <article
              className={styles.showcaseCard}
              key={item.id}
              style={{ "--stagger": idx } as React.CSSProperties}
            >
              <div className={styles.showcaseTag}>Development Sample Asset</div>
              <div className={styles.showcaseMedia}>
                {item.type === "video" ? (
                  <video
                    src={item.src}
                    poster={item.poster}
                    controls
                    playsInline
                    preload="metadata"
                  />
                ) : (
                  <img src={item.src} alt={`${item.title} development sample`} />
                )}
              </div>
              <div className={styles.showcaseBody}>
                <h3 className={styles.showcaseTitle}>{item.title}</h3>
                <p className={styles.showcasePrompt}>&ldquo;{item.prompt}&rdquo;</p>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
