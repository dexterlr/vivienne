// SVG fills and Three.js materials share literal sRGB tones. A graph's saved
// metadata is independent of the display palette.
export const graphPalette = {
  canvas: "#151515",
  edge: "#777777",
  muted: "#ababab",
  related: "#cecece",
  selected: "#f5f5f5",
} as const;

export function graphKindTone(kind: string): string {
  switch (kind) {
    case "decision":
    case "project":
    case "workspace":
      return graphPalette.related;
    case "memory":
    case "conversation":
    case "note":
    case "research":
      return graphPalette.muted;
    default:
      return "#959595";
  }
}
