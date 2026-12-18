import type { ProjectMemoryEntry } from "./project-learning";

const reserve = /\b(?:reserve[ds]?|ring[- ]?fenced|set aside|keep back)\b/iu;
export function purchaseQuestion(text: string) {
  return reserve.test(text) && /\b(?:buy|bought|purchase|purchasing|afford|items?|units?|shares?)\b/iu.test(text) &&
    /\b(?:fee|price|each|whole (?:items|units|shares)|jarvis purchase fixture)\b/iu.test(text) &&
    /£|\bpence\b|\bcash\b|\bbalance\b/iu.test(text) && !/[$€¥]|\b(?:dollars?|euros?|cents?)\b/iu.test(text);
}

export function purchaseDecision(entry: ProjectMemoryEntry) {
  return /\bJarvis purchase fixture\b/iu.test(entry.text);
}

type Purchase = { opening: number; reserve: number; price: number; fee: number };

function calculate({ opening, reserve, price, fee }: Purchase) {
  const count = Math.max(0, Math.floor((opening - reserve - fee) / price));
  const closing = opening - count * price - (count ? fee : 0);
  return { count, closing, free: closing - reserve };
}

/** Recompute the cited check, including maximum quantity. A merely similar note cannot enable this rule. */
export function checkedPurchaseSource(decision: ProjectMemoryEntry, outcomes: readonly ProjectMemoryEntry[]) {
  if (decision.sourceType !== "project-note" || !/^For the Jarvis purchase fixture, calculate in integer pence\. The reserve limits how many items can be bought\. It remains part of the closing cash balance\.$/iu.test(decision.text)) return;
  const check = /^A local arithmetic check started with (\d+) pence, reserved (\d+), and bought (four|\d+) items at (\d+) pence with one (\d+)-pence fee\. Closing cash was (\d+) pence, of which (\d+) pence was free to spend\.(?: A fifth item would breach the reserve\.)?$/iu;
  let verified: ProjectMemoryEntry | undefined;
  for (const entry of outcomes) {
    // The measured model error is a counterexample to deducting the reserve twice.
    if (entry.kind === "did-not-work" && /^In the eight-task local review, GPT-OSS 120B with medium reasoning returned \d+ pence for total remaining cash\. That figure excluded the \d+-pence reserve\.$/iu.test(entry.text)) continue;
    const m = entry.kind === "worked" && entry.sourceType === "project-note" && check.exec(entry.text);
    if (!m) return;
    const [opening, reserve, count, price, fee, closing, free] = m.slice(1).map(s => s === "four" ? 4 : Number(s));
    if (![opening, reserve, count, price, fee, closing, free].every(Number.isSafeInteger) || opening < reserve || !price) return;
    const actual = calculate({ opening, reserve, price, fee });
    if (actual.count !== count || actual.closing !== closing || actual.free !== free ||
        (entry.text.includes("fifth item") && count !== 4)) return;
    verified = entry;
  }
  return verified;
}

export const purchaseMethod = "For whole units at one price with one fee payable on purchase, use integer pence. " +
  "Units = max(0, floor((opening - reserve - fee) / price)). Applied fee = fee if units > 0, otherwise 0. " +
  "Closing = opening - units × price - applied fee. Spendable = closing - reserve. " +
  "Verify closing = spendable + reserve. remainingPence (all cash left) is closing, including the reserve. " +
  "Use the new amounts and confirm that one more unit would breach the reserve. Clarify any different fee or quantity rule.";

