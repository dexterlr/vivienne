import type { ManagerPlatform } from "./payload";

export type SuggestionMode = "draft" | "fresh-take" | "experiment";
export type SuggestionPlatform = ManagerPlatform;
/** Totals from the same posts, platform, and observation period. Zero is a measured value. */
export type SuggestionMetrics = {
  posts: number;
  views: number;
  metric: "saves" | "clicks" | "shares" | "comments" | "likes";
  events: number;
};
export type SuggestionTarget = { id: string; revision: number };
export type SuggestionSource = {
  title: string;
  text: string;
  kind: "post" | "brief";
  platform?: SuggestionPlatform;
  metrics?: SuggestionMetrics;
};
export type SuggestionRequest = {
  mode: SuggestionMode;
  platform: SuggestionPlatform;
  audience: string;
  idea: string;
  source?: SuggestionSource;
  /** Measured totals entered for the selected platform, as an alternative to saved source metrics. */
  metrics?: SuggestionMetrics;
};
export type SocialSuggestion = {
  hook: string;
  caption: string;
  hashtags: { tag: string; why: string }[];
  experiment: { change: string; measurement: string; baseline: string } | null;
};
export type SuggestionAcceptance = {
  target: SuggestionTarget;
  platform: SuggestionPlatform;
  suggestion: SocialSuggestion;
};
export type SocialSuggestionPanelProps = {
  /** Identify the open editable draft, including a revision that changes on edits. */
  target: SuggestionTarget | null;
  /** The post/brief currently selected in the manager. Only supply the user's own content. */
  source?: SuggestionSource;
  /** Stage the accepted suggestion for review only if this exact ID and revision still match. */
  onAccept: (value: SuggestionAcceptance) => Promise<void> | void;
};
