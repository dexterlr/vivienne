import "server-only";
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import path from "node:path";
import { readPlanChatBinding } from "../chatgpt/plan-chat-policy.server";
import { reportDirectory } from "./report.server";

// Version of the fixed 10-question trial, independent of the normal 8-task check.
// A test pins it to the exact questions, context, instructions and model used by the runner.
export const sampleId = "94a9496b87bc4c333239256006b1adb07f34cf4d2416c900cc009232de34640b";
const local = "gpt-oss:120b", gpt = "gpt-6.2-sol";
type Source = "local" | "reverse" | "gpt";
type Part = "full" | "compact" | "ticket" | "started";
type Reader = (source:Source, part:Part) => Promise<unknown>;
type Account = () => Promise<{profileId:string;registrationId:string} | null>;

const read: Reader = async (source, part) => {
  const target = path.join(reportDirectory(), "tokens-"+sampleId+"-"+source+"-"+part+".json");
  const file = await open(target, "r").catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!file) return null;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 2 || info.size > 4096) throw Error("Unexpected trial record");
    const buffer = Buffer.alloc(4097);
    const {bytesRead} = await file.read(buffer);
    if (bytesRead !== info.size) throw Error("Trial record changed");
    return JSON.parse(buffer.toString("utf8",0,bytesRead));
  } finally { await file.close(); }
};
const positive = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n>0;
function result(record:unknown, model:string) {
  const r=record as Record<string,unknown> | null;
  if (!r || r.signature!==sampleId || r.confirmed!==true || r.model!==model ||
      !Array.isArray(r.checks) || r.checks.length!==10 || !r.checks.every(c=>typeof c==="boolean") ||
      !positive(r.input) || !positive(r.output) || !Number.isSafeInteger(r.input+r.output)) return null;
  return {input:r.input, output:r.output, total:r.input+r.output, correct:r.checks.filter(Boolean).length};
}

async function pair(source:Source, readPart:Reader) {
  const model=source==="gpt" ? gpt : local;
  const [a,b]=await Promise.all([readPart(source,"full"),readPart(source,"compact")]);
  const full=result(a,model), compact=result(b,model);
  if (!full || !compact) return null;
  const matched=full.correct===10 && compact.correct===10;
  return {full,compact,matched,percent:matched ? Math.round(1000*(full.total-compact.total)/full.total)/10 : null};
}

type Pair = NonNullable<Awaited<ReturnType<typeof pair>>>;
type External = {state:"waiting"|"due"|"expired";day:string} |
  {state:"missing"|"unavailable"|"incomplete"} | {state:"complete";pair:Pair};

async function external(readPart:Reader, account:Account, now:number):Promise<External> {
  const ticket=await readPart("gpt","ticket") as Record<string,unknown> | null;
  if (!ticket) return {state:"missing"};
  const day=ticket.day;
  if(ticket.signature!==sampleId || typeof day!=="string" || !/^\d{4}-\d\d-\d\d$/u.test(day) ||
    new Date(day).toISOString().slice(0,10)!==day) return {state:"unavailable"};
  const owner = async () => {
    const binding=await account();
    return binding && createHash("sha256").update(JSON.stringify([sampleId,binding.profileId,binding.registrationId])).digest("hex");
  };
  if (!ticket.owner || ticket.owner!==await owner()) return {state:"unavailable"};
  const started=await readPart("gpt","started") as Record<string,unknown> | null;
  const today=new Date(now).toISOString().slice(0,10);
  if (!started) return {state:today<day?"waiting":today===day?"due":"expired",day};
  if (started.signature!==sampleId || started.day!==day || today<day) return {state:"unavailable"};
  const data=await pair("gpt",readPart);
  if (ticket.owner!==await owner()) return {state:"unavailable"};
  return data ? {state:"complete",pair:data} : {state:"incomplete"};
}

// Strict projection. Never return account keys, answers, paths, or arbitrary text from disk.
export async function tokenResults(readPart:Reader=read, account:Account=readPlanChatBinding, now=Date.now()) {
  const [first,repeat,cloud]=await Promise.all([
    pair("local",readPart).catch(()=>null),
    pair("reverse",readPart).catch(()=>null),
    external(readPart,account,now).catch(():External=>({state:"unavailable"})),
  ]);
  return {first,repeat,cloud};
}
export type TrialResults = Awaited<ReturnType<typeof tokenResults>>;
