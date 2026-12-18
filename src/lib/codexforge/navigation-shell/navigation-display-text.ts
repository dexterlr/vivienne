// Retained diagnostic catalogs use earlier product names. Their links and IDs stay stable.
export function navigationDisplayText(text: string): string {
  return text.replace(/\b(?:Jarvis|CodexForge)\b/g, "Vivienne");
}
