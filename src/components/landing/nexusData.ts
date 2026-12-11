export type StoryStageId = "enter" | "describe" | "clarify" | "generate" | "inspect";

export type StoryStage = {
  id: StoryStageId;
  num: string;
  label: string;
  navLabel: string;
  eyebrow: string;
  title: string;
  description: string;
};

export const STORY_STAGES: StoryStage[] = [
  {
    id: "enter",
    num: "01",
    label: "ENTER",
    navLabel: "Enter",
    eyebrow: "NEXUS",
    title: "Enter a Spatial Creative Universe",
    description:
      "A conversational AI creative agent that turns ideas into stunning visuals through dialogue, clarification, and an interactive studio.",
  },
  {
    id: "describe",
    num: "02",
    label: "DESCRIBE",
    navLabel: "Describe",
    eyebrow: "DESCRIBE",
    title: "Describe Your Vision",
    description:
      "Enter a creative brief or pick a preset below. Your prompt flows directly into the 3D scene and guides lighting, mood, and composition.",
  },
  {
    id: "clarify",
    num: "03",
    label: "CLARIFY",
    navLabel: "Clarify",
    eyebrow: "CLARIFY",
    title: "Refine Through Dialogue",
    description:
      "The agent asks focused questions when details are missing, so your result matches your intent.",
  },
  {
    id: "generate",
    num: "04",
    label: "GENERATE",
    navLabel: "Generate",
    eyebrow: "GENERATE",
    title: "Generate with the Agent",
    description:
      "The agent orchestrates the creative process and shows live progress.",
  },
  {
    id: "inspect",
    num: "05",
    label: "INSPECT",
    navLabel: "Inspect",
    eyebrow: "INSPECT",
    title: "Inspect & Organize",
    description:
      "Explore the result, compare variants, and keep your favorites in the studio. Every mock sample keeps explicit provenance.",
  },
];

export const DESCRIBE_BRIEFS = [
  {
    id: "glasshouse",
    label: "Glasshouse in Clouds",
    prompt: "A glasshouse above the clouds at sunset, warm champagne horizon, editorial architecture.",
    tint: "#38bdf8",
  },
  {
    id: "perfume",
    label: "Sapphire Perfume Hero",
    prompt: "Cinematic luxury studio photograph of a cobalt sapphire glass bottle on dark pedestal.",
    tint: "#78aeea",
  },
  {
    id: "pavilion",
    label: "Midnight Pavilion",
    prompt: "Floating architectural creative pavilion ringed by champagne orbital light at dusk.",
    tint: "#d6c29a",
  },
];

export const CLARIFY_BRANCHES = [
  {
    id: "branch-a",
    tag: "MOOD",
    pill: "Cinematic",
    label: "Mood: Cinematic · dramatic rim contrast & golden haze",
  },
  {
    id: "branch-b",
    tag: "LIGHTING",
    pill: "Golden Hour",
    label: "Lighting: Golden Hour · warm twilight sky & soft cloud horizon",
  },
  {
    id: "branch-c",
    tag: "STYLE",
    pill: "Photorealistic",
    label: "Style: Photorealistic · editorial glass textures & depth",
  },
];

export type GalleryArtwork = {
  id: string;
  title: string;
  provenance: string;
  isMock: boolean;
  src: string;
  caption: string;
};

export const GALLERY_ARTWORKS: GalleryArtwork[] = [
  {
    id: "sculpture",
    title: "Cobalt Kinetic Glass Sculpture",
    provenance: "DEMO MOCK SAMPLE · SIMULATED GENERATION",
    isMock: true,
    src: "/images/stages/inspect-nebula-sculpture.jpg",
    caption:
      "Midnight Sapphire kinetic glass sculpture on an obsidian plinth, curated in the StudioFlow NEXUS spatial gallery.",
  },
  {
    id: "atelier",
    title: "StudioFlow Spatial Atelier",
    provenance: "STUDIOFLOW CONCEPT ART",
    isMock: false,
    src: "/images/hero-studio.jpg",
    caption:
      "Architectural creative studio concept scene showcasing spatial lighting and atmospheric depth.",
  },
  {
    id: "horizon",
    title: "Aurora Reflecting Pool",
    provenance: "DEMO MOCK SAMPLE · SIMULATED GENERATION",
    isMock: true,
    src: "/images/stages/inspect-chrono-horizon.jpg",
    caption:
      "Cantilevered Midnight Sapphire glass pavilion overlooking twilight clouds beneath a champagne aurora sky.",
  },
  {
    id: "vessel",
    title: "Sapphire Crystal Vessel",
    provenance: "DEMO MOCK SAMPLE · SIMULATED GENERATION",
    isMock: true,
    src: "/images/stages/inspect-sapphire-vessel.jpg",
    caption:
      "Faceted cobalt-sapphire crystal fragrance vessel on brushed obsidian with warm champagne rim light.",
  },
];

export const V1_CAPABILITIES = [
  { title: "Natural-language briefs", status: "Implemented" },
  { title: "Clarification cards", status: "Implemented" },
  { title: "fal Agent SDK wiring", status: "SDK Wired (Live Unverified)" },
  { title: "SSE operation timeline", status: "Implemented" },
  { title: "Asset Dock & Lightbox", status: "Implemented" },
  { title: "Local session history", status: "Implemented (localStorage)" },
];
