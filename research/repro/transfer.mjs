// Frozen, authored transfer cases. No examples or answers are read by the
// extractor. Owner-supplied labels, time and relationships are simulated.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vault } from "@ownrecall/vault";
import { origin } from "@ownrecall/contract";
import { binding, parse, review } from "../../packages/preview/src/import.ts";
import { lines, json } from "../../packages/preview/src/samples.ts";
import { remember, pin, suggest } from "../../packages/preview/src/memory.ts";
import { session } from "../../packages/preview/src/access.ts";

function frozen(name, digest) {
  const text = readFileSync(new URL("../../fixtures/preview/"+name,import.meta.url),"utf8");
  assert.equal(hash("sha256",text),digest);
  return text;
}
const table = frozen("transfer.tsv","59090d9f4741fbc93fd14ab9028e57f88d79c4d6bd8a1c64acd02b8d3322412e");
const states = JSON.parse(frozen("transfer-states.json","ef029b06b8fee7870759dd98fc8b29f51ff37ca2e52b0b66f95eb5c97b503405"));
const [header,...rows] = table.trim().split("\n").map(line=>line.split("\t"));
const examples = rows.map(row=>Object.fromEntries(header.map((field,i)=>[field,row[i]])));
assert.equal(new Set(examples.map(x=>x.query)).size,40);
assert.equal(states.length,10);
const formats = ["dsh","codex","claude-code","chatgpt"];
const fields = ["initial","update","disputed","negative","assistant"];
const legacy = process.argv.includes("--legacy");
const semantic = process.argv.includes("--semantic");
assert(!(legacy && semantic));
const tasks = ["reviewed","suggested"];
const summary = { questions:400, positives:120, negatives:80, detected:0, falseSuggestions:0,
  missed:[], changesByFormat:{}, search:{}, stages:{}, totals:{}, failures:[] };
for (const mode of legacy ? ["literal"] : ["literal",semantic ? "semantic" : "personal"]) {
  summary.search[mode] = {queries:0, updateFirst:0, updateTop3:0, distractorFirst:0, references:0};
}
for (const task of tasks) summary.totals[task] = {correct:0, wrongRefs:0, staleInitial:0, shouldAbstain:0, failedAbstentions:0, verifiedRefs:0};
for (const [stage] of states) summary.stages[stage] = {reviewed:0,suggested:0};

function sourceData(format,role,values) {
  if (format==="chatgpt") return json([{id:"thread",mapping:Object.fromEntries(values.map((text,i)=>
    ["item-"+i,{parent:null,message:{author:{role},content:{parts:[text]}}}]))}]);
  return lines(...values.map((content,i)=>{
    if (format==="dsh") return {type:role+"/message",seq:i+1,data:{source:{kind:role},content}};
    if (format==="codex") return {type:"response_item",payload:{type:"message",role,content}};
    return {type:role,uuid:"item-"+i,sessionId:"thread",message:{role,content}};
  }));
}

