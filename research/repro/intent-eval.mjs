// Separate candidate discovery from exact intent. No gold label, topic, or
// paired question is passed to either classifier. No external text is emitted.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hash } from "node:crypto";
import assert from "node:assert/strict";
import { suggest } from "../../packages/preview/src/memory.ts";
import { parse } from "../../packages/preview/src/import.ts";
import { lines } from "../../packages/preview/src/samples.ts";

const outputs = ["none","preference","change","withdraw","other"];
const read = path => readFileSync(new URL(path,import.meta.url),"utf8");
const rows = raw => raw.trimEnd().split("\n").slice(1).map(x=>x.split("\t"));
const key = "a".repeat(64), revision = "b".repeat(64);
function classify(text,semantic) {
  assert(typeof text === "string" && text.trim());
  const bytes = lines({type:"user/message",seq:1,data:{source:{kind:"user"},content:text}});
  const item = parse("dsh",bytes).items[0];
  assert(item?.role==="user" && item.blocks.length===1 && item.blocks[0].text===text);
  const results = suggest({format:"dsh",source:"trial"},{key,revision,item:{...item,revision}},
    semantic ? "semantic" : false);
  const match = results.find(r=>r.update) ?? results[0];
  if (!match) return "none";
  return match.withdrawal ? "withdraw" : match.update ? "change" :
    match.kind==="preference" ? "preference" : "other";
}
function compare(data,external) {
  return Object.fromEntries(["rules","semantic"].map(mode=>{
    const expected = external ? ["preference","question"] : outputs.slice(0,4);
    const matrix = Object.fromEntries(expected.map(name=>[name,outputs.map(()=>0)]));
    const errors = [];
    let found=0, exact=0, controls=0;
    for (const [i,[gold,text]] of data.entries()) {
      const result = classify(text,mode==="semantic");
      matrix[gold][outputs.indexOf(result)]++;
      if (gold==="none" || gold==="question") controls+=Number(result!=="none");
      else {
        found+=Number(result!=="none");
        exact+=Number(result===gold);
      }
      if (!external && result!==gold) errors.push(i+2);
    }
    return [mode,{found,exact,controls,matrix,...(external ? {} : {errorLines:errors})}];
  }));
}
function bilingual() {
  const file = read("../../fixtures/preview/intent-eval.tsv");
  assert.equal(hash("sha256",file),"cca1f53488f35a35b58ac66c6cef6696e1d71315cdbe13fcd9821bf3ec3e5214");
  const data = rows(file);
  const canonical = text => text.normalize("NFKC").toLowerCase().replace(/[\p{P}\s]/gu,"");
  const texts = new Set(rows(read("../../fixtures/preview/intent-train.tsv")).map(([,t])=>canonical(t)));
  for (const [intent,t,extra] of data) {
    assert(outputs.slice(0,4).includes(intent) && !extra && !texts.has(canonical(t)));
    texts.add(canonical(t));
  }
  assert.equal(data.length,90);
  return {dataset:"intent-eval",outputs,...compare(data,false)};
}
function external(dir) {
  const files=read("../evidence/prefeval-files.tsv");
  assert.equal(hash("sha256",files),"40cad298e5e21e7a78e44d1e03a96534844fd17ecaaae16eea08eec1042195fa");
  const data=[];
  for (const [topic,blob,count] of rows(files)) {
    const raw = readFileSync(join(dir,topic+".json"));
    assert.equal(hash("sha1",Buffer.concat([Buffer.from("blob "+raw.length+"\0"),raw])),blob);
    const pairs = JSON.parse(raw);
    assert(Array.isArray(pairs) && pairs.length===Number(count));
    for (const {preference,question} of pairs) data.push(["preference",preference],["question",question]);
  }
  assert.equal(data.length,2000);
  return {dataset:"PrefEval explicit preference (diagnostic only)",topics:rows(files).length,
    pairs:data.length/2,outputs,...compare(data,true)};
}
const args = process.argv.slice(2);
if (!args.length) console.log(JSON.stringify(bilingual(),null,2));
else if (args.length===2 && args[0]==="--prefeval") {
  try { console.log(JSON.stringify(external(args[1]),null,2)); }
  catch { console.error("Check the pinned PrefEval files, Git blobs and row shapes."); process.exitCode=1; }
} else throw Error("expected no arguments or --prefeval DIRECTORY");
