"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const net = require("node:net");
const { spawnSync } = require("node:child_process");
const { createInterface } = require("node:readline/promises");
const entries = ["Start Vivienne.exe",".next","build","public","Local.cjs","package-lock.json","package.json","node_modules","THIRD_PARTY_NOTICES.txt"];
const owns = "Vivienne local edition v1\n";
const marker = ".vivienne-install";
const fail = message => { throw new Error(message); };

function exec(file,args,options={}) {
  const result = spawnSync(file,args,{stdio:"inherit",windowsHide:true,...options});
  if (result.status !== 0) fail(path.basename(file)+" failed. No further steps were run.");
}

function regular(dir) {
  const info = fs.lstatSync(dir);
  if (info.isSymbolicLink() || !info.isDirectory()) fail("Choose an ordinary local folder.");
}
function verify(file, expected) {
  regular(path.dirname(file));
  if (!fs.lstatSync(file).isFile() || crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== expected)
    fail("Package verification failed. Get a fresh copy from the official repository.");
}
function checkPort() {
  return new Promise((resolve,reject)=>{
    const server = net.createServer();
    server.once("error",()=>reject(new Error("Save your work and close the running Vivienne before installing.")));
    server.listen(3198,"127.0.0.1",()=>server.close(resolve));
  });
}
function activate(root, stage, rename = fs.renameSync) {
  regular(root);
  regular(stage);
  const app = path.join(root,"app");
  const backup = path.join(root,"previous-"+crypto.randomUUID());
  const old = fs.existsSync(app);
  for (const name of entries) {
    const stat = fs.lstatSync(path.join(stage,name));
    if (stat.isSymbolicLink() || !(stat.isFile() || stat.isDirectory())) fail("Unexpected staged file.");
  }
  if (old) {
    regular(app);
    if (fs.readFileSync(path.join(app,marker),"utf8")!==owns) fail("Unrecognised installation. No changes made.");
    for (const item of entries) if (fs.lstatSync(path.join(app,item)).isSymbolicLink()) fail("Linked app files are unsupported.");
    fs.mkdirSync(backup);
  } else {
    fs.mkdirSync(app);
  }
  const journal = [];
  const swap = (from,to,key) => {
    const a=path.join(from,key), b=path.join(to,key);
    rename(a,b);
    journal.unshift([b,a]);
  };
  try {
    // Move only the program components. User data stays in place, including .codexforge.
    if (old) for (const item of entries) swap(app,backup,item);
    for (const item of entries) swap(stage,app,item);
    if (!old) fs.writeFileSync(path.join(app,marker),owns,{flag:"wx"});
  } catch (error) {
    for (const [a,b] of journal) fs.renameSync(a,b);
    throw error;
  }
  return old ? backup : undefined;
}
function prepare(root,source,manifest,installDeps=true) {
  regular(root);
  const system = path.join(process.env.SystemRoot,"System32");
  const payload=path.join(source,"app.tar.gz");
  verify(payload,manifest.archive);
  verify(path.join(source,"Models.ps1"),manifest.models);
  verify(path.join(source,"PRIVACY.txt"),manifest.privacy);
  const stage=fs.mkdtempSync(path.join(root,"candidate-"));
  exec(path.join(system,"tar.exe"),["-xzf",payload,"-C",stage]);
  verify(path.join(stage,"build","PRIVACY.txt"),manifest.privacy);
  personalise(stage);
  const lock=JSON.parse(fs.readFileSync(path.join(stage,"package-lock.json"),"utf8"));
  const pkg=JSON.parse(fs.readFileSync(path.join(stage,"package.json"),"utf8"));
  if (pkg.name!=="vivienne-private-desktop" || pkg.version!==manifest.version || pkg.scripts)
    fail("Unexpected application identity.");
  for (const [k,v] of Object.entries(lock.packages)) {
    if (k && (!v.resolved?.startsWith("https://registry.npmjs.org/") || !v.integrity?.startsWith("sha512-")))
      fail("Unverified dependency.");
  }
  if (installDeps) {
    const node=path.dirname(process.execPath);
    const npm=path.join(node,"node_modules","npm","bin","npm-cli.js");
    const isolated=fs.mkdtempSync(path.join(root,"npm-"));
    const cache=path.join(root,"npm-cache");
    if(!fs.existsSync(cache)) fs.mkdirSync(cache);
    regular(cache);
    const env={SystemRoot:process.env.SystemRoot, TEMP:isolated, TMP:isolated, HOME:isolated, APPDATA:isolated,
      LOCALAPPDATA:isolated, USERPROFILE:isolated, PATH:[node,system].join(";"), NODE_ENV:"production",
      npm_config_userconfig:path.join(isolated,"empty.npmrc"), npm_config_cache:cache};
    const args=[npm,"ci","--omit=dev","--no-audit","--no-fund","--ignore-scripts","--prefer-offline",
      "--maxsockets=4","--fetch-retries=2","--no-update-notifier","--registry=https://registry.npmjs.org/"];
    try { exec(process.execPath,args,{cwd:stage,env}); }
    catch {
      console.log("Retrying the dependency download once with the same registry and integrity checks.");
      const partial=path.join(stage,"node_modules");
      if(fs.existsSync(partial)) fs.renameSync(partial,path.join(isolated,"incomplete"));
      exec(process.execPath,args,{cwd:stage,env});
    }
    exec(process.execPath,["-e","require('next');require('./build/Release/codexforge_creator_filesystem.node');require('node:sqlite')"],{cwd:stage,env});
  }
  return stage;
}
function personalise(stage) {
  // Build-time signing keys never travel with a download. Generate a new set on this PC.
  const preview = {
    previewModeId:crypto.randomBytes(16).toString("hex"),
    previewModeSigningKey:crypto.randomBytes(32).toString("hex"),
    previewModeEncryptionKey:crypto.randomBytes(32).toString("hex")
  };
  for (const rel of ["server/preview-props.json","server/server-reference-manifest.json","prerender-manifest.json"]) {
    const file=path.join(stage,".next",rel);
    const object=JSON.parse(fs.readFileSync(file,"utf8"));
    if (rel==="prerender-manifest.json") object.preview=preview;
    else if (rel==="server/preview-props.json") Object.assign(object,preview);
    else object.encryptionKey=crypto.randomBytes(32).toString("base64");
    fs.writeFileSync(file, JSON.stringify(object));
  }
}
async function main() {
  const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,"release.json"),"utf8"));
  const notice=path.join(__dirname,"PRIVACY.txt");
  verify(notice,manifest.privacy);
  console.log("Vivienne local edition "+manifest.version+" for Windows x64 | Update "+manifest.revision+"\n");
  console.log(fs.readFileSync(notice,"utf8").trim()+"\n");
  if (process.platform!=="win32" || process.arch!=="x64" || +process.versions.node.split(".")[0]<24)
    fail("Use Windows x64 and Node.js 24 or later with npm.");
  const preview=manifest.channel==="unsigned-preview";
  if (preview !== (path.basename(process.env.VIVIENNE_SETUP_IMAGE || "")==="VivienneSetup-Preview.exe"))
    fail("Use the original unsigned preview installer.");
  if (manifest.channel!==undefined && !preview) fail("Unsupported release channel.");
  const root=path.join(process.env.LOCALAPPDATA,preview?"ViviennePreview":"VivienneCommunity");
  if (!/^[a-z]:\\/i.test(root)) fail("A local Windows profile is required.");
  console.log("Setup downloads dependencies from npm. Optional AI downloads use Ollama.");
  console.log("No publisher sign-in, usage tracking or support uploads. See the project privacy guide.");
  console.log("Destination",root);
  const input=createInterface({input:process.stdin,output:process.stdout});
  const answer=await input.question("Type INSTALL to install or update, or press Enter to stop. ");
  input.close();
  if (answer!=="INSTALL") return;
  await checkPort();
  if (preview && fs.existsSync(root)) {
    regular(root);
    const owner=path.join(root,".vivienne-preview");
    if (!fs.existsSync(owner) || !fs.lstatSync(owner).isFile() ||
        fs.readFileSync(owner,"utf8")!=="Vivienne unsigned preview v1\n")
      fail("Unrecognised preview folder. No changes made.");
  } else if (preview) {
    fs.mkdirSync(root);
    regular(root);
    fs.writeFileSync(path.join(root,".vivienne-preview"),"Vivienne unsigned preview v1\n",{flag:"wx"});
  }
  if (!fs.existsSync(root)) fs.mkdirSync(root);
  regular(root);
  const lock=path.join(root,"install.lock");
  fs.closeSync(fs.openSync(lock,"wx"));
  try {
    const stage=prepare(root,__dirname,manifest);
    await checkPort();
    fs.copyFileSync(process.env.VIVIENNE_SETUP_IMAGE, path.join(stage,"Start Vivienne.exe"), fs.constants.COPYFILE_EXCL);
    const previous=activate(root,stage);
    const launcher=path.join(root,"app","Start Vivienne.exe");
    console.log("Installed. To start Vivienne, double-click",launcher);
    if (previous) console.log("Previous program files retained in",previous);
  } finally {fs.unlinkSync(lock);}
  // Preview users arrange optional models separately. Never inspect their existing model store at install.
  if (preview) return;
  const shell=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
  const result=spawnSync(shell,["-NoProfile","-File",path.join(__dirname,"Models.ps1"),"-Mode","Choose"],{stdio:"inherit"});
  if (result.status!==0) console.log("App installed. Model setup was skipped or did not finish. See the project privacy guide.");
}
if(require.main===module) main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={verify,activate,prepare,entries,checkPort};
