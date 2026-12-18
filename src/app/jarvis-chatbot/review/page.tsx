import type { Metadata } from "next";
import { chatGPTSignInFailureMessage } from "@/lib/codexforge/chatgpt/accounts.types";
import { ExpertReview } from "./ExpertReview";

export const metadata: Metadata = {
  title: "Expert review",
  description: "Preview a compact question and evidence before asking a connected ChatGPT account for a review.",
};

export default async function JarvisChatbotReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ chatgpt?: string | string[]; reason?: string | string[] }>;
}) {
  const { chatgpt, reason } = await searchParams;
  const signInOutcome = chatgpt === "connected" || chatgpt === "cancelled" || chatgpt === "failed" ? chatgpt : null;
  const failure = chatgpt === "failed" ? chatGPTSignInFailureMessage(reason) : null;
  return <ExpertReview signInOutcome={signInOutcome} signInFailure={failure} />;
}
