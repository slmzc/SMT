import type { ScoreVerdict } from "@smia/shared";

export const SCORE_TEXT: Record<ScoreVerdict, string> = {
  "too-few": "too few to tell skill from luck",
  above: "rose more often than chance explains",
  "no-difference": "no clear difference from chance",
  below: "rose less often than signals in general",
};
