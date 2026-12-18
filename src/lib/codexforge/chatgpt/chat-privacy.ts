// An explicit request to stay on-device takes precedence over the account's opt-in.
const localInstructions = [
  /\b(?:local[- ]only|offline[- ]only|(?:stay|work|run|remain) offline|keep (?:it |this )?(?:local|private|offline))\b/i,
  /\b(?:do|answer|process|run|handle) (?:it|this|this (?:request|question|task)) (?:entirely )?offline\b/i,
  /\b(?:only (?:use|ask)|(?:use|ask) (?:only|just)) (?:the |a |my |our )?local (?:model|ai|assistant)\b/i,
  /\b(?:use|ask) (?:the |a |my |our )?local (?:model|ai|assistant) only\b/i,
  /\b(?:keep|process|run) (?:this|it|everything|this (?:request|turn|question)) on (?:this|my|our|the) (?:pc|device|computer|machine)\b/i,
  /\b(?:no|without(?: using| asking| calling| consulting| contacting)?) (?:(?:any|the|an?) )?(?:chatgpt|gpt|claude|anthropic|cloud|outside help|internet|external (?:providers?|models?|services?|help))\b/i,
  /\b(?:do not|don't|never) (?:send|share|consult|go online|(?:ask|call|use|contact) (?:(?:any|the|an?) )?(?:chatgpt|gpt|claude|anthropic|cloud|internet|external (?:providers?|models?|services?)))\b/i,
  /\b(?:stay|remain|work|run) (?:strictly |entirely )?local(?:ly)?\b|\b(?:on[- ]device only|do(?:n't| not) (?:upload|transmit)|must(?:n't| not) leave (?:my|this|the) (?:pc|device|machine|computer))\b/i,
  /\b(?:use|ask) (?:only )?(?:the |my |our )?(?:local (?:model|assistant)|ollama)\b/i,
];

export function requestsLocalProcessing(text: string): boolean {
  const normalized = text.replaceAll("’", "'").replace(/\s+/gu, " ");
  return localInstructions.some(pattern => pattern.test(normalized));
}

export function asksForMissingFacts(question: string) {
  return /\b(?:what|which|when|where|how much)\b[^?.!\n]{0,80}\b(?:did|have) (?:i|we) (?:say|said|set|choose|chosen|give|given|tell|told|specif\w*|mention\w*|agree\w*|promis\w*|chang\w*|decid\w*)\b/i.test(question)
    || /\bwhat(?: (?:was|is)|['’]s) (?:my|our) (?:deadline|opening balance|budget|reserve|fee|start time)\b/i.test(question)
    || /\bwhen (?:is|was|are|were) (?:my|our) (?:deadline|meeting|review|updates? due|report due)\b/i.test(question)
    || /\b(?:haven['’]t|have not|didn['’]t|did not) (?:give|given|supply|supplied|specify|specified|provide|provided) (?:you )?(?:the|a|any) (?:inputs?|amounts?|dates?|times?|data)\b/i.test(question);
}
