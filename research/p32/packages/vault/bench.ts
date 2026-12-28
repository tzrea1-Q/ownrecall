// No platform data or network. All sizes are file lengths or byte counts, never estimates.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { origin, type Plan, type Item } from "@ownrecall/contract";
import { Vault, type Profile } from "./src/index.ts";

const quick = process.argv.includes("--quick");
const plan: Plan = {
  binding: { vault: "bench", provider: "synthetic", account: "test", device: "lab",
    profile: "default", channel: "export" },
  scan: "test", policyEpoch: 1,
  manifest: { protocol: "ownrecall.input/1", connector: "test", version: "1",
    format: "export", cursorUnit: "rows", fidelity: "projection", network: "none",
    unsupported: [], deletion: "unknown" },
};
type Upsert = Extract<Item, { op: "upsert" }>;
const workloads = ["short", "mixed", "logs", "binary"] as const;
function fixture(name: typeof workloads[number]) {
  const items: Upsert[] = [];
  const originals = new Map<string, Buffer>();
  const count = quick ? 32 : name === "binary" ? 256 : 1000;
  for (let i = 0; i < count; i++) {
    const locator = "row/" + i;
    const blocks: Upsert["blocks"] = [
      { type: "text", text: "记录 " + i + " 仅批准 width_px = " + (640 + i % 11) + "，未发布。" },
    ];
    if (name === "mixed") {
      blocks.push({ type: "code", text: "const width_px = " + (640 + i % 11) + ";\n" });
      blocks.push({ type: "tool", text: "job " + i + "\n" +
        Array.from({ length: 24 }, (_, j) => "checking resource " + j + " status=ready, checksum verified.\n").join("") });
      if (i % 2 === 0) blocks.push({ type: "tool", text: "No changes pending.\n".repeat(120) });
    }
    if (name === "logs") {
      blocks.push({ type: "tool", text: "worker " + (i % 10) + "\n" +
        "cache hit, no pending changes.\n".repeat(128) });
    }
    if (name === "binary") originals.set(locator, Buffer.concat(Array.from({ length: 64 },
      (_, n) => createHash("sha512").update(i + "/" + n).digest())));
    items.push({ stream: "topic-" + Math.floor(i / 20), nativeId: "m-" + i, revision: "1", locator,
      timeMs: 1700000000000 + i, op: "upsert", kind: "message",
      parentId: i % 20 ? "m-" + (i - 1) : null, role: i % 2 ? "assistant" : "user", blocks });
  }
  return { items, originals };
}

function run(profile: Profile, data: ReturnType<typeof fixture>) {
  const dir = mkdtempSync(join(tmpdir(), "ownrecall-bench-"));
  const { items, originals } = data;
  const { binding, scan, policyEpoch } = plan;
  const db = Vault.create(join(dir, "db"), binding.vault, profile);
  try {
    db.register(binding);
    const start = performance.now();
    for (let from = 0; from < items.length; from += 200) {
      const part = items.slice(from, from + 200);
      const next = from + part.length;
      const batch = { protocol: plan.manifest.protocol, binding, scan, policyEpoch, from, next,
        state: next === items.length ? "complete" : "more", seen: part.length, items: part, losses: [] };
      const attached = new Map(part.filter(x => originals.has(x.locator))
        .map(x => [x.locator, originals.get(x.locator)!]));
      db.commit(plan, batch, { generation: 1, originals: attached });
    }
    const writeMs = Math.round(performance.now() - start);
    const before = db.stats();
    db.compact();
    const stats = db.stats();
    const file = join(dir, "snapshot");
    const secret = Vault.newBackupKey();
    const stamp = db.backup(file, secret);
    assert.equal(stamp, db.stamp());
    function check(vault: Vault) {
      assert.equal(vault.verify(), items.length);
      const reader = vault.reader(binding, { originals: true });
      for (const item of items) {
        const key = origin(binding, item);
        assert.deepEqual(reader.read(key)?.item, item);
        assert.deepEqual(reader.original({ key, revision: item.revision }), originals.get(item.locator));
      }
      const times: number[] = [];
      const results = [];
      for (let i = 0; i < 20; i++) {
        const k = i * 23 % items.length;
        const t = performance.now();
        const hits = reader.search("记录 " + k + " 仅批准");
        times.push(performance.now() - t);
        assert.deepEqual(hits, [{ key: origin(binding, items[k]!), revision: "1" }]);
        results.push(hits);
      }
      assert.deepEqual(reader.search("未批准"), []);
      times.sort((a, b) => a - b);
      return { results, p95: times[18]!.toFixed(2) };
    }
    const { results, p95 } = check(db);
    const copy = Vault.restore(join(dir, "copy"), binding.vault, file, secret, stamp);
    try {
      assert.throws(() => copy.reader(binding));
      copy.setAccess(binding, true);
      assert.deepEqual(check(copy).results, results);
    } finally { copy.close(); }
    return [profile, items.length, stats.logicalBytes, stats.uniqueBytes, stats.storedBytes,
      stats.originalBytes, stats.chunks, stats.indexBytes, before.databaseBytes, before.walBytes,
      stats.databaseBytes, stats.walBytes, stats.shmBytes, statSync(file).size, writeMs, p95];
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
}
console.log(["case", "profile", "items", "logical_B", "unique_B", "stored_B", "original_B",
  "chunks", "fts_B", "pre_db_B", "pre_wal_B", "db_B", "wal_B", "shm_B", "backup_B",
  "commit_ms", "search_p95_ms"].join("\t"));
for (const name of workloads) {
  const data = fixture(name);
  for (const profile of ["plain", "dedup", "balanced", "archive"] as const) {
    console.log([name, ...run(profile, data)].join("\t"));
  }
}
