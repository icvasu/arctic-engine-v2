import type { Stage } from "@arctic/ui/model.ts";

/** Plain-language funnel stage, as a contributor reads it. */
export const STAGE_COPY: Record<Stage, string> = {
  assessment: "Test pending",
  assessment_review: "Test in review",
  offered: "Offer waiting",
  active: "Active",
  rejected: "Not selected",
  removed: "Removed"
};

/** How urgent each stage's next action is for the contributor (lower = show first). */
export const STAGE_PRIORITY: Record<Stage, number> = {
  offered: 0,
  assessment: 1,
  active: 2,
  assessment_review: 3,
  rejected: 4,
  removed: 5
};
