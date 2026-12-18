// A labelled answer reports an outcome. The same words inside a question or a
// request for a recap name the information the operator wants to retrieve.
const outcomeAnswer = /^what (?:worked|works|failed|fails|(?:didn't|did not|doesn't|does not) work)\s*(?::\s*\S|\s+(?:was|were|is)\s+\S)/iu;
const indirectOutcome = /\b(?:what|which|why|whether)\b[^.!?;:]*?\b(?:work(?:ed|s)?|fail(?:ed|s|ures?)?|pass(?:ed|es)?|succeeded|went wrong)\b/iu;
const inquiry = /\b(?:ask(?:ing)?|remind(?:s|ing)?|recall|remember|retrieve|tell|show|find(?: out)?|figure out|check|verify|see|know|understand|learn|wonder)(?: (?:me|us|again|about|of))*\s*$/iu;
const requestForResults = /^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:remind|recap|summari[sz]e|list|identify|retest|rerun|re-run|investigate|look up)\s+\S/iu;

/** Preserve the observation before an appended request, including a question in the same sentence. */
export function beforeFollowUpRequest(text: string): string {
  const boundary = /(?:,\s*|\s+(?:(?:and|so|then)\s+)?)(?=(?:(?:can|could|will|would) you\s+(?:please\s+)?|please\s+)(?:check|confirm|verify|test|retest|re-?run|tell|show|remind|explain|recap|find)\b)/iu.exec(text);
  return boundary ? text.slice(0, boundary.index).trimEnd() : text;
}

export function isChatRecallQuestion(clause: string): boolean {
  const text = clause.trim().replaceAll("’", "'");
  if (outcomeAnswer.test(text) || /^(?:retest|re-?run) (?:failed|passed|worked|succeeded)(?:[.!]?$|\s+(?:after|before|on|in|with|again|because)\b)/iu.test(text)) return false;
  const indirect = indirectOutcome.exec(text);
  return /^(?:what|which|who|why|how)\b/iu.test(text) ||
    (!!indirect && inquiry.test(text.slice(0, indirect.index))) || requestForResults.test(text);
}

// The object matters: "keep the Brain in planning mode" can be a product
// decision, while a limit on this reply or conversation belongs to this turn.
export function isChatTurnInstruction(clause: string): boolean {
  const text = clause.trim().replaceAll("’", "'")
    .replace(/^(?:yes|no|ok(?:ay)?|actually)[,;]\s*/iu, "")
    .replace(/^(?:for (?:now|this (?:chat|turn|task|session|conversation)),?\s+)/iu, "")
    .replace(/^(?:(?:can|could|will|would) you\s+|let(?:'s| us)\s+)?(?:please\s+)?/iu, "");
  const turnMode = /^keep\s+(?:it|this(?:\s+(?:chat|turn|task|session|conversation|request|reply|response|answer|review))?|the (?:chat|turn|task|session|conversation|request|reply|response|answer|review))\s+(?:(?:strictly|just)\s+)?(?:planning[-\s]only|read[-\s]only|in planning mode)(?=$|[.!?,;]|\s+(?:for|until|while|and|without|please)\b)/iu;
  return turnMode.test(text) || /^keep (?:this|the|our|my) (?:chat|conversation) open\b/iu.test(text) ||
    /^use only (?:your|the) (?:opening|initial) context\b/iu.test(text);
}

// A tool used only to fetch the saved reminder does not execute the tests in it.
const reminderLookup = /\b(?:run|use) (?:the |your |our )?(?:(?:normal|separate|delegated|project|opening|brain|memory) )+lookup\b|\b(?:a |the )?delegated (?:brain )?lookup,\s*run it as instructed\b/giu;
const newWorkRequest = /(?:^|[.!?,:;—]|\b(?:and|then|also|but)\b)\s*(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:actually\s+)?(?:re-?run|retest|run|execute|implement|fix|change|build|add|remove)\b/iu;

/** In these tasks the current check retrieves or attributes earlier tests; it does not run those tests. */
export function verifiesSavedResults(message: string): boolean {
  const lookup = /^(?:(?:can|could|will|would) you\s+)?(?:please\s+)?(?:run|use|test|check|verify)\s+(?:the |our )?(?:(?:separate|combined|project|brain|memory|reminder)\s+)+(?:lookup|recall)\b/iu;
  const attribution = /\b(?:check|verify|confirm) whether\b[^.!?]*\b(?:came|comes?) from (?:that|the (?:original|earlier|recorded))\b[^.!?]*\b(?:re-?run|test|check)\b/iu;
  return (lookup.test(message.trim()) || attribution.test(message)) &&
    !/\b(?:and|then|also|but)\s+(?:actually\s+)?(?:run|re-?run|retest|execute)\s+(?:the\s+)?(?!lookup\b|recall\b)\S/iu.test(message);
}

/** A historical answer to a recall-only turn is a repeat, not a new trial. */
export function isOutcomeRecallOnlyTurn(message: string): boolean {
  const contextOnly = /\bread[- ]only recall (?:check|test)|\b(?:only (?:from|using)|from|using only) (?:the |your |our )?(?:project (?:memory|context)|startup notes?|(?:opening |topic-specific |supplied )+(?:reminder|memory)|(?:context|notes?) (?:already|automatically) (?:delivered|supplied))\b|\bwhat does (?:the |our )?(?:updated )?project memory say\b/iu;
  // Questions about which source establishes a result also elicit historical prose,
  // even when the answer itself omits the citation.
  const sourceQuestion = /\b(?:do(?:es)?|did|can)\s+(?:the |your |our |that |these )?(?:opening (?:memory|context)|(?:project )?notes?|chat reports?)\b[^.!?]*?\b(?:tie|give|list|identify|mention|show|say|report|record|attribute|establish|confirm|support|repeat|refer)\w*\b/iu;
  const onlySource = /\b(?:(?:using only|use only|only (?:using|from)) (?:the |your |our )?(?:chat reports?|project notes?)|(?:from|using) (?:the |your |our )?(?:chat reports?|project notes?) alone)\b/iu;
  const work = message.replace(reminderLookup, "retrieve the reminder");
  if ((contextOnly.test(message) || onlySource.test(message) || sourceQuestion.test(message)) &&
      !newWorkRequest.test(work) && !/\b(?:and|then|also|but)\s+(?:actually\s+)?(?:test|check|verify|inspect|try)\s+(?:it|the|this|that|my|our|a)\b/iu.test(work)) return true;
  const clauses = message.trim().split(/[.!?;\n]+|,\s*then\s+|\s+(?:and|then)\s+(?=(?:please\s+)?keep\s)/iu)
    .map(part => part.trim()).filter(Boolean);
  let asked = false;
  for (const clause of clauses) {
    // A rerun or another requested action can supply fresh evidence in the same reply.
    if (/(?:^|[,—:]|\b(?:and|then|also|but)\b)\s*(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:re-?run|retest|run|test|try|check|verify|fix|build|implement|investigate|execute|change|update|make|add|remove|switch|enable|disable)\b/iu.test(clause)) return false;
    if (isChatTurnInstruction(clause) || /^(?:i(?:'m| am)|we(?:'re| are)) (?:reviewing|looking back (?:at|on))\s+\S/iu.test(clause)) continue;
    if (!/^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:(?:remind|tell|show|recap|summari[sz]e|list|recall)(?:\s+(?:me|us|again|of|about))*\s+)?(?:what|which|why)\b/iu.test(clause) ||
        !indirectOutcome.test(clause) || outcomeAnswer.test(clause)) return false;
    asked = true;
  }
  return asked;
}
