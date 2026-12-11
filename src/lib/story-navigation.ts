import type { StoryStageId } from "@/components/landing/nexusData";

/** Resolve canonical scene hashes plus the older landing-page aliases. */
export function hashToStageId(hash: string): StoryStageId | null {
  const clean = hash.trim().replace(/^#/, "").trim().toLowerCase();
  if (!clean) return null;
  if (clean === "enter" || clean === "home") return "enter";
  if (clean === "describe" || clean === "explore" || clean === "features") return "describe";
  if (clean === "clarify" || clean === "workflow" || clean === "workflows") return "clarify";
  if (clean === "generate") return "generate";
  if (clean === "inspect" || clean === "gallery" || clean === "showcase") return "inspect";
  return null;
}

/** Convert scene-center positions into a normalized camera path position. */
export function calculateStoryProgress(
  centers: readonly number[],
  viewportCenter: number
): number {
  if (centers.length < 2 || viewportCenter <= centers[0]) return 0;
  const last = centers.length - 1;
  if (viewportCenter >= centers[last]) return 1;

  for (let index = 0; index < last; index += 1) {
    const start = centers[index];
    const end = centers[index + 1];
    if (viewportCenter >= start && viewportCenter <= end) {
      const span = Math.max(1, end - start);
      const localProgress = (viewportCenter - start) / span;
      return Math.max(0, Math.min(1, (index + localProgress) / last));
    }
  }
  return 0;
}

/** Find the story scene whose center is closest to the viewport center. */
export function getNearestStoryStageIndex(
  centers: readonly number[],
  viewportCenter: number
): number {
  if (centers.length === 0) return -1;
  let nearestIndex = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;

  centers.forEach((center, index) => {
    const distance = Math.abs(center - viewportCenter);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestIndex = index;
    }
  });

  return nearestIndex;
}
