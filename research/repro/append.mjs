// Same end-to-end file experiment on the two commits. No user data.
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vault } from "@ownrecall/vault";
import { review } from "../../packages/preview/src/import.ts";
import { snapshot } from "../../packages/preview/src/records.ts";
import { lines } from "../../packages/preview/src/samples.ts";

console.log("format\trows\toperation\tinput_B\tparsed_per_pass_B\tadded\tpreview_and_apply_ms");
for (const format of ["dsh","codex"]) {
  const scope = {format,source:"synthetic"};
  function row(seq) {
    const text = "item " + seq;
    return format === "dsh" ? {type:"user/message",seq,data:{source:{kind:"user"},content:text}} :
      {type:"response_item",payload:{type:"message",role:"user",content:[{type:"input_text",text}]}};
  }
  const dir = mkdtempSync(join(tmpdir(),"ownrecall-append-"));
  const file = join(dir,"events.jsonl");
  const root = join(dir,"db");
  const n = 10000;
  const db = Vault.create(root,"demo");
  db.close();
  try {
    writeFileSync(file,lines(...Array.from({length:n},(_,i)=>row(i))));
    for (const op of ["import","repeat","append"]) {
      const delta = lines(row(n));
      if (op==="append") appendFileSync(file,delta);
      const v = Vault.open(root,"demo");
      try {
        const start = performance.now();
        const pre = review(v,"demo",scope,snapshot(file));
        const out = review(v,"demo",scope,snapshot(file),pre.token);
        const elapsed = performance.now()-start;
        assert.equal(out.added,op==="import"?n:op==="repeat"?0:1);
        assert.equal(v.verify(),op==="append"?n+1:n);
        if (out.parsedBytes!==undefined) {
          assert.equal(out.parsedBytes,op==="import"?out.inputBytes:op==="repeat"?0:delta.length);
        }
        console.log([format,n,op,out.inputBytes,out.parsedBytes??out.inputBytes,out.added,elapsed.toFixed(2)].join("\t"));
      } finally { v.close(); }
    }
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
