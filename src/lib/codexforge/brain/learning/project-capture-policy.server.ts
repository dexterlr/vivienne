import "server-only";
import { randomUUID } from "node:crypto";
import { openCreatorNativeRoot } from "../../creator/creator-native-filesystem.server";

const directory = [".codexforge", "brain"];
const file = ["project-capture.json"];

/** An installation's persistent admission boundary; restarting never enrolls older chats. */
export function projectCaptureSince(): number | null {
  try {
    const root = openCreatorNativeRoot(directory, "existing");
    try {
      const policy = JSON.parse(root.readFile(file, 1024).toString("utf8"));
      if (policy.version !== 1 || !Number.isSafeInteger(policy.since) || policy.since <= 0) {
        throw new Error("Invalid project capture settings.");
      }
      return policy.since;
    } finally { root.close(); }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "not_found") return null;
    throw error;
  }
}

export function enableProjectCapture(): void {
  if (projectCaptureSince() !== null) return;
  const root = openCreatorNativeRoot(directory, "persistent");
  try {
    root.writeAtomicExclusive(file, ".capture-" + randomUUID() + ".tmp",
      Buffer.from(JSON.stringify({ version: 1, since: Date.now() })));
  } catch (error) {
    if (projectCaptureSince() === null) throw error;
  } finally { root.close(); }
}
