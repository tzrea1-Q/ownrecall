// Run the same harness on P2 and the candidate. Counts are vault rows, not file limits.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Vault } from "@ownrecall/vault";
import { origin } from "@ownrecall/contract";

const sizes = process.argv.includes("--quick") ? [1000] : process.argv.includes("--medium") ? [100000] : [100000, 1000000];
const binding = { vault: "scale", provider: "synthetic", account: "owner", device: "local",
  profile: "short", channel: "offline" };
const manifest = { protocol: "ownrecall.input/1", connector: "scale", version: "1",
  format: "export", cursorUnit: "rows", fidelity: "projection", network: "none",
  deletion: "unknown", unsupported: [] };
function item(i) {
  const nativeId = "m-" + i;
  return { op: "upsert", stream: "s-" + Math.floor(i / 200), nativeId,
    revision: createHash("sha256").update(nativeId).digest("hex"), kind: "message", role: i % 2 ? "assistant" : "user",
    locator: "byte:" + i * 128, timeMs: 1700000000000 + i, parentId: null,
    blocks: [{ type: "text", text: i % 4 === 0 ? "共享状态 ready" : "任务记录 code" + i + " stable" }] };
}

const dir = mkdtempSync(join(tmpdir(), "ownrecall-scale-"));
const root = join(dir, "db");
let db = Vault.create(root, binding.vault);
const stamp = () => performance.now();
const ms = start => (stamp() - start).toFixed(1);
try {
  db.register(binding);
  const sql = () => new DatabaseSync(join(root, "vault.sqlite"), { readOnly: true });
  const conn = sql();
  const schema = conn.prepare("PRAGMA user_version").get().user_version;
  conn.close();
  console.log("schema\trows\tlogical_B\tstored_B\tdb_B\tindex_B\twal_B\tshm_B\tversion_pages_B\tingest_ms\tcompact_ms\tverify_ms\trare_p95_ms\tcommon_ms\tpeak_rss_KiB");
  let total = 0;
  for (let i = 0; i < sizes.at(-1); i += 1000) {
    const start = stamp();
    const plan = { binding, scan: "batch-" + i, manifest, policyEpoch: 1 };
    const batch = { protocol: manifest.protocol, binding, scan: plan.scan, policyEpoch: 1, from: 0,
      next: 1000, state: "complete", seen: 1000, losses: [], items: Array.from({ length: 1000 }, (_, j) => item(i + j)) };
    const opts = { generation: i / 1000 + 1 };
    const receipt = db.commit(plan, batch, opts);
    total += stamp() - start;
    const n = i + 1000;
    if (n % 100000 === 0) console.error("Committed", n);
    if (!sizes.includes(n)) continue;
    const token = db.stamp();
    assert.deepEqual(db.commit(plan, batch, opts), receipt);
    assert.equal(db.stamp(), token);
    const t = stamp();
    db.compact();
    const compact = ms(t);
    const stats = db.stats();
    db.close();
    db = Vault.open(root, binding.vault);
    const vt = stamp();
    assert.equal(db.verify(), n);
    const verify = ms(vt);
    const r = db.reader(binding);
    const times = [];
    for (let j = 0; j < 100; j++) {
      const number = (j * 7919 % (n / 4)) * 4 + 1;
      const row = item(number);
      const key = origin(binding, row);
      const s = stamp();
      const found = r.search("code" + number, 5);
      times.push(stamp() - s);
      assert.deepEqual(found, [{ key, revision: row.revision }]);
      assert.deepEqual(r.read(key, row.revision)?.item, row);
    }
    const ct = stamp();
    const common = r.search("共享状态", 5);
    const commonMs = ms(ct);
    assert.deepEqual(common.map(hit => hit.key), [1, 2, 3, 4, 5].map(k => origin(binding, item(n - k * 4))));
    const conn = sql();
    const pages = conn.prepare("SELECT sum(pgsize) AS bytes FROM dbstat WHERE name IN (SELECT name FROM sqlite_schema WHERE tbl_name='versions')").get().bytes;
    conn.close();
    console.log([schema, n, stats.logicalBytes, stats.storedBytes, stats.databaseBytes, stats.indexBytes,
      stats.walBytes, stats.shmBytes, pages, total.toFixed(1), compact, verify, times.sort((a,b)=>a-b)[94].toFixed(3),
      commonMs, process.resourceUsage().maxRSS].join("\t"));
  }
} finally { try { db.close(); } finally { rmSync(dir, { recursive: true, force: true }); } }
