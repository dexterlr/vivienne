import type { SocialStudioCollection } from "../../../lib/codexforge/social-studio/production-types";
import { studioEndpoint, studioRequest } from "../studio-client";
import { clipIdPattern, type Source } from "./shot-plan";

export async function linkedSource(clipId: string, signal: AbortSignal, read = studioRequest): Promise<Source | null> {
  if (!clipIdPattern.test(clipId)) throw Error("Invalid saved clip.");
  const collection = await read<SocialStudioCollection>(studioEndpoint, "GET", undefined, signal);
  const owners = collection.productions.filter(p => p.clipId === clipId);
  if (owners.length === 0) return null;
  if (owners.length !== 1 || !clipIdPattern.test(owners[0].id)) throw Error("Ambiguous production link.");
  const { production } = await read<{production: Source}>(studioEndpoint + "/" + owners[0].id, "GET", undefined, signal);
  if (production.id !== owners[0].id || production.clip?.clipId !== clipId || production.clipAvailability !== "available") {
    throw Error("The linked production has changed.");
  }
  return production;
}
