// Generated from the reviewed Windows page list.
const pages = new Set<string>([
  "/",
  "/activity",
  "/agent-progress",
  "/ai-efficiency",
  "/ai-providers",
  "/brain",
  "/jarvis",
  "/jarvis-audit",
  "/jarvis-chatbot",
  "/jarvis-chatbot/review",
  "/jarvis-safety",
  "/jarvis-trading",
  "/jarvis-trading/crypto",
  "/jarvis-trading/simulator",
  "/jarvis-websites",
  "/local-jobs",
  "/memory",
  "/mission-control",
  "/model-checks",
  "/security-centre",
  "/social-studio",
  "/social-studio/manage",
  "/social-studio/workbench",
  "/unreal",
  "/updates",
  "/validation",
  "/video-projects",
  "/work-assistant"
]);
export function installedPage(href: string) {
  if (href.startsWith("#") || href.startsWith("?")) return true;
  const path = href.split(/[?#]/,1)[0];
  return pages.has(path.length > 1 ? path.replace(/\/$/,"") : path);
}
