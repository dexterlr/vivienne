"use strict";
// Start the Windows local edition under its own profile. No external analytics or update check.
const http = require("node:http");
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");

function noticeHtml(text) {
  const [title,...paragraphs] = text.trim().split(/\r?\n\r?\n/).map(p =>
    p.replace(/\r?\n/g," ").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;"));
  if (!title || paragraphs.length < 3) throw new Error("Missing privacy notice.");
  return '<section aria-labelledby="privacy"><h2 id="privacy">'+title+'</h2>'+
    paragraphs.map(p=>'<p>'+p+'</p>').join("")+'</section>';
}

function gate(access,notice) {
  let code = access;
  const cookie = "vivienneLocal=" + randomBytes(32).toString("hex");
  return async function unlock(req,res) {
    if (req.headers.cookie?.split(/;\s*/).includes(cookie)) return true;
    res.setHeader("Cache-Control","no-store");
    if (code && req.url === "/unlock" && req.method === "POST" &&
      req.headers["content-type"]?.split(";")[0] === "application/x-www-form-urlencoded" &&
      Number(req.headers["content-length"]) <= 100) {
      let body="";
      for await (const chunk of req) {
        body+=chunk;
        if (body.length>100) break;
      }
      if (code && body.length<=100 && new URLSearchParams(body).get("code")===code) {
        code = undefined;
        res.writeHead(303,{Location:"/","Set-Cookie":cookie+"; SameSite=Strict; HttpOnly; Path=/"}).end();
        return false;
      }
    }
    if (req.url!=="/" && req.url!=="/unlock") {
      res.writeHead(403).end("Unlock Vivienne in this browser first.");
      return false;
    }
    // Same-origin form posts must carry Origin. Do not send a referrer off site.
    res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Referrer-Policy":"same-origin"});
    res.end('<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unlock Vivienne</title>'+
      '<style>*{box-sizing:border-box}body{font:1rem/1.52 system-ui;background:#0c0b10;color:#fdfbff;margin:clamp(1rem,6vh,4rem) auto;width:min(91%,35rem)}span,small{color:#c6acff}small{font-weight:600}h1{font-size:clamp(1.85rem,6vw,2.55rem);letter-spacing:-.045em;margin:.2rem 0 1rem}h2{font-size:1.22rem;margin:0}section{padding:clamp(1rem,4vw,1.5rem);border:1px solid #40394a;border-radius:18px;background:#19171f}p{margin:.7rem 0 0;color:#dedbe7}form{margin-top:1.25rem}input,button{font:inherit;width:100%;padding:12px;border-radius:12px;margin:10px 0 0;border:1px solid #635c74;background:#201e27;color:white}button{background:#c4abff;color:#170e25;font-weight:bold;cursor:pointer}button:hover{background:#dccaff}:focus-visible{outline:3px solid #e8daff;outline-offset:3px}details{margin-top:1rem}summary{cursor:pointer;color:#c6acff}</style>'+
      '<main><small>WINDOWS &nbsp; / &nbsp; LOCAL EDITION &nbsp; · &nbsp; SOURCE PREVIEW</small><h1>Unlock <span>Vivienne</span></h1>'+notice+(code?
      '<form method="post" action="/unlock" autocomplete="off"><label>Enter the one-time code shown in the Vivienne window on this PC.<input type="password" name="code" required maxlength="32" autocomplete="one-time-code"></label><button>Unlock on this PC</button></form>'+
      (req.url==="/unlock"?'<p>Check the code and try again.</p>':''):
      '<p>This session is open in another browser profile. Restart Vivienne for a new code.</p>')+
      '<details><summary>How local AI works</summary><p>Vivienne checks Ollama before sending a prompt. If it cannot confirm local-only mode and a local model, AI replies stay off. To enable them, turn off Ollama cloud features and restart Ollama. See the project privacy guide for details.</p></details></main></html>');
    return false;
  };
}

function allowed(req, port, label) {
  if (!/^vivienne-[a-f0-9]{32}\.localhost$/.test(label)) return false;
  const host = label + ":" + port;
  const origin = "http://" + host;
  const h = req.headers;
  if (h.host !== host || (h.origin && h.origin !== origin) ||
      (h["sec-fetch-site"] && !["none","same-origin"].includes(h["sec-fetch-site"])) ||
      Object.keys(h).some(k => k.startsWith("x-forwarded-") || k === "forwarded")) return false;
  if (!["GET", "HEAD"].includes(req.method) && h.origin !== origin) return false;
  if (!req.url.startsWith("/") || req.url.startsWith("//") || req.url.includes("\\")) return false;
  const route = new URL(req.url, origin);
  if (route.origin !== origin || route.pathname === "/_next/image") return false;
  return true;
}

const ollama = "http://127.0.0.1:11434";
async function localMetadata(send,route) {
  const response=await send(ollama+route,{method:"GET",cache:"no-store",credentials:"omit",
    redirect:"error",signal:AbortSignal.timeout(1800)});
  if (!response.ok || response.redirected) throw new Error("Cannot verify local Ollama.");
  return response.json();
}
const chatDigests = new Map([
  ["gpt-oss:120b","714d86958b6e870a9320e78126ac1ce3477727a1cd9bf7194b8ace0d84c62fd8"],
  ["gpt-oss:20b","17052f91a42e97930aa6e28a6c6c06a983e6a58dbb00434885a0cf5313e376f7"]
]);
function remoteOrMalformed(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return true;
  return Object.hasOwn(row,"remote_host") || Object.hasOwn(row,"remote_model") ||
    (Object.hasOwn(row,"remote") && row.remote !== false);
}
function verifiedListing(catalogue,tag) {
  const expected = tag.includes(":") ? tag : tag+":latest";
  const matches = Array.isArray(catalogue?.models) && catalogue.models.filter(row=>row?.name===expected || row?.model===expected);
  const row=matches?.[0];
  if (matches?.length !== 1 || !row || row.name!==expected || (row.model!==undefined && row.model!==expected) ||
      !Number.isSafeInteger(row.size) || row.size<=0 || typeof row.digest!=="string" || !/^[0-9a-f]{64}$/i.test(row.digest) ||
      (chatDigests.has(expected) && row.digest !== chatDigests.get(expected)) ||
      remoteOrMalformed(row) || (Object.hasOwn(row,"details") && remoteOrMalformed(row.details))) {
    throw new Error("Choose an installed offline model.");
  }
}
async function verifyOffline(send,tag) {
  const status=await localMetadata(send,"/api/status");
  if (status?.cloud?.disabled !== true) throw new Error("Disable Ollama cloud features and restart Ollama to use local AI.");
  verifiedListing(await localMetadata(send,"/api/tags"),tag);
}
// The status page and the transport apply the same rules. Do not return host data or arbitrary tags.
async function checkModels(send) {
  try {
    const status=await localMetadata(send,"/api/status");
    if (status?.cloud?.disabled !== true) return { state:"cloud", models:[] };
    const catalogue=await localMetadata(send,"/api/tags");
    if (!Array.isArray(catalogue?.models)) return {state:"unavailable",models:[]};
    const models=Array.from(chatDigests.keys(),name=>{
      const listed=catalogue.models.some(row=>row?.name===name || row?.model===name);
      try { verifiedListing(catalogue,name); return { name, state:"ready" }; }
      catch { return { name, state:listed?"unverified":"missing" }; }
    });
    return {state:"local",models};
  } catch { return {state:"unavailable",models:[]}; }
}
function restrictConnections() {
  const permit = new AsyncLocalStorage();
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : net._normalizeArgs(args)[0];
    // No DNS resolution, LAN requests or external sockets from the web process.
    if (!permit.getStore() || options.host !== "127.0.0.1" || Number(options.port) !== 11434 || options.path) {
      const error = Object.assign(new Error("Only local Ollama connections are available."), {code: "EACCES"});
      process.nextTick(() => this.destroy(error));
      return this;
    }
    return connect.apply(this, args);
  };
  const original = globalThis.fetch;
  const send = (...args)=>permit.run(true,()=>original(...args));
  Object.defineProperty(globalThis,Symbol.for("vivienne.checkedModels"),{
    configurable:true, value:()=>checkModels(send)
  });
  globalThis.fetch = async function(input, init) {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const info = ["/api/tags", "/api/ps", "/api/version", "/api/status"];
    const inference = ["/api/chat","/api/generate","/api/show","/api/embed","/api/embeddings"];
    if (url.origin !== ollama || url.search ||
        !(request.method === "GET" && info.includes(url.pathname) ||
          request.method === "POST" && inference.includes(url.pathname))) {
      throw new Error("Online services are off in this edition.");
    }
    if (request.method === "POST") {
      const {model, name} = await request.clone().json();
      const tag=model ?? name;
      if (typeof tag!=="string" || (model!==undefined && name!==undefined && model!==name) ||
          !/^[a-z0-9_][a-z0-9_.-]*(?::[a-z0-9_.-]+)?$/i.test(tag) || /cloud/i.test(tag)) {
        throw new Error("Choose an offline model.");
      }
      await verifyOffline(send,tag);
    }
    return send(request, {redirect: "error"});
  };
}

