import type { ReplayResult, ReplayRule } from "./hypothesis-replay";

export const MAX_THESIS_LENGTH = 2000;

export type SavedHypothesis = {
  id: string;
  parentId: string | null;
  briefId: string;
  briefDate: string;
  capturedAt: string;
  savedAt: string;
  thesis: string;
  sourceUrl: string | null;
  sourceTitle: string | null;
  rule: ReplayRule;
  fixtureVersion: string | null;
  methodVersion: string | null;
  result: ReplayResult | null;
};
