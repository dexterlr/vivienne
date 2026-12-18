"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {noticeHtml,restrictConnections,verifyOffline} = require("./Local.cjs");
const {spawnSync} = require("node:child_process");
const {runInNewContext} = require("node:vm");
const {Socket} = require("node:net");
const {createHash} = require("node:crypto");

test("same plain-language notice before install and first unlock, cancellation writes nothing",t=>{
  const dir = fs.mkdtempSync(path.join(__dirname,"vivienne-notice-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const text=fs.readFileSync(path.join(__dirname,"PRIVACY.txt"),"utf8");
  const hash=createHash("sha256").update(text).digest("hex");
  fs.writeFileSync(path.join(dir,"release.json"),JSON.stringify({version:"0.0.0",revision:4,privacy:hash}));
  fs.writeFileSync(path.join(dir,"PRIVACY.txt"),text);
  fs.copyFileSync(path.join(__dirname,"Setup.cjs"),path.join(dir,"Setup.cjs"));
  const run=()=>spawnSync(process.execPath,["Setup.cjs"],{cwd:dir,encoding:"utf8",
    env:{SystemRoot:process.env.SystemRoot,LOCALAPPDATA:dir},input:"\r\n",timeout:5000});
  const result=run();
  assert.equal(result.status,0);
  const log=result.stdout.replaceAll("\r","");
  assert.match(log,/Update 4\n/);
  assert.ok(log.slice(0,log.indexOf("Type INSTALL")).includes(text.trim().replaceAll("\r","")));
  assert.match(log.slice(0,log.indexOf("Type INSTALL")),/npm[\s\S]*Optional AI downloads use Ollama/);
  assert.equal(fs.existsSync(path.join(dir,"VivienneCommunity")),false);
  const markup=noticeHtml(text);
  assert.ok(markup.includes("Before you use Vivienne") && markup.includes("on your PC"));
  assert.ok(!noticeHtml(text+"\n\n<img src=x>").includes("<img"));
  fs.writeFileSync(path.join(dir,"PRIVACY.txt"),"Altered");
  const changed=run();
  assert.notEqual(changed.status,0);
  assert.ok(!changed.stdout.includes("Type INSTALL"));
  assert.throws(()=>noticeHtml(""));
});

test("offline first launch isolates the profile and gates private pages before one-time unlock",async()=>{
  // Run the checkout launcher with an in-memory server. No port, Next process or Windows profile.
  const notice=fs.readFileSync(path.join(__dirname,"PRIVACY.txt"),"utf8");
  const label="vivienne-"+"b".repeat(32)+".localhost";
  const host=label+":3198", access="fictional-once";
  const env={SystemRoot:"C:\\Windows",HOME:"FICTIONAL_HOME",SAMPLE_PROVIDER:"FICTIONAL_ENV"};
  const reports=[];
  let dispatch, visits=0, forwardedCookie;
  const modules={
    "node:http":{createServer(handler){
      dispatch=handler;
      return {on(){},listen(port,address,done){assert.equal(address,"127.0.0.1");assert.equal(port,3198);done();}};
    }},
    "node:fs":{mkdirSync(){},existsSync(){return true;},
      lstatSync(){return {isSymbolicLink:()=>false,isFile:()=>true};},
      readFileSync(file){
        if (file.endsWith("browser-host")) return label;
        assert.equal(path.basename(file),"PRIVACY.txt");
        return notice;
      }},
    "node:path":path, "node:net":{Socket:class {}}, "node:async_hooks":require("node:async_hooks"),
    "node:crypto":{randomBytes:()=>Buffer.alloc(32,1)}, "./package.json":{version:"0.0.1"},
    next:()=>({prepare:async()=>{},getRequestHandler:()=>async req=>{
      visits++;
      forwardedCookie=req.headers.cookie;
      throw new Error("FICTIONAL_PRIVATE_ERROR");
    }}),
  };
  const mod={exports:{}};
  runInNewContext(fs.readFileSync(path.join(__dirname,"Local.cjs"),"utf8"),{
    require:id=>{assert.ok(Object.hasOwn(modules,id));return modules[id];},module:mod,
    __dirname:"C:\\Fixture\\app",process:{env,chdir(){},execPath:"C:\\Fixture\\node.exe"},
    URL,URLSearchParams, console:{log:s=>reports.push(s),error:s=>reports.push(s)},
  });
  await mod.exports.start(3198,access,s=>reports.push(s));
  assert.equal(env.SAMPLE_PROVIDER,undefined);
  assert.equal(env.HOME,path.join(path.dirname("C:\\Fixture\\app"),"profile"));
  assert.equal(env.NEXT_TELEMETRY_DISABLED,"1");
  assert.equal(env.OLLAMA_NO_CLOUD,"1");
  const request=async (url,body="",cookie="")=>{
    const headers={host,cookie,origin:"http://"+host,"content-type":"application/x-www-form-urlencoded",
      "content-length":String(body.length)};
    const req={method:body?"POST":"GET",url,headers,async *[Symbol.asyncIterator](){yield body;}};
    const res={headers:{},setHeader(k,v){this.headers[k]=v;},
      writeHead(status,h){this.status=status;Object.assign(this.headers,h);return this;},end(text){this.text=text;}};
    await dispatch(req,res);
    return res;
  };
  const page=await request("/");
  assert.ok(page.text.includes("SOURCE PREVIEW</small>"));
  assert.ok(page.text.includes("<form"));
  assert.ok(page.text.slice(0,page.text.indexOf("<form")).includes(noticeHtml(notice)));
  assert.equal(page.headers["Cache-Control"],"no-store");
  assert.match(page.headers["Content-Security-Policy"],/connect-src 'self'/);
  assert.doesNotMatch(page.text,/fictional-once|<script|<img|<iframe|<link/i);
  assert.equal((await request("/api/codexforge/models")).status,403);
  assert.equal((await request("/unlock","code=wrong")).headers["Set-Cookie"],undefined);
  const first=await request("/unlock","code="+access);
  assert.equal(first.status,303);
  const cookie=first.headers["Set-Cookie"];
  assert.match(cookie,/SameSite=Strict; HttpOnly/);
  assert.equal((await request("/unlock","code="+access)).headers["Set-Cookie"],undefined);
  assert.equal(visits,0);
  const failed=await request("/brain","",cookie.split(";")[0]);
  assert.equal(visits,1);
  assert.equal(forwardedCookie,undefined);
  assert.equal(failed.status,500);
  assert.doesNotMatch([failed.text,...reports].join(" "),/FICTIONAL_PRIVATE_ERROR|FICTIONAL_ENV|vivienneLocal=/);
});

test("a graph backup carries current and legacy graph data, excluding unrelated browser storage",async()=>{
  const ts=require("typescript");
  const file=path.resolve(__dirname,"../src/lib/codexforge/brain/graph/reviewed-graph-copy.ts");
  const source=ts.transpileModule(fs.readFileSync(file,"utf8"),{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
  }).outputText;
  const slots={current:'{"label":"fictional current"}',legacy:'{"label":"fictional older"}',other:"unrelated"};
  const api={};
  runInNewContext(source,{exports:api,Blob,localStorage:{getItem:key=>slots[key]??null},
    require:id=>id==="./storage"?{STORAGE_KEY:"current",LEGACY_STORAGE_KEYS:["legacy"]}:{}});
  const doc=JSON.parse(await api.exportReviewedGraphs().text());
  assert.deepEqual(doc.graphs,[{key:"current",json:slots.current},{key:"legacy",json:slots.legacy}]);
  assert.ok(!JSON.stringify(doc).includes(slots.other));
});

test("the launcher rejects every remote flag used by the local model review",async()=>{
  const local={name:"fictional:latest",size:5,digest:"b".repeat(64)};
  const check=flags=>verifyOffline(async url=>{
    if(url==="http://127.0.0.1:11434/api/status") return Response.json({cloud:{disabled:true}});
    assert.equal(url,"http://127.0.0.1:11434/api/tags");
    return Response.json({models:[{...local,...flags}]});
  },"fictional");
  await check({});
  for(const key of ["remote_host","remote_model","remote"]){
    const marker={[key]:key==="remote"?true:"fictional"};
    await assert.rejects(check(marker),/offline model/,key+" must block local inference");
    await assert.rejects(check({details:marker}),/offline model/,"details."+key+" must block local inference");
  }
});

test("private content only reaches the verified local model",async()=>{
  let status,tags,issued;
  const real = globalThis.fetch;
  const connect=Socket.prototype.connect;
  globalThis.fetch=async(input,init)=>{
    const url=new URL(input.url||input);
    const body=input instanceof Request ? await input.text() : "";
    issued.push({path:url.pathname,body});
    assert.equal(init.redirect,"error");
    assert.equal(url.origin,"http://127.0.0.1:11434");
    if (url.pathname==="/api/status"){
      if (status instanceof Error) throw status;
      return status instanceof Response ? status : Response.json(status);
    }
    if(url.pathname==="/api/tags") return Response.json({models:tags});
    return Response.json({ok:true});
  };
  const tag={name:"local:latest",model:"local:latest",size:4321,digest:"f".repeat(64)};
  const send=(route="chat",model="local")=>fetch("http://127.0.0.1:11434/api/"+route,{method:"POST",
    body:JSON.stringify({model,prompt:"SYNTHETIC-ONLY"})});
  try {
    restrictConnections();
    issued=[];
    await assert.rejects(fetch("https://example.invalid/"),/Online services/);
    await assert.rejects(fetch("http://127.0.0.1:11434/api/pull",{method:"POST"}),/Online services/);
    assert.deepEqual(issued,[]);
    tags=[tag];
    for(status of [{cloud:{disabled:false}}, {},{cloud:{disabled:"true"}},null,new Error("Unavailable"),new Response("bad JSON"),new Response("not found",{status:404})]){
      issued=[];
      await assert.rejects(send());
      assert.deepEqual(issued,[{path:"/api/status",body:""}]);
    }
    status={cloud:{disabled:true}};
    issued=[];
    const endpoint="http://127.0.0.1:11434/api/status";
    assert.deepEqual(await (await fetch(endpoint)).json(),status);
    await assert.rejects(fetch(endpoint+"?q=untrusted"));
    await assert.rejects(fetch(endpoint,{method:"POST"}));
    assert.deepEqual(issued,[{path:"/api/status",body:""}]);
    for (const problem of [[],[tag,tag],[{...tag,remote_host:"dummy"}],[{...tag,remote_model:"alias"}],
      [{...tag,details:{remote:true}}],[{...tag,details:[{remote:true}]}],[{...tag,digest:[tag.digest]}],
      [tag,{...tag,name:"other:latest",remote:true}],[{...tag,model:""}],
      [{...tag,model:"alias"}],[{...tag,digest:""}],[{...tag,size:0}],null]){
      tags=problem;
      issued=[];
      await assert.rejects(send());
      assert.ok(issued.every(x=>!x.body));
      assert.equal(issued.length,2);
    }
    tags=[tag];
    for(const route of ["chat","generate","embed","embeddings","show"]){
      issued=[];
      assert.equal((await send(route)).status,200);
      assert.deepEqual(issued.map(x=>x.path),["/api/status","/api/tags","/api/"+route]);
      assert.ok(issued[2].body.includes("SYNTHETIC-ONLY"));
      assert.ok(issued.slice(0,2).every(x=>!x.body));
    }
    status={cloud:{disabled:false}};
    issued=[];
    await assert.rejects(send("chat"));
    assert.deepEqual(issued,[{path:"/api/status",body:""}]);
    issued=[];
    await assert.rejects(send("chat","fake:cloud"));
    await assert.rejects(send("pull"));
    assert.deepEqual(issued,[]);
  } finally {globalThis.fetch=real;Socket.prototype.connect=connect;}
});