function configure(folder) {
  const safe = new Set(["SYSTEMROOT","WINDIR","SYSTEMDRIVE","COMSPEC","PROCESSOR_ARCHITECTURE",
    "NUMBER_OF_PROCESSORS","PATHEXT","PROGRAMFILES","PROGRAMFILES(X86)","PROGRAMW6432"]);
  for (const key of Object.keys(process.env)) if (!safe.has(key.toUpperCase())) delete process.env[key];
  const home = path.join(folder,"profile");
  const temp = path.join(home,"temp");
  for (const name of [home,temp,path.join(home,"appdata"),path.join(home,"local")]) {
    fs.mkdirSync(name,{recursive:true});
    if (fs.lstatSync(name).isSymbolicLink()) throw new Error("Linked profile directory.");
  }
  Object.assign(process.env, {
    USERPROFILE:home, HOME:home, APPDATA:path.join(home,"appdata"), LOCALAPPDATA:path.join(home,"local"),
    TEMP:temp, TMP:temp, CODEX_HOME:path.join(home,"codex"), NODE_ENV:"production",
    PATH:[path.dirname(process.execPath),path.join(process.env.SystemRoot,"System32")].join(";"),
    NEXT_TELEMETRY_DISABLED:"1", OLLAMA_NO_CLOUD:"1", VIVIENNE_DESKTOP_VERSION:require("./package.json").version,
  });
}

