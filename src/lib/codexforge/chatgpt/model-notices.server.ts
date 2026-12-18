import "server-only";
import { models, type PlanModel } from "../model-checks/samples";

// Only report exact model names from retirement headings. No third-party
// wording, URLs or dates are copied into the application or used to route.
export function retirementHeadings(html: string): PlanModel[] | null {
  const article = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/iu)?.[1];
  if (!article) return null;
  const headings = [...article.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/giu,"")
    .matchAll(/<h[1-4]\b[^>]*>([\s\S]{1,768}?)<\/h[1-4]>/giu)]
    .map(match => match[1].replace(/<[^>]+>/gu,"").replace(/&nbsp;|\u00a0/gu," ").trim());
  if (!headings.some(title => /20\d\d/u.test(title))) return null;
  const flagged = new Set<PlanModel>();
  for (const heading of headings) {
    if (!/\b(?:retir(?:e|ing|ement|ed|ements)|sunset(?:ting)?|deprecat(?:ed|ion|ing))\b/iu.test(heading)) continue;
    for (const match of heading.matchAll(/\bgpt[- ](\d{1,3}(?:\.\d{1,3})?)[- ](sol|astra)(?:\s+(?:and|&)\s+(sol|astra))?\b(?![-\w])/giu)) {
      for (const family of [match[2],match[3]]) {
        const id = "gpt-" + match[1] + "-" + family?.toLowerCase();
        if (id === models[1] || id === models[2]) flagged.add(id);
      }
    }
  }
  return [...flagged];
}

export async function fetchRetirements(fetcher = fetch) {
  const response = await fetcher("https://help.openai.com/en/articles/9624314-model-release-notes",{
    credentials:"omit", referrerPolicy:"no-referrer", redirect:"error", cache:"no-store", signal:AbortSignal.timeout(5000),
  });
  if (!response.body || response.status !== 200 || !/^text\/html(?:;|$)/iu.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, text = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) return retirementHeadings(text + decoder.decode());
      size += part.value.length;
      if (size > 1048576) return null;
      text += decoder.decode(part.value,{ stream:true });
    }
  } finally { await reader.cancel().catch(()=>{}); }
}

let cache: { until:number; request:Promise<PlanModel[] | null> } | undefined;
export function checkNotices() {
  const now = Date.now();
  if (!cache || now >= cache.until) {
    cache = { until: now + 6 * 3600000, request:fetchRetirements().catch(()=>null) };
  }
  return cache.request;
}
