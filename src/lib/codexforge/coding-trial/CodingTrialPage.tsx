import { CodingTrialPanel } from "./CodingTrialPanel";
import { TRIAL_ID } from "./coding-trial";

export type TrialSearchParams = Record<string, string | string[] | undefined>;

export function codingTrialPage(params: TrialSearchParams, view: "review" | "validation") {
  if (params.proposal === undefined && params.conversation === undefined) return null;
  const id = typeof params.proposal === "string" && TRIAL_ID.test(params.proposal) ? params.proposal : "";
  const conversation = typeof params.conversation === "string" && TRIAL_ID.test(params.conversation) ? params.conversation : "";
  return <CodingTrialPanel key={id + conversation + view} id={id} conversation={conversation} view={view} />;
}