async function start(port = 3198, access = randomBytes(12).toString("hex"), report = console.log) {
  process.chdir(__dirname);
  configure(path.dirname(__dirname));
  restrictConnections();
  const hostname = "127.0.0.1";
  // Cookies are scoped by host, not port. Use an unguessable, dedicated .localhost
  // origin per installation, kept across restarts for local browser storage.
  const labelFile=path.join(process.env.USERPROFILE,"browser-host");
  if (!fs.existsSync(labelFile)) fs.writeFileSync(labelFile,"vivienne-"+randomBytes(16).toString("hex")+".localhost",{flag:"wx"});
  if (!fs.lstatSync(labelFile).isFile()) throw new Error("Invalid browser host.");
  const label=fs.readFileSync(labelFile,"utf8");
  if (!/^vivienne-[a-f0-9]{32}\.localhost$/.test(label)) throw new Error("Invalid browser host.");
  const app = require("next")({dev:false,dir:__dirname,hostname,port});
  await app.prepare();
  const handler = app.getRequestHandler();
  const unlock = gate(access,noticeHtml(fs.readFileSync(path.join(__dirname,"build","PRIVACY.txt"),"utf8")));
  const server = http.createServer(async (req,res) => {
    try {
      if (!allowed(req,port,label)) {
        res.writeHead(403,{"Cache-Control":"no-store"}).end("Local requests only.");
        return;
      }
      res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'");
      res.setHeader("Referrer-Policy","no-referrer");
      res.setHeader("X-Content-Type-Options","nosniff");
      res.setHeader("X-Frame-Options","DENY");
      if (!await unlock(req,res)) return;
      delete req.headers.cookie;
      // Only after the external origin and session are checked, pass an internal
      // loopback authority to the app's own loopback-only request checks.
      req.headers.host=hostname+":"+port;
      if (req.headers.origin) req.headers.origin="http://"+req.headers.host;
      await handler(req,res);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end("Unable to open this page.");
    }
  });
  server.on("error",()=>{ console.error("Vivienne could not open its local port. Close any other copy.");process.exit(1); });
  await new Promise(resolve=>server.listen(port,hostname,resolve));
  report("Open http://"+label+":"+port+" in Edge on this PC. Press Ctrl+C to stop.\nOne-time code  "+access);
  report("Local AI requires cloud features disabled in Ollama. See the project privacy guide for setup.");
  return server;
}
if (require.main === module) start().catch(err=>{ console.error("Vivienne could not start.",err.code || err.name); process.exit(1); });
module.exports = { allowed, start, restrictConnections, verifyOffline, noticeHtml, checkModels };
