export function phrase(text: string) {
  return text.trim().toLowerCase().replace(/^(?:an?|the|our)\s+/u, "").replace(/[?!.]$/u, "").replace(/\s+/gu, " ").trim();
}

// Equate only the action. The named project subject and the entire affected object
// (including qualifiers) must still match the verified observation.
const verbs = {
  preserve: ["preserve", "preserves", "preserved", "retain", "retains", "retained", "keep", "keeps", "kept"],
  restore: ["restore", "restores", "restored"],
  reject: ["reject", "rejects", "rejected"],
  return: ["return", "returns", "returned"],
  normalize: ["normalize", "normalizes", "normalized"],
};

export function effectKey(verb: string, object: string) {
  const action = Object.entries(verbs).find(([, forms]) => forms.includes(verb))?.[0];
  if (!action) return "";
  const target = /^(?:keep|keeps|kept)$/u.test(verb) ? object.replace(/ intact$/u, "") : object;
  return action + " " + phrase(target);
}

type Intent = { subject: string; direct: boolean; effect: string; source?: "Codex" | "ChatGPT" };

export function solutionIntent(question: string): Intent | undefined {
  const text = question.trim().toLowerCase().replace(/[?!.]$/u, "")
    .replace(/^(?:(?:can|could|would) you )?(?:please )?/u, "").replace(/^(?:remind|tell|show) (?:me|us) /u, "");
  const lookup = text.replace(/ last time$/u, "");
  const topicFirst = /^for ([^,]+),\s*(?:which|what) (?:verified |checked |saved )?(?:fix|method|solution|approach) worked$/u.exec(lookup);
  if (topicFirst) return { subject: phrase(topicFirst[1]), direct: true, effect: "" };
  const attributed = /^(?:which|what) (?:fix|method|solution|approach) did (codex|chatgpt|gpt) (?:verify|check|recommend|suggest) for (.+)$/u.exec(lookup)
    ?? /^what did (codex|chatgpt|gpt) (?:verify|check|recommend|suggest) for (.+)$/u.exec(lookup);
  if (attributed) return { subject: phrase(attributed[2]), direct: true, effect: "", source: attributed[1] === "codex" ? "Codex" : "ChatGPT" };
  const direct = /^(?:which|what) (?:verified |checked |saved )?(?:solution|method|approach|fix) (?:worked|should (?:we|i) (?:use|reuse)|did (?:we|i) use) for (.+)$/u.exec(lookup)
    ?? /^what(?: is|['’]s) (?:our |the )?(?:verified |checked |saved )?(?:solution|method|approach|fix) for (.+)$/u.exec(lookup)
    ?? /^how (?:did (?:we|i) (?:solve|fix|handle)|(?:we|i) (?:solved|fixed|handled)) (.+)$/u.exec(lookup)
    ?? /^what did (?:we|i) use to (?:fix|solve|handle) (.+)$/u.exec(lookup);
  if (direct) return { subject: phrase(direct[1]), direct: true, effect: "" };
  const leading = /^for ([^,]+),\s*(how .+)$/u.exec(text);
  const action = /^how (?:can|should|do) (?:i|we) (\w+) (.+)$/u.exec(leading?.[2] ?? text);
  if (action) {
    const trailing = /^(.+?) (?:in|for) (.+)$/u.exec(action[2]);
    const subject = leading?.[1] ?? trailing?.[2];
    const object = leading ? action[2] : trailing?.[1];
    const avoidLoss = action[1] === "avoid" && object && /^(?:losing|dropping) (.+)$/u.exec(object);
    const effect = avoidLoss ? effectKey("preserve", avoidLoss[1]) : object && effectKey(action[1], object);
    if (subject && effect) return { subject: phrase(subject), direct: false, effect };
  }
  const task = /^(?:(?:how (?:can|should|do) (?:i|we)|help (?:us|me)(?: to)?) )?(?:prepare|implement|fix|parse|build|validate|test|handle|update|reuse (?:the |our )?(?:checked |verified )?(?:method|solution) for) (?:another |a new )?(.+?)(?: again)?$/u.exec(text);
  if (task) return { subject: phrase(task[1]), direct: false, effect: "" };
}
