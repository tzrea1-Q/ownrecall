// Measure candidate extraction only, in alternating order, on the same short
// statements. Parsing, I/O, ranking, and owner decisions are outside the timer.
import { readFileSync, statSync } from "node:fs";
import { arch, platform } from "node:os";
import { suggest } from "../../packages/preview/src/memory.ts";
import { parse } from "../../packages/preview/src/import.ts";
import { lines } from "../../packages/preview/src/samples.ts";
const scope={format:"dsh",source:"trial"};
const revision="b".repeat(64);
const items=readFileSync(new URL("../../fixtures/preview/intent-eval.tsv",import.meta.url),"utf8")
  .trimEnd().split("\n").slice(1).map(line=>{
    const data={source:{kind:"user"},content:line.split("\t")[1]};
    const item=parse("dsh",lines({type:"user/message",seq:1,data})).items[0];
    return {key:"a".repeat(64),revision,item:{...item,revision}};
  });
const samples={rules:[],semantic:[]};
const repetitions=10;
let count=0;
for(let i=0;i<36;i++){
  for(const name of i%2 ? ["rules","semantic"] : ["semantic","rules"]){
    const mode=name==="semantic"?"semantic":false;
    const then=performance.now();
    for(let j=0;j<repetitions;j++) for(const e of items) count+=suggest(scope,e,mode).length;
    const elapsed=performance.now()-then;
    if(i>=6) samples[name].push(elapsed*1000/(repetitions*items.length));
  }
}
const batches=Object.fromEntries(Object.entries(samples).map(([name,values])=>{
  values.sort((a,b)=>a-b);
  return [name,values.map(x=>Number(x.toFixed(2)))];
}));
const modelBytes=statSync(new URL("../../packages/preview/src/intent-weights.ts",import.meta.url)).size;
console.log(JSON.stringify({node:process.versions.node,platform:platform(),arch:arch(),modelBytes,
  batchSize:items.length*repetitions,sortedBatchMeanUsPerMessage:batches,countIncludingWarmup:count},null,2));
