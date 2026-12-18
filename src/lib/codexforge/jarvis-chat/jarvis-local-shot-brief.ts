export const BLENDER_CLIP_STARTER = "Make a clip of a dancing dachshund on a Paris street.";

// Offer the fixed recipe only for a brief whose terms we recognise. An additional
// character, setting, instruction or constraint belongs in the ordinary chat.
const dog = /\b(?:dachshund|dachund|dachsund|dashund|dashhund|daschund|dachshound|sausage dog|wiener dog|weiner dog)\b/u;
const dance = /\b(?:dance|dances|dancing|dancy|dancey|danceing|dancin|dacing)\b/gu;
const paris = /\b(?:paris|parisian|parisien|parris)\b/gu;
const briefWords = new Set((
  "a an the this of with by me my i id we you our it to for please can could would " +
  "want like love see make making create animate animated animation render rendered generate " +
  "show design film movie clip video short original little doing through thru down up " +
  "on along across around in at street streets road roads boulevard local locally blender using " +
  "computer pc use have is that where shot scene featuring whos as"
).split(" "));
const workflowWords = new Set((
  "if ff say gpt codex and or do the heavy lifting liftinh save tokens work on my " +
  "any whatever ever app is best better way you can it design locally computer pc"
).split(" "));

export function isParisDogClipBrief(text: string): boolean {
  if (text.length > 2000) return false;
  const words = text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/['’]/gu, "").replace(/[^a-z0-9]+/gu, " ").trim();
  if (/\b(?:not|no|dont|never|avoid|without|instead|except)\b/u.test(words)) return false;
  // A user may also quote the brief between a design request and local render instructions.
  const example = /\b(?:if|ff) i say (i want .+?) i want my (?:computer|pc) to (?:make|render) it\b/u.exec(words);
  let brief = words;
  if (example && /\b(?:gpt|codex) to design it\b/u.test(words)) {
    const surrounding = words.replace(example[1], " ");
    if (surrounding.split(/\s+/u).some(word => !briefWords.has(word) && !workflowWords.has(word))) return false;
    brief = example[1];
  }
  if (!brief || /\b(?:do i|do you|would i|should|or)\b/u.test(brief)) return false;
  const withoutDog = brief.replace(dog, " ");
  const withoutDance = withoutDog.replace(dance, " ");
  const remainder = withoutDance.replace(paris, " ");
  if (withoutDog === brief || withoutDance === withoutDog || remainder === withoutDance) return false;
  return remainder.trim().split(/\s+/u).every(word => word === "" || briefWords.has(word));
}
