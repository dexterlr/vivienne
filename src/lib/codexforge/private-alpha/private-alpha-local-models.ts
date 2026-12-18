import {
  PRIVATE_ALPHA_OLLAMA_120B_RUNTIME_MODEL_KEY,
  PRIVATE_ALPHA_OLLAMA_RUNTIME_MODEL_KEY,
} from "./private-alpha-types";

export const PRIVATE_ALPHA_OLLAMA_20B_INSTALLED_DIGEST =
  "17052f91a42e97930aa6e28a6c6c06a983e6a58dbb00434885a0cf5313e376f7" as const;
export const PRIVATE_ALPHA_OLLAMA_120B_INSTALLED_DIGEST =
  "714d86958b6e870a9320e78126ac1ce3477727a1cd9bf7194b8ace0d84c62fd8" as const;

export const PRIVATE_ALPHA_LOCAL_MODEL_SELECTIONS = Object.freeze([
  Object.freeze({
    modelKey: PRIVATE_ALPHA_OLLAMA_RUNTIME_MODEL_KEY,
    runtimeModel: "gpt-oss:20b" as const,
    installedDigest: PRIVATE_ALPHA_OLLAMA_20B_INSTALLED_DIGEST,
    maximumOutputTokens: 4096 as const,
    thinkLevel: "low" as const,
  }),
  Object.freeze({
    modelKey: PRIVATE_ALPHA_OLLAMA_120B_RUNTIME_MODEL_KEY,
    runtimeModel: "gpt-oss:120b" as const,
    installedDigest: PRIVATE_ALPHA_OLLAMA_120B_INSTALLED_DIGEST,
    maximumOutputTokens: 4096 as const,
    thinkLevel: "medium" as const,
  }),
]);

export type PrivateAlphaLocalModelSelection =
  (typeof PRIVATE_ALPHA_LOCAL_MODEL_SELECTIONS)[number];
export type PrivateAlphaLocalRuntimeModel =
  PrivateAlphaLocalModelSelection["runtimeModel"];
export type PrivateAlphaLocalRuntimeModelKey =
  PrivateAlphaLocalModelSelection["modelKey"];

export const PRIVATE_ALPHA_DEFAULT_LOCAL_MODEL_SELECTION =
  PRIVATE_ALPHA_LOCAL_MODEL_SELECTIONS[0];

// Jarvis-family activation is intentionally separate from the legacy/Creator default.
// Creator remains pinned to PRIVATE_ALPHA_DEFAULT_LOCAL_MODEL_SELECTION.
export const JARVIS_ACTIVE_LOCAL_MODEL_SELECTION =
  PRIVATE_ALPHA_LOCAL_MODEL_SELECTIONS[1];

export function resolvePrivateAlphaLocalModelSelection(
  modelKey: PrivateAlphaLocalRuntimeModelKey
): PrivateAlphaLocalModelSelection {
  const selection = PRIVATE_ALPHA_LOCAL_MODEL_SELECTIONS.find(
    (candidate) => candidate.modelKey === modelKey
  );
  if (!selection) {
    throw new Error("Unsupported local private-alpha model key.");
  }
  return selection;
}
