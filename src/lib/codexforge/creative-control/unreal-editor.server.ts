import "server-only";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { CODEXFORGE_PROJECT_ROOT } from "../server-safe-paths";

const exec=promisify(execFile);
const helperHash="disabled-in-local-edition";
export const editorPins={
  project:"disabled-in-local-edition",
  editor:"disabled-in-local-edition",
  picture:"disabled-in-local-edition",
};
const row=z.object({project:z.literal(editorPins.project),editor:z.literal(editorPins.editor),
  state:z.enum(["Ready","Another editor is open","Workspace already exists; no reuse","Started (same process)","Previously started (not running)"]),
  image:z.string().min(1).max(150000).optional()}).strict();
async function invoke(action:"Inspect"|"Open") {
  const script=path.join(CODEXFORGE_PROJECT_ROOT,"scripts","creative-control","blank-review.ps1");
  if(process.platform!=="win32" || (await realpath(script)).toLowerCase()!==script.toLowerCase() ||
    createHash("sha256").update(await readFile(script)).digest("hex")!==helperHash)throw Error("Unverified editor control.");
  const {stdout}=await exec("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    ["-NoLogo","-NoProfile","-NonInteractive","-File",script,"-Action",action],
    {cwd:CODEXFORGE_PROJECT_ROOT,windowsHide:true,shell:false,timeout:12_000,maxBuffer:200_000,encoding:"utf8"});
  return JSON.parse(stdout);
}
export function editorAdapter(run:(action:"Inspect"|"Open")=>Promise<unknown>=invoke){
  return {
    async inspect(){
      const r=row.parse(await run("Inspect"));
      if(!r.image || createHash("sha256").update(Buffer.from(r.image,"base64")).digest("hex")!==editorPins.picture)
        throw Error("Unverified project template preview.");
      return {state:r.state,href:"data:image/png;base64,"+r.image};
    },
    async open(){const r=row.parse(await run("Open"));if(r.state!=="Started (same process)")throw Error("Launch unconfirmed.");}
  };
}
