import type { Metadata } from "next";
import JarvisTradingWorkspacePageClient from "./page-client";

export const metadata: Metadata = {
  title: "Trading Research",
  description: "Scan market observations and financial news, then explore trading strategies with Vivienne.",
};

export default async function JarvisTradingWorkspacePage({
  searchParams,
}: {
  searchParams: Promise<{ conversation?: string | string[]; brief?: string | string[] }>;
}) {
  const { conversation, brief } = await searchParams;
  const conversationId = typeof conversation === "string" && conversation ? conversation : null;
  const briefId = brief === undefined ? null : typeof brief === "string" ? brief : "";
  return <JarvisTradingWorkspacePageClient conversationId={conversationId} briefId={briefId} />;
}