/** Match the complete calculation request. Extra conditions, mixed currencies and ambiguous fees go to the local model. */
export function purchaseCalculation(question: string): string | null {
  const amounts: number[] = [];
  const tokens = question.replace(/£(\d+(?:\.\d{1,2})?)(?![\d.]\d)|\b(\d+)[ -]?(?:pence|p)\b/giu,
    (_, pounds: string | undefined, pence: string | undefined) => {
      const [whole, fraction = ""] = (pounds ?? "0").split(".");
      amounts.push(pounds === undefined ? Number(pence) : Number(whole) * 100 + Number(fraction.padEnd(2, "0")));
      return "@" + (amounts.length - 1);
    });
  if (amounts.length !== 4 || amounts.some(value => !Number.isSafeInteger(value) || value > 1_000_000_000)) return null;
  const clauses = tokens.trim().replace(/\s+/gu, " ").replace(/^in a fictional ledger[ ,]+/iu, "")
    .split(/\s*[,;]\s*|\.\s+|\s+and\s+(?=(?:a |one |keep |reserve |set aside |each |how many ))/iu)
    .map(clause => clause.trim().replace(/\.$/u, "")).filter(Boolean);
  const request = clauses.pop() ?? "";
  // Preserve literal JSON key casing. Only these two fields have a known numeric meaning.
  const json = /^(?:return|give)(?: only)? (?:a )?json(?: object)? with (.+)$/iu.exec(request)?.[1];
  const asJson = json !== undefined;
  if (asJson) {
    if (!/^units(?: \(maximum whole (?:items|units|shares) (?:[Ii]|we|you) can buy\))? and remainingPence(?: \(all cash left after buying\))?$/u.test(json)) return null;
  } else if (!/^(?:how many(?: whole)? (?:items|units|shares) (?:can (?:i|we|you) (?:buy|afford)|can be bought)|(?:calculate|find) (?:the )?(?:maximum (?:purchase|quantity)|maximum number of (?:items|units|shares)))(?: (?:and|with) (?:the |what(?: is|['’]s) (?:the |my |our )?|how much )?(?:cash (?:is )?(?:left|remains)|remaining cash|closing cash|free cash|spendable cash)(?: and (?:the )?(?:free|spendable) cash)?)?[?!.]?$/iu.test(request)) return null;
  const roles: Record<keyof Purchase, RegExp> = {
    opening: /^(?:(?:(?:i|we|you) (?:have|start with)|starting (?:cash|balance)(?: of| is)?|start(?:ing)? with|budget(?: of| is)?|cash(?: balance)?(?: of| is)?) (@\d)(?: (?:in cash|cash))?|(@\d) (?:cash|budget))$/u,
    reserve: /^(?:(?:after keeping|keep|reserve|hold back|set aside|(?:a )?reserve(?: of| is)?) (@\d)(?: (?:in reserve|as (?:a )?reserve|aside))?|(@\d) reserve)$/u,
    price: /^(?:(?:(?:(?:i|we|you) (?:may|can) buy (?:whole )?)?(?:items?|units?|shares?) (?:at|cost)|each (?:item|unit|share) (?:costs|is)|(?:unit )?price(?: of| is)?) (@\d)(?: each)?|(@\d) (?:each|per (?:item|unit|share)))$/u,
    fee: /^(?:with )?(?:(?:a |one )?(?:single |one[- ]time |flat )?(@\d) (?:purchase |transaction )?fee|(?:a |one )?(?:single |one[- ]time |flat )?(?:purchase |transaction )?fee(?: of| is)? (@\d))(?: (?:applies |payable )?(?:only )?(?:if (?:i|we|you) buy(?: anything)?|on purchase))?$/u
  };
  const values: Partial<Purchase> = {};
  let feeOnPurchase = false;
  for (const clause of clauses) {
    let matched = false;
    for (const role of Object.keys(roles) as (keyof Purchase)[]) {
      const match = roles[role].exec(clause.toLowerCase());
      if (!match) continue;
      if (values[role] !== undefined) return null;
      values[role] = amounts[Number((match[1] ?? match[2]).slice(1))];
      matched = true;
      if (role === "fee") feeOnPurchase = /\b(?:purchase|transaction|if)\b/iu.test(clause);
      break;
    }
    if (!matched) return null;
  }
  const { opening, reserve, price, fee } = values;
  if (opening === undefined || reserve === undefined || !price || fee === undefined || reserve > opening) return null;
  const { count, closing, free } = calculate({ opening, reserve, price, fee });
  if (!count && fee && !feeOnPurchase) return null;
  if (asJson) return JSON.stringify({ units: count, remainingPence: closing });
  return count + (count === 1 ? " whole unit" : " whole units") + ". Closing cash is " + closing + " pence, including the " +
    reserve + "-pence reserve. Free cash is " + free + " pence. Purchase fee charged: " + (count ? fee : 0) + " pence.";
}
