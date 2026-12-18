const test=require("node:test"),assert=require("node:assert/strict");
const {checkModels,verifyOffline}=require("./Local.cjs");
const name="gpt-oss:120b", good={name,model:name,digest:"714d86958b6e870a9320e78126ac1ce3477727a1cd9bf7194b8ace0d84c62fd8",size:65369819583};
const offline={cloud:{disabled:true}};
const samples=[
 ["verified",{},true],["verified details",{details:{}},true],["local",{remote:false,details:{remote:false}},true],
 ["host",{remote_host:"test"}],["external",{remote:true}],["model",{remote_model:"sample"}],
 ["host in details",{details:{remote_host:"test"}}],["external in details",{details:{remote:true}}],["model in details",{details:{remote_model:"foo"}}],
 ["incomplete details",{details:null}],["type list",{details:[]}],["type text",{details:"0"}],["type numeric",{details:1}],["type boolean",{details:false}],
 ["nonboolean",{remote:0}],["nonboolean details",{details:{remote:""}}],["wrong digest",{digest:"a".repeat(64)}],["mixed model",{model:"other"}],
 ["no size",{size:0}],["no tag",{name:null}],["ambiguous",{},false,offline,[good]],["duplicate remote",{},false,offline,[{...good,remote:true}]],
 ["missing status",{},false,{}],["cloud",{},false,{cloud:{disabled:false}}],["invalid status",{},false,{cloud:{disabled:"true"}}]
];
for (const [label,overrides,allowed=false,status=offline,extra=[]] of samples) test("Windows model check · "+label,async()=>{
 const calls=[];
 const send=async(url,init)=>{
   assert.equal(init.method,"GET");assert.equal(init.body,undefined);assert.equal(init.redirect,"error");
   assert.equal(new URL(url).origin,"http://127.0.0.1:11434");
   calls.push(new URL(url).pathname);
   return Response.json(url.endsWith("/status")?status:{models:[{...good,...overrides},...extra,{name:"fictional-other"}]});
 };
 const result=await checkModels(send);
 assert.equal(result.models.some(m=>m.name===name&&m.state==="ready"),allowed);
 assert.ok(!JSON.stringify(result).includes("fictional-other"));
 if(allowed)await verifyOffline(send,name);else await assert.rejects(verifyOffline(send,name));
 const expected=status===offline?["/api/status","/api/tags"]:["/api/status"];
 assert.deepEqual(calls,[...expected,...expected]);
});
