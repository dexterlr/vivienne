import "server-only";

import { readPrivateAlphaKillSwitchState } from "../private-alpha/private-alpha-kill-switch.server";
import { PRIVATE_ALPHA_DEFAULT_LOCAL_MODEL_SELECTION } from "../private-alpha/private-alpha-local-models";
import { createPrivateAlphaOllamaClientForSelection, PrivateAlphaOllamaError } from "../private-alpha/private-alpha-ollama.server";

const limits = { promptCharacters: 16_384, outputCharacters: 8_000, outputTokens: 640 } as const;
const busyKey = Symbol.for("codexforge.social-manager.suggestion-in-progress");
const runner = process as typeof process & { [busyKey]?: boolean };
const failures = {
  model_busy: [409, "Another social suggestion is running. Wait for it to finish."],
  model_paused: [409, "Local generation is paused by the safety switch."],
  model_unavailable: [503, "The local suggestion model is unavailable. Check Ollama and its installed gpt-oss:20b model."],
  model_timeout: [504, "The local model timed out. You can try the suggestion again."],
  model_output_invalid: [502, "The local model returned an incomplete or unreadable suggestion. Try again."],
  prompt_too_long: [400, "Enter a nonempty suggestion request within the local model's text limit."],
} as const;

export class SocialSuggestionModelError extends Error {
  readonly status: number;
  constructor(readonly code: keyof typeof failures) {
    super(failures[code][1]);
    this.name = "SocialSuggestionModelError";
    this.status = failures[code][0];
  }
}

async function checkSafetySwitch() {
  if ((await readPrivateAlphaKillSwitchState()).killSwitchEngaged) throw new SocialSuggestionModelError("model_paused");
}

/** Run once from an explicit suggestion request. Reading a draft never calls this function. */
export async function generateSocialSuggestion(prompt: string): Promise<string> {
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > limits.promptCharacters) {
    throw new SocialSuggestionModelError("prompt_too_long");
  }
  if (runner[busyKey]) throw new SocialSuggestionModelError("model_busy");
  runner[busyKey] = true;
  try {
    await checkSafetySwitch();
    const model = PRIVATE_ALPHA_DEFAULT_LOCAL_MODEL_SELECTION;
    const client = createPrivateAlphaOllamaClientForSelection(model);
    const availability = await client.getAvailability();
    if (!availability.modelAvailable) {
      throw new SocialSuggestionModelError(availability.errorCode === "ollama_timeout" ? "model_timeout" : "model_unavailable");
    }
    await checkSafetySwitch();
    const response = await client.generateApprovedText({
      model: model.runtimeModel,
      approvedRequestText: prompt,
      maximumInputCharacters: limits.promptCharacters,
      maximumOutputTokens: limits.outputTokens,
    });
    await checkSafetySwitch();
    if (response.doneReason === "length" || response.outputText.length > limits.outputCharacters) {
      throw new SocialSuggestionModelError("model_output_invalid");
    }
    const value: unknown = JSON.parse(response.outputText);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new SocialSuggestionModelError("model_output_invalid");
    return JSON.stringify(value);
  } catch (error) {
    if (error instanceof SocialSuggestionModelError) throw error;
    if (error instanceof PrivateAlphaOllamaError) {
      if (error.code === "ollama_timeout") throw new SocialSuggestionModelError("model_timeout");
      if (["ollama_output_too_large", "ollama_malformed_response", "ollama_empty_response"].includes(error.code)) {
        throw new SocialSuggestionModelError("model_output_invalid");
      }
    }
    if (error instanceof SyntaxError) throw new SocialSuggestionModelError("model_output_invalid");
    throw new SocialSuggestionModelError("model_unavailable");
  } finally {
    delete runner[busyKey];
  }
}
