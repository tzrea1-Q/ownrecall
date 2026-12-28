import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pilot } from "../packages/preview/src/pilot.ts";
import { lines, sample } from "../packages/preview/src/samples.ts";

test("training, separate evaluation and the two semantic replays are reproducible offline", () => {
  for (const [name,args,expected] of [
    ["fit-intent",[],"packages/preview/src/intent-weights.ts"],
    ["intent-eval",[],"research/evidence/intent-eval.json"],
    ["phrasing",["--semantic"],"research/evidence/intent-dev.json"],
    ["transfer",["--semantic"],"research/evidence/intent-transfer.json"],
  ] as const) {
    const r=spawnSync(process.execPath,["research/repro/"+name+".mjs",...args],{encoding:"utf8"});
    assert.equal(r.status,0,r.stderr);
    assert.equal(r.stdout,readFileSync(expected,"utf8"));
  }
  const bad=spawnSync(process.execPath,["research/repro/intent-eval.mjs","--prefeval","private-test-path"],{encoding:"utf8"});
  assert.equal(bad.status,1);
  assert.equal(bad.stdout,"");
  assert(!bad.stderr.includes("private-test-path"));
});

test("pilot samples independently, hides predictions, escapes terminal data and exports counts only", async t => {
  const dir=mkdtempSync(join(tmpdir(),"ownrecall-test-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,"private-file");
  const user=(content:unknown,seq:number)=>({type:"user/message",seq,data:{source:{kind:"user"},content}});
  const bytes=lines(user("我更爱暖色。",1),user("private-token\x1b[31m\u202e",2),user("请看这段话。",3),
    user("x".repeat(513),4),user("~~~\n我喜欢猫。",5),user([{type:"code",text:"我喜欢猫。"}],6),
    {type:"assistant/message",seq:7,data:{content:"我喜欢猫。"}});
  writeFileSync(path,bytes);
  const prompts=["dsh","1.2.3","YES",path,"1","0","s","y","n","s","a"];
  const screen:string[]=[];
  const result=await pilot({ask:async()=>prompts.shift()!,show:x=>screen.push(x)});
  assert.deepEqual(prompts,[]);
  assert.equal(result.synthetic,false);
  assert.equal(result.grade,"C2");
  assert.equal(result.replay.verified,7);
  assert.equal(result.replay.repeatGrowthBytes,0);
  assert.deepEqual(result.fidelity,{content:"pass",time:"fail",structure:"unknown",losses:"na"});
  assert.deepEqual(result.review,{eligible:3,excluded:3,sampled:3,skipped:1,labeled:2,
    rules:{tp:0,fn:1,fp:0,tn:1},semantic:{tp:1,fn:0,fp:0,tn:1}});
  const visible=screen.join("\n");
  assert(visible.includes("private-token"));
  assert.doesNotMatch(visible,/\x1b|\u202e|semantic|rules|prediction/);
  assert.doesNotMatch(JSON.stringify(result),/private-|暖色|看这段|\b[a-f0-9]{64}\b/);
  assert.deepEqual(readFileSync(path),bytes);
  assert.deepEqual(readdirSync(dir),["private-file"]);
  for (const answers of [["dsh","1.2","NO"],["dsh","1.2","YES",path,"q"],["dsh","private-version"]]) {
    await assert.rejects(pilot({ask:async()=>answers.shift()!,show:()=>{}}));
    assert.equal(answers.length,0);
  }
});

test("empty and large review pools keep denominators and endpoints",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"ownrecall-pool-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,"input");
  for (const n of [0,1,37]) {
    const bytes=lines(...Array.from({length:Math.max(n,1)},(_,i)=>({
      type:n?"user/message":"assistant/message",seq:i+1,data:{source:{kind:"user"},content:"entry-"+(i+1)},
    })));
    writeFileSync(path,bytes);
    const labels=["dsh","unknown","YES",path];
    const seen:string[]=[];
    const r=await pilot({show:t=>{if(t.startsWith("样本")) seen.push(t);},ask:async()=>labels.shift()??"s"});
    assert.equal(r.review.sampled,Math.min(n,20));
    assert.equal(seen.length,r.review.sampled);
    assert.equal(r.review.skipped,seen.length);
    assert.equal(r.review.labeled,0);
    if(n) assert(seen[0]!.endsWith('"entry-1"') && seen.at(-1)!.endsWith('"entry-'+n+'"'));
  }
  for (const format of ["codex","claude-code","chatgpt","opencode"] as const) {
    writeFileSync(path,sample(format));
    const labels=[format,"unknown","YES",path];
    const r=await pilot({show:()=>{},ask:async()=>labels.shift()??"s"});
    assert.equal(r.replay.verified,r.replay.records);
    assert(r.review.eligible>0);
  }
});

test("offline kit runs outside the checkout, rejects real inputs via pipes and includes no snapshots",t=>{
  const dir=mkdtempSync(join(tmpdir(),"ownrecall-pack-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"trial.zip");
  const app=join(dir,"OwnRecall_P32_Pilot");
  const python=process.platform==="win32"?"python":"python3";
  for(const args of [["research/repro/pack-pilot.py",file],["-m","zipfile","-e",file,dir]]) {
    const r=spawnSync(python,args,{encoding:"utf8"});
    assert.equal(r.status,0,r.stderr);
  }
  const run=(...args:string[])=>spawnSync(process.execPath,["pilot.mjs",...args],{encoding:"utf8",cwd:app});
  const doctor=run("--doctor");
  assert.equal(doctor.status,0,doctor.stderr);
  assert.equal(JSON.parse(doctor.stdout).results.length,5);
  const demo=run("--demo");
  assert.equal(demo.status,0,demo.stderr);
  assert.equal(JSON.parse(demo.stdout).review.labeled,4);
  assert(!demo.stdout.includes("暖色"));
  const refused=run("--save");
  assert.equal(refused.status,1);
  assert.equal(refused.stdout,"");
  assert.deepEqual(readdirSync(app).sort(),["LICENSE","START_HERE.md","app","node_modules","package.json","pilot.mjs"]);
});
