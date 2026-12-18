import type {
  CodexForgeCommand,
  CodexForgeCommandGroup,
  CodexForgeCommandGroupInput,
  CodexForgeCommandGroupModel,
} from "./command-palette-types";

const GROUP_ORDER: readonly CodexForgeCommandGroup[] = [
  "User features",
  "Developer diagnostics",
  "Navigate",
  "Stabilize",
  "Patch workflow",
  "Verification",
  "Memory",
  "Runtime",
  "Handoff",
  "Creative",
  "Validation",
  "Safety",
  "Next action",
] as const;

const GROUP_DESCRIPTIONS: Record<CodexForgeCommandGroup, string> = {
  "User features": "Pages and tools in Vivienne.",
  "Developer diagnostics": "Historical, preview, wiring, and phase routes kept outside the normal journey.",
  Navigate: "Route search and safe navigation.",
  Stabilize: "Regression triage, fix queue, and stabilization review.",
  "Patch workflow": "Preview-only patch preparation and review gates.",
  Verification: "Copy and review validation output.",
  Memory: "Memory candidate review without auto-promotion.",
  Runtime: "Runtime event journal audit and review handoffs.",
  Handoff: "Continuity Handoff Packet prompts and validation checklist.",
  Creative: "Creative preview surfaces and handoffs.",
  Validation: "Copyable build, smoke, and git checks.",
  Safety: "Blocked mutation pathways and authority guidance.",
  "Next action": "Safe continuation and checkpoint recommendations.",
};

function stableGroupId(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function buildCodexForgeCommandGroup(
  input: CodexForgeCommandGroupInput,
  order: "priority" | "search" = "priority"
): CodexForgeCommandGroupModel {
  const priority = input.priority ?? GROUP_ORDER.indexOf(input.label) * 10;
  const commands = [...(input.commands ?? [])];
  if (order === "priority") {
    commands.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  }
  return {
    id: input.id ?? stableGroupId(input.label),
    label: input.label,
    description: input.description ?? GROUP_DESCRIPTIONS[input.label],
    priority,
    commands,
  };
}

export function buildCodexForgeCommandGroups(
  commands: readonly CodexForgeCommand[],
  order: "priority" | "search" = "priority"
): CodexForgeCommandGroupModel[] {
  const labels = order === "search" ? [...new Set(commands.map(command => command.group))] : GROUP_ORDER;
  return labels.map((label) =>
    buildCodexForgeCommandGroup({
      label,
      commands: commands.filter((command) => command.group === label),
    }, order)
  ).filter((group) => group.commands.length > 0);
}

export function summarizeCodexForgeCommandGroups(
  groups: readonly CodexForgeCommandGroupModel[]
): string {
  return groups.map((group) => `${group.label}: ${group.commands.length}`).join("; ");
}
