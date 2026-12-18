const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {tmpdir} = require('node:os');
const {activate,entries,verify} = require('./Setup.cjs');
const {allowed}=require('./Local.cjs');
const makeRoot=()=>fs.mkdtempSync(path.join(tmpdir(),'vivienne-update-test-'));
function candidate(root,version) {
  const target=fs.mkdtempSync(path.join(root,'candidate-'));
  for(const file of entries){
    const name=path.join(target,file);
    if (['node_modules','.next','build','public'].includes(file)) {
      fs.mkdirSync(name);fs.writeFileSync(path.join(name,"version"),version);
    } else fs.writeFileSync(name,version);
  }
  return target;
}
function setup(){
  const root=makeRoot();
  activate(root,candidate(root,'v1'));
  const data=path.join(root,'app','.codexforge');
  fs.mkdirSync(data);
  const record=path.join(data,"test.txt");
  fs.writeFileSync(record,"local-only");
  return {root,record,program:path.join(root,'app','Local.cjs')};
}
test("update preserves local records and the previous program",()=>{
  const {root,record,program}=setup();
  const previous=activate(root,candidate(root,"v2"));
  assert.equal(fs.readFileSync(program,"utf8"),"v2");
  assert.equal(fs.readFileSync(path.join(previous,"Local.cjs"),"utf8"),"v1");
  assert.equal(fs.readFileSync(record,"utf8"),"local-only");
  assert.equal(fs.existsSync(path.join(previous,".codexforge")),false);
});
test("a failed rename at every step restores v1 without moving user data",()=>{
  for(let n=0;n<2*entries.length;n++){
    const {root,record,program}=setup();
    let i=0;
    assert.throws(()=>activate(root,candidate(root,"v2"),(a,b)=>{
      if(i++===n) throw Error("simulated lock");
      fs.renameSync(a,b);
    }),/simulated lock/);
    assert.equal(fs.readFileSync(program,"utf8"),"v1");
    assert.equal(fs.readFileSync(record,"utf8"),"local-only");
    for(const p of entries) assert.ok(fs.existsSync(path.join(root,"app",p)));
  }
});
test("rejects changed downloads and unknown installations",()=>{
  const root=makeRoot(),next=candidate(root,"v2");
  fs.mkdirSync(path.join(root,"app"));
  assert.throws(()=>activate(root,next));
  assert.throws(()=>verify(path.join(next,"Local.cjs"),"not a digest"),/verification/);
});
test("browser has to use the local origin",()=>{
  const label="vivienne-"+"a".repeat(32)+".localhost";
  const headers={host:label+":3198"}, r={method:"GET",url:"/",headers};
  assert.equal(allowed(r,3198,label),true);
  assert.equal(allowed(r,3178,label),false);
  assert.equal(allowed({...r,headers:{host:"127.0.0.1:3198"}},3198,label),false);
  assert.equal(allowed({...r,method:"POST"},3198,label),false);
  assert.equal(allowed({...r,headers:{...headers,origin:"https://example.invalid"}},3198,label),false);
  assert.equal(allowed({...r,url:"/_next/image"},3198,label),false);
});
test("external requests fail before DNS or provider access", async t=>{
  const socket = require("node:net").Socket.prototype;
  const connect = socket.connect;
  const send = t.mock.method(globalThis,"fetch",async()=>{throw Error("Unexpected transport call");});
  t.after(()=>{socket.connect=connect;});
  require("./Local.cjs").restrictConnections();
  await assert.rejects(fetch("https://example.invalid/"),/Online services/);
  await assert.rejects(fetch("http://127.0.0.1:11434/api/chat",{method:"POST",body:JSON.stringify({model:"example:cloud"})}),/offline model/);
  assert.equal(send.mock.callCount(),0);
});
