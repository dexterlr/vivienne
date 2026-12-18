import type { ProductionView } from "@/lib/codexforge/social-studio/production-types";
import { isHandoffReady } from "@/lib/codexforge/social-studio/social-studio";
import { currentPacket, currentPreview } from "./production-steps";
import { shotGuidance } from "./workbench/realism";

const digest = /^[a-f0-9]{64}$/u;
export const models = ["wan2.2_ti2v_5B_fp16.safetensors", "umt5_xxl_fp8_e4m3fn_scaled.safetensors", "wan2.2_vae.safetensors"] as const;

function reference(p: ProductionView, stage: "character" | "scene") {
  const gate = p.design.stages[stage];
  const pic = gate.preview;
  if (!pic || !currentPreview(p,stage) || gate.decision !== "approved" || pic.kind !== "image" ||
      !digest.test(pic.id) || !digest.test(pic.sha256) || !["image/jpeg","image/png"].includes(pic.mimeType)) return null;
  return {stage, id:pic.id, sha256:pic.sha256, revision:pic.designRevision, extension:pic.mimeType==="image/png"?"png":"jpg"};
}

// An operator must request a test-shot packet after reviewing both reference images.
// This prepares an editable test only. The production handoff still requires its own review.
export function motionTest(p: ProductionView, index: number) {
  const packet = currentPacket(p,"test_shot");
  const shot = p.brief.video.shots[index];
  if (!packet || packet.purpose !== "preview_only" || p.recordedStatus !== "planned" ||
      p.nextStage !== "test_shot" || !p.openStages.includes("test_shot") || p.handoff || p.clip ||
      p.design.stages.test_shot.decision === "approved" || currentPreview(p,"test_shot") ||
      !digest.test(p.id) || !Number.isInteger(index) || !shot || !isHandoffReady(p.brief)) return null;
  const {character,scene,video}=p.brief;
  const source=packet.brief;
  if (JSON.stringify([character,scene,video]) !== JSON.stringify([source.character,source.scene,source.video])) return null;
  const actor=reference(p,"character"), place=reference(p,"scene");
  if (!actor || !place) return null;
  const seconds = Math.min(5,shot.durationSeconds);
  // Wan's temporal stride is four, plus the reference frame. Trim excess in the edit.
  const frames = 4 * Math.ceil(Math.max(0,seconds*24-1)/4) + 1;
  const stem = "vivienne-"+p.id.slice(0,10)+"-r"+p.revision+"-shot-"+(index+1);
  const prompt = [
    "Single continuous live-action shot, portrait framing. Natural skin texture, grounded contact shadows, plausible lens focus and motion blur.",
    "Subject: "+character.name+". "+character.appearance, "Wardrobe: "+character.wardrobe,
    "Performance: "+character.action, "Location: "+scene.setting+", "+scene.timeOfDay+". "+scene.description,
    "Light: "+scene.lighting, "Shot direction: "+shot.description,
    shotGuidance(character.action+" "+shot.description, [character.appearance,character.wardrobe,character.action,scene.description,shot.description].join(" ")),
    "Maintain facial proportions, wardrobe, props, eyeline and light direction throughout.",
  ].filter(Boolean).join("\n");
  return { stem, actor, place, prompt, frames, seconds, shot:index+1, revision:p.revision, production:p.id,
    designRevision:packet.designRevision, image:"character-"+actor.sha256+"."+actor.extension };
}

export type MotionTest = NonNullable<ReturnType<typeof motionTest>>;

// ComfyUI UI workflow v0.4. Only fixed local core nodes, one image and one video.
// Authors' text goes into the positive prompt only, never a node type, file path or URL.
export function localWorkflow(test: MotionTest) {
  type Input = {name:string;type:string;link:number|null};
  type Output = {name:string;type:string;links:number[];slot_index:number};
  const links: [number,number,number,number,number,string][]=[];
  function node(id:number,type:string,x:number,y:number,widgets:(string|number)[],outputs:string[],title:string) {
    return {id,type,title,pos:[x,y],size:[315,type==="LoadImage"?340:type==="KSampler"?305:210],
      flags:{},order:id-1,mode:0,inputs:[] as Input[],
      outputs:outputs.map((name,i):Output=>({name,type:name,links:[],slot_index:i})),
      properties:{"Node name for S&R":type},widgets_values:widgets};
  }
  const model=node(1,"UNETLoader",0,0,[models[0],"default"],["MODEL"],"Wan 2.2 · 5B");
  const text=node(2,"CLIPLoader",0,260,[models[1],"wan","default"],["CLIP"],"Text encoder");
  const vae=node(3,"VAELoader",0,520,[models[2]],["VAE"],"Video autoencoder");
  const frame=node(4,"LoadImage",0,780,[test.image,"image"],["IMAGE","MASK"],"Select the approved character still");
  const sampling=node(5,"ModelSamplingSD3",370,0,[8],["MODEL"],"Motion sampling");
  const positive=node(6,"CLIPTextEncode",370,260,[test.prompt],["CONDITIONING"],"Performance and lighting");
  const negative=node(7,"CLIPTextEncode",370,520,["face drift, wardrobe changes, floating props, waxy skin, distorted fingers, flicker, captions, logos, hard cuts"],["CONDITIONING"],"Continuity risks");
  const latent=node(8,"Wan22ImageToVideoLatent",370,780,[704,1280,test.frames,1],["LATENT"],"Portrait motion test");
  const sampler=node(9,"KSampler",740,260,[parseInt(test.actor.sha256.slice(0,10),16)+test.shot,"fixed",20,5,"uni_pc","simple",1],["LATENT"],"Fixed seed · shot "+test.shot);
  const decode=node(10,"VAEDecode",1110,260,[],["IMAGE"],"Decode frames");
  const video=node(11,"CreateVideo",1480,260,[24],["VIDEO"],"24 fps · silent");
  const save=node(12,"SaveVideo",1850,260,["video/"+test.stem,"auto","auto"],[],"Save local test");
  const nodes=[model,text,vae,frame,sampling,positive,negative,latent,sampler,decode,video,save];
  function connect(from:typeof model,to:typeof model,name:string){
    const out=from.outputs[0],id=links.length+1;
    links.push([id,from.id,0,to.id,to.inputs.length,out.type]);
    out.links.push(id);
    to.inputs.push({name, type:out.type,link:id});
  }
  connect(model,sampling,"model");
  connect(text,positive,"clip");connect(text,negative,"clip");
  connect(vae,latent,"vae");connect(frame,latent,"start_image");
  connect(sampling,sampler,"model");connect(positive,sampler,"positive");connect(negative,sampler,"negative");connect(latent,sampler,"latent_image");
  connect(sampler,decode,"samples");connect(vae,decode,"vae");
  connect(decode,video,"images");
  video.inputs.push({name:"audio",type:"AUDIO",link:null});
  connect(video,save,"video");
  return {version:0.4,last_node_id:nodes.length,last_link_id:links.length,nodes,links,groups:[],config:{},
    extra:{vivienne:{purpose:"preview_only",production:test.production,revision:test.revision,shot:test.shot,
      designRevision:test.designRevision,character:test.actor,scene:test.place,trimToSeconds:test.seconds}}};
}
