import Link from "@/LocalLink";
import { newsBriefHref } from "../../trading-research/daily-brief-types";

export function SavedNewsBriefReply({ text, briefId }: { text: string; briefId: string }) {
  const href = newsBriefHref(briefId);
  const summary = text.slice(0, -(href.length + 1));
  return <>
    <p style={{ whiteSpace: "pre-line" }}>{summary}</p>
    <Link href={href}>Open saved brief in Trader Builder</Link>
  </>;
}
