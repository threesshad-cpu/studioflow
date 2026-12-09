import styles from "@/components/landing/landing.module.css";

const STEPS = [
  {
    num: "01",
    title: "Describe your creative idea",
    desc: "Start with a plain-language brief or choose a curated skill in the floating command console.",
  },
  {
    num: "02",
    title: "Develop the visual direction",
    desc: "Answer inline clarification cards or approve planned steps when the agent needs more context.",
  },
  {
    num: "03",
    title: "Generate or refine the visual",
    desc: "Watch live operation progress stream in real time, then iterate with follow-up prompts in the same thread.",
  },
  {
    num: "04",
    title: "Review and organize the output",
    desc: "Inspect images and motion clips in the Asset Dock and full-screen lightbox across saved sessions.",
  },
];

export function WorkflowSection() {
  return (
    <section id="workflows" className={styles.section}>
      <div className={styles.container}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionEyebrow}>How StudioFlow Works</div>
          <h2 className={styles.sectionTitle}>Four stages from brief to visual</h2>
          <p className={styles.sectionDesc}>
            Designed so a first-time user can move from an open-ended idea to an organized visual
            output without configuring model parameters upfront.
          </p>
        </div>

        <div className={styles.workflowGrid}>
          {STEPS.map((step, idx) => (
            <article
              className={styles.workflowStep}
              key={step.num}
              style={{ "--stagger": idx } as React.CSSProperties}
            >
              <div className={styles.stepNum}>STAGE {step.num}</div>
              <h3 className={styles.stepTitle}>{step.title}</h3>
              <p className={styles.stepDesc}>{step.desc}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
