// One edited resource. Time only generation + commit, verify after every checkpoint.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Vault } from "@ownrecall/vault";
import { origin } from "@ownrecall/contract";

const binding = { vault:"history", provider:"synthetic", account:"owner", device:"local",
  profile:"edits", channel:"offline" };
const manifest = { protocol:"ownrecall.input/1", connector:"edits", version:"1", format:"export",
  cursorUnit:"rows", fidelity:"projection", network:"none", deletion:"unknown", unsupported:[] };
function row(n) {
  return { op:"upsert", stream:"notes", nativeId:"same", kind:"message", role:"user", parentId:null,
    revision:createHash("sha256").update(String(n)).digest("hex"), locator:"line:"+n,
    timeMs:n, blocks:[{type:"text", text:"revision "+n}] };
}
const key = origin(binding,row(1));
const dir = mkdtempSync(join(tmpdir(),"ownrecall-history-"));
const root = join(dir,"vault");
let db = Vault.create(root,binding.vault);
try {
  db.register(binding);
  const sql = new DatabaseSync(join(root,"vault.sqlite"),{readOnly:true});
  const schema = sql.prepare("PRAGMA user_version").get().user_version;
  sql.close();
  console.log("schema\trevisions\tingest_ms\tlast_batch_ms\tread_100_ms\tdb_B");
  const quick = process.argv.includes("--quick");
  const step = 100;
  let total = 0;
  for (let n = step; n <= (quick ? 300 : 5000); n += step) {
    const start = performance.now();
    const plan = {binding,manifest,scan:"write-"+n,policyEpoch:1};
    const batch = {protocol:manifest.protocol,binding,scan:plan.scan,policyEpoch:1,
      from:0,next:step,state:"complete",seen:step,losses:[],
      items:Array.from({length:step},(_,j)=>row(n-step+j+1))};
    const options = {generation:n/step,expectedHeads:new Map([[key,row(n-step).revision]])};
    const receipt = db.commit(plan,batch,options);
    const elapsed = performance.now()-start;
    total += elapsed;
    if (!(quick ? [100,300] : [1000,2500,5000]).includes(n)) continue;
    const token = db.stamp();
    assert.deepEqual(db.commit(plan,batch,options),receipt);
    assert.equal(db.stamp(),token);
    db.compact();
    db.close();
    db = Vault.open(root,binding.vault);
    assert.equal(db.verify(),n);
    const r = db.reader(binding,{history:true});
    assert.deepEqual(r.read(key).item,row(n));
    assert.equal(db.reader(binding).read(key,row(1).revision),undefined);
    const clock = performance.now();
    for (let j=0;j<100;j++) {
      const target = row(1 + (j*7919 % n));
      assert.deepEqual(r.read(key,target.revision).item,target);
    }
    console.log([schema,n,total.toFixed(2),elapsed.toFixed(2),(performance.now()-clock).toFixed(2),
      db.stats().databaseBytes].join("\t"));
  }
} finally { try { db.close(); } finally { rmSync(dir,{recursive:true,force:true}); } }