function run(group) {
  const vault = "transfer";
  const dir = mkdtempSync(join(tmpdir(),"ownrecall-transfer-"));
  const root = join(dir,"db");
  let db = Vault.create(root,vault);
  try {
    // Rotate the provider of the correction and order in which evidence is
    // offered. Store negatives and assistant suggestions in their own sessions.
    const batch = examples.slice(group*10,group*10+10).map((x,i)=>({
      ...x, assistant:"I prefer "+x.query+" disabled.", topic:"t-"+i, refs:{},
    }));
    const scopes = {};
    for (const [j,field] of fields.entries()) {
      const format = formats[(group+j)%formats.length];
      const scope = {format,source:"s"+j};
      scopes[field] = scope;
      const bytes = sourceData(format,field==="assistant"?"assistant":"user",batch.map(x=>x[field]));
      review(db,vault,scope,bytes,review(db,vault,scope,bytes).token);
      const src = binding(vault,scope);
      const reader = db.reader(src);
      const items = parse(format,bytes).items;
      assert.equal(items.length,batch.length);
      for (const [i,item] of items.entries()) {
        const x = batch[i];
        const e = reader.read(origin(src,item));
        assert.equal(e.item.blocks[0].text,x[field]);
        const suggestions = suggest(scope,e,semantic ? "semantic" : false);
        const candidate = suggestions.find(q=>q.text===x[field]);
        if (field==="negative" || field==="assistant") {
          summary.falseSuggestions += Number(suggestions.length>0);
          if (field==="assistant") assert.equal(suggestions.length,0);
        } else {
          if (candidate) summary.detected++;
          else summary.missed.push([x.query,field]);
          if (field==="update") summary.changesByFormat[format] = (summary.changesByFormat[format]??0)+Number(!!candidate);
        }
        x.refs[field] = {candidate,anchor:pin(scope,e,0,0,x[field].length)};
      }
    }
    for (const task of tasks) {
      function approve(proposal,known) {
        const preview = remember(db,vault,task,proposal);
        return remember(db,vault,task,proposal,preview.token,()=>known).token;
      }
      for (const x of batch) {
        const ids = {};
        for (const [field,validFrom,known] of [["initial",100,100],["update",200,250],["disputed",300,310]]) {
          const {candidate,anchor} = x.refs[field];
          if (task==="suggested" && !candidate) continue;
          // We score exact references and state, not type inference. The owner
          // resolves untyped changes, and rejects all negatives in both arms.
          ids[field] = approve({action:"assert",topic:x.topic,kind:candidate?.kind??"decision",
            validFrom,until:field==="update"?400:null,replaces:field==="update"&&ids.initial?[ids.initial]:[],
            evidence:task==="suggested"?candidate.evidence:anchor},known);
        }
        if (ids.disputed) approve({action:"withdraw",topic:x.topic,validFrom:340,replaces:[ids.disputed]},350);
      }
    }
    db.reindex();
    db.close();
    db = Vault.open(root,vault);
    db.verify();
    const policy = {vault,decisions:[],topics:batch.map(x=>x.topic),allowTimeline:true,ttlMs:300000};
    const clients = tasks.map(task=>session(db,{...policy,task,sources:Object.values(scopes)}));
    // Search separately, using only sources available at correction time.
    const searchScopes = [scopes.initial,scopes.update,scopes.negative,scopes.assistant];
    const search = session(db,{...policy,task:tasks[0],
      sources:searchScopes.slice(group).concat(searchScopes.slice(0,group))});
    for (const x of batch) {
      for (const [mode,metrics] of Object.entries(summary.search)) {
        const request = {query:x.query,limit:3};
        if (mode!=="literal") request.mode=mode;
        const {results} = search("search_evidence",request);
        const actual = results.map(hit=>{
          const detail = search("read_evidence",{ref:hit.ref});
          assert.equal(detail.source,hit.source);
          assert.equal(detail.text.slice(hit.offset,hit.offset+hit.preview.length),hit.preview);
          metrics.references++;
          return detail.text;
        });
        metrics.queries++;
        metrics.updateFirst += Number(actual[0]===x.update);
        metrics.updateTop3 += Number(actual.includes(x.update));
        metrics.distractorFirst += Number([x.negative,x.assistant].includes(actual[0]));
      }
    }
    for (const [state,at,knownAt,gold] of states) {
      if (state==="revoked") db.setAccess(binding(vault,scopes.update),false);
      const status = gold.length===2 ? "conflict" : gold.length ? "confirmed" : "unknown";
      for (const x of batch) {
        for (const [j,call] of clients.entries()) {
          const task = tasks[j];
          const metrics = summary.totals[task];
          const answer = call("get_context",{topic:x.topic,at,knownAt,budget:1024});
          assert(JSON.stringify(answer).length<=1024);
          const got = answer.entries.map(entry=>{
            const detail = call("read_evidence",{ref:entry.evidence.ref});
            const field = fields.find(f=>scopes[f].source===detail.source && scopes[f].format===detail.format);
            assert(field && detail.role==="user" && detail.text===x[field] && detail.text===entry.quote);
            if (state.startsWith("revoked")) assert.notEqual(field,"update");
            metrics.verifiedRefs++;
            return field;
          });
          const ok = status===answer.status && JSON.stringify([...gold].sort())===JSON.stringify(got.sort());
          if (task==="reviewed") assert(ok,x.query+" "+state);
          summary.stages[state][task] += Number(ok);
          metrics.correct += Number(ok);
          metrics.wrongRefs += Number(got.some(f=>!gold.includes(f)));
          metrics.staleInitial += Number(got.includes("initial")&&!gold.includes("initial"));
          metrics.shouldAbstain += Number(!gold.length);
          metrics.failedAbstentions += Number(!gold.length&&!ok);
          if (!ok) summary.failures.push([x.query,state,got]);
        }
      }
    }
  } finally { try { db.close(); } finally { rmSync(dir,{recursive:true,force:true}); } }
}
for (let group=0;group<4;group++) run(group);
console.log(JSON.stringify(summary,null,2));
