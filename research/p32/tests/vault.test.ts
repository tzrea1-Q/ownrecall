import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { origin, ReplaySession, type Batch, type Plan, type Item } from "@ownrecall/contract";
import { Vault, preview } from "@ownrecall/vault";
import { fixtures } from "../packages/replay/src/fixtures.ts";
import { read } from "../packages/replay/src/readers.ts";

const fixture = (name: string) => fixtures.find(f => f.name === name)!;
const plan = fixture("repo").plan;
const { binding } = plan;
const nextPlan = (scan: string, policyEpoch = 1): Plan => ({ ...plan, scan, policyEpoch });
const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const first = { generation: 1 };
type Upsert = Extract<Item, { op: "upsert" }>;
function message(text: string, id = "n", revision = "1", parentId: string | null = null): Upsert {
  return { op: "upsert", stream: "thread", nativeId: id, revision, locator: id + "/" + revision,
    timeMs: null, kind: "message", parentId, role: "user", blocks: [{ type: "text", text }] };
}
function batch(p: Plan, items: Item[], from = 0, state: Batch["state"] = "complete"): Batch {
  return { protocol: p.manifest.protocol, binding: p.binding, scan: p.scan, policyEpoch: p.policyEpoch,
    from, next: from + items.length, seen: items.length, items, state, losses: [] };
}
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "ownrecall-tests-"));
  const root = join(dir, "store");
  const v = Vault.create(root, binding.vault);
  const open = () => Vault.open(root, binding.vault);
  const dbPath = join(root, "vault.sqlite");
  t.after(() => { try { v.close(); } catch { /* closed by test */ } rmSync(dir, { recursive: true, force: true }); });
  return { dir, root, v, open, dbPath };
}

test("private creation, no clobber, wrong identity and incompatible schema fail closed", t => {
  const { root, dbPath, open, v } = setup(t);
  v.close();
  assert.throws(() => Vault.create(root, "another"));
  assert.throws(() => Vault.open(root, "another"), /wrong vault/);
  if (process.platform !== "win32") {
    assert.equal(statSync(root).mode & 0o077, 0);
    assert.equal(statSync(dbPath).mode & 0o077, 0);
    chmodSync(dbPath, 0o644);
    assert.throws(open, /private/);
    chmodSync(dbPath, 0o600);
  }
  const sql = new DatabaseSync(dbPath);
  sql.exec("PRAGMA user_version=999");
  sql.close();
  assert.throws(open, /unsupported/);
});

test("upgrade a populated v1 schema and reconstruct search", t => {
  const { v, dbPath, open } = setup(t);
  v.register(binding);
  v.commit(plan, batch(plan, [message("升级验证")]), first);
  v.close();
  const sql = new DatabaseSync(dbPath);
  sql.exec("DROP TABLE terms; ALTER TABLE meta DROP COLUMN dirty; PRAGMA user_version=1");
  sql.close();
  const newer = open();
  try {
    assert.equal(newer.reader(binding).search("验证").length, 1);
    assert.equal(newer.verify(), 1);
  } finally { newer.close(); }
});

test("all P0 branches, times, evidence, cursor boundaries and losses survive reopen and retry", t => {
  const { v, open } = setup(t);
  for (const f of fixtures) {
    const b = read(f.plan, f.name, f.input);
    assert.equal(v.register(f.plan.binding), 1);
    assert.deepEqual(v.commit(f.plan, b, first), new ReplaySession(f.plan).accept(b, 1));
  }
  const stamp = v.stamp();
  v.close();
  const db = open();
  try {
    for (const f of fixtures) {
      const p = f.plan;
      const b = read(p, f.name, f.input);
      const r = db.reader(p.binding);
      db.commit(p, b, first);
      for (const item of b.items) assert.deepEqual(r.read(origin(p.binding, item))?.item, item);
      assert.deepEqual(db.losses(p.binding, p.scan, 0), f.expected.losses);
      assert.equal(db.checkpoint(p.binding, p.scan)?.cursor, f.expected.next);
      assert.equal(db.checkpoint(p.binding, p.scan)?.state, b.state);
    }
    assert.equal(db.stamp(), stamp);
    assert.equal(db.verify(), 20);
  } finally { db.close(); }
});

test("preview reports loss and counts without echoing locators or message bytes", () => {
  const b = batch(plan, [message("SECRET", "HIDDEN")]);
  b.losses.push({ code: "redacted", field: "attachments", action: "omit", locator: "HIDDEN/1" });
  const summary = preview(plan, b);
  assert.equal(summary.missingTimes, 1);
  assert.equal(summary.losses[0]?.code, "redacted");
  assert.doesNotMatch(JSON.stringify(summary), /SECRET|HIDDEN|alice/);
});

test("raw bytes are scoped, exact, opaque to search and bound to replay", t => {
  const { v } = setup(t);
  const a = message("  e\u0301\r\n\0🚀Ａ  \ud800");
  a.blocks.push({ type: "tool", text: "no changes\n".repeat(2000) });
  const b = batch(plan, [a, message("  é\r\n\0🚀Ａ  \ud800", "b")]);
  const raw = Buffer.concat([Buffer.from([0, 255, 128]), Buffer.from("opaque")]);
  const options = { generation: 1, originals: new Map([[a.locator, raw]]) };
  v.register(binding);
  assert.throws(() => v.commit(plan, b, { ...first, originals: new Map([["extra", raw]]) }), /unbound/);
  v.commit(plan, b, options);
  assert.throws(() => v.commit(plan, b, first), /conflicting replay/);
  const ref = { key: origin(binding, a), revision: a.revision };
  assert.throws(() => v.reader(binding).original(ref), /denied/);
  const r = v.reader(binding, { originals: true });
  assert.deepEqual(r.original(ref), raw);
  assert.deepEqual(r.read(ref.key)?.item, a);
  assert.deepEqual(r.search("opaque"), []);
  const stats = v.stats();
  assert.equal(stats.chunks, 4);
  assert(stats.storedBytes < stats.uniqueBytes);
  assert.equal(stats.originalBytes, raw.length);
});

test("no stale head after A to B to A, old receipts or repeated revisions", t => {
  const { v } = setup(t);
  const a = message("A");
  const b = message("B", "n", "2");
  const c = message("A", "n", "3");
  const key = origin(binding, a);
  v.register(binding);
  const current = v.reader(binding);
  const privileged = v.reader(binding, { history: true });
  v.commit(plan, batch(plan, [a]), first);
  const p = nextPlan("two");
  const mixed = batch(p, [message("rollback", "other"), b]);
  const stamp = v.stamp();
  assert.throws(() => v.commit(p, mixed, { generation: 2 }), /head conflict/);
  assert.equal(v.checkpoint(binding, "two"), undefined);
  assert.equal(v.stamp(), stamp);
  assert.deepEqual(current.search("rollback"), []);
  v.commit(p, batch(p, [b]), { generation: 2, expectedHeads: new Map([[key, "1"]]) });
  assert.equal(current.read(key, "1"), undefined);
  assert.deepEqual(privileged.read(key, "1")?.item, a);
  assert.deepEqual(current.search("A"), []);
  const q = nextPlan("three");
  v.commit(q, batch(q, [c]), { generation: 3, expectedHeads: new Map([[key, "2"]]) });
  const x = nextPlan("four");
  v.commit(x, batch(x, [b]), { generation: 4 });
  v.commit(plan, batch(plan, [a]), first);
  assert.deepEqual(current.read(key)?.item, c);
  assert.deepEqual(current.search("B"), []);
  assert.equal(v.verify(), 3);
  assert.equal(v.stats().chunks, 2);
  const y = nextPlan("five");
  assert.throws(() => v.commit(y, batch(y, [message("imposter")]), { generation: 5 }), /collision/);
  assert.throws(() => v.commit(y, batch(y, [a]), { generation: 3 }), /stale/);
});

test("roll back missing or cyclic parents and enforce immutable relationships", t => {
  const { v } = setup(t);
  v.register(binding);
  const a = message("a", "a", "1", "b");
  const b = message("b", "b", "1", "a");
  assert.throws(() => v.commit(plan, batch(plan, [a]), first), /missing parent/);
  assert.throws(() => v.commit(plan, batch(plan, [a, b]), first), /cycle/);
  assert.equal(v.stats().resources, 0);
  v.commit(plan, batch(plan, [a, { ...b, parentId: null }]), first);
  const p = nextPlan("other");
  assert.throws(() => v.commit(p, batch(p, [{ ...a, revision: "2", parentId: null }]),
    { generation: 2 }), /changed parent/);
  assert.equal(v.verify(), 2);
});

test("pending uniqueness, cursor, repeat receipt and newer scans serialize competing writers", t => {
  const { v, open } = setup(t);
  v.register(binding);
  const other = open();
  try {
    const x = message("one");
    const b = batch(plan, [x], 0, "more");
    const receipt = v.commit(plan, b, first);
    assert.deepEqual(other.commit(plan, b, first), receipt);
    assert.throws(() => other.commit(plan, batch(plan, [message("different")]), first), /conflicting replay/);
    assert.throws(() => other.commit(plan, batch(plan, [message("gap", "g")], 2), first), /cursor/);
    assert.throws(() => other.commit(plan, batch(plan, [x], 1), first), /duplicate scan/);
    const p = nextPlan("replace");
    other.commit(p, batch(p, [x]), { generation: 2 });
    assert.throws(() => v.commit(plan, batch(plan, [message("late", "l")], 1), first), /cursor/);
    assert.equal(v.verify(), 1);
  } finally { other.close(); }
});

test("resume only at a verified byte prefix with a fresh generation", t => {
  const { v } = setup(t);
  const f = fixture("log");
  const p = f.plan;
  const b = read(p, f.name, f.input);
  assert(f.input.format === "jsonl");
  const digest = sha(f.input.bytes.subarray(0, b.next));
  v.register(p.binding);
  v.commit(p, b, { generation: 1, prefix: { before: sha(""), after: digest } });
  const resume = { ...p, scan: "resume" };
  const tail = batch(resume, [message("continued")], b.next);
  assert.throws(() => v.commit(resume, tail, { generation: 2 }), /unverified/);
  assert.throws(() => v.commit(resume, tail, { generation: 2, prefix: { before: sha("x"), after: sha("y") } }),
    /unverified/);
  v.commit(resume, tail, { generation: 2, prefix: { before: digest, after: sha("y") } });
  assert.equal(v.checkpoint(p.binding, "resume")?.cursor, b.next + 1);
});

for (const phase of ["before", "after"]) {
  test("child terminated " + phase + " COMMIT recovers an atomic batch and accepts retry", t => {
    const { v, root, open } = setup(t);
    v.register(binding);
    v.close();
    const b = batch(plan, [message("durable")]);
    // Intercept only in a child. No cleanup, ack or graceful SQLite shutdown.
    const proc = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import { DatabaseSync } from "node:sqlite";
      import { Vault } from "@ownrecall/vault";
      const db = Vault.open(process.env.TEST_ROOT, "test");
      const exec = DatabaseSync.prototype.exec;
      DatabaseSync.prototype.exec = function(sql) {
        if (sql === "COMMIT" && process.env.PHASE === "before") process.exit(73);
        const result = exec.call(this, sql);
        if (sql === "COMMIT") process.exit(73);
        return result;
      };
      db.commit(${JSON.stringify(plan)}, ${JSON.stringify(b)}, { generation: 1 });
    `], { env: { ...process.env, TEST_ROOT: root, PHASE: phase }, timeout: 15000 });
    assert.equal(proc.status, 73, proc.stderr.toString());
    const db = open();
    try {
      assert.equal(db.checkpoint(binding, plan.scan)?.cursor, phase === "before" ? undefined : 1);
      assert.equal(db.verify(), phase === "before" ? 0 : 1);
      db.commit(plan, b, first);
      assert.equal(db.verify(), 1);
      assert.equal(db.reader(binding).search("durable").length, 1);
    } finally { db.close(); }
  });
}

test("readers are limited to one binding, expire and cannot be revived after revocation", async t => {
  const { v, dir, open } = setup(t);
  const a = message("identical");
  const second = { ...plan, binding: { ...binding, account: "second" } };
  const key = origin(binding, a);
  assert.throws(() => v.reader(binding), /denied/);
  assert.throws(() => v.register({ ...binding, vault: "foreign" }), /invalid binding/);
  v.register(binding);
  v.register(second.binding);
  v.commit(plan, batch(plan, [a]), first);
  v.commit(second, batch(second, [a]), first);
  assert.equal(v.stats().chunks, 1);
  const r = v.reader(binding);
  const r2 = v.reader(second.binding);
  assert.equal(r2.read(key), undefined);
  assert.notEqual(r2.search("identical")[0]?.key, r.search("identical")[0]?.key);
  assert.throws(() => v.reader(binding, { ttlMs: 0 }), /lifetime/);
  const limited = v.reader(binding, { ttlMs: 1 });
  await delay(8);
  assert.throws(() => limited.read(key), /expired/);
  const owner = open();
  try {
    assert.equal(owner.setAccess(binding, false), 2);
    assert.throws(() => v.commit(plan, batch(plan, [a]), first), /denied/);
    assert.throws(() => v.register(binding), /denied/);
    assert.throws(() => v.export(binding, join(dir, "denied")), /denied/);
    assert.throws(() => r.search("identical"), /denied/);
    assert.equal(r2.search("identical").length, 1);
    assert.equal(owner.setAccess(binding, true), 3);
    assert.throws(() => r.read(key), /denied/);
    assert.throws(() => v.commit(plan, batch(plan, [a]), first), /denied/);
    assert.deepEqual(v.reader(binding).read(key)?.item, a);
  } finally { owner.close(); }
});

test("FTS, scan and rebuilt index agree for code, literal punctuation, Han and Unicode", t => {
  const { v } = setup(t);
  v.register(binding);
  const a = message("北京项目，未批准。width_px = ６４０ 🚀 v1 foo OR bar");
  a.blocks.push({ type: "code", text: "width_px = 640" });
  const b = message("经批准 v10，width_px = 6400", "b");
  v.commit(plan, batch(plan, [a, b]), first);
  const r = v.reader(binding);
  const x = origin(binding, a);
  const y = origin(binding, b);
  const cases: [string, string[]][] = [
    ["京", [x]], ["北京项目", [x]], ["批准", [y, x]], ["未批准", [x]], ["v1", [x]],
    ["V10", [y]], ["width_PX = 640", [x]], ["640", [x]], ["🚀", [x]], ["foo OR bar", [x]],
    ['" OR 1=1 --', []], ["width px", []], ["。", [x]], ["привет", []],
  ];
  for (const indexed of [true, false, true]) {
    v.reindex(indexed);
    v.compact();
    assert.equal(v.stats().profile, indexed ? "balanced" : "archive");
    for (const [q, expected] of cases) assert.deepEqual(r.search(q).map(h => h.key), expected, q);
    assert.deepEqual(r.search("批准", 1).map(h => h.key), [y]);
    assert.equal(v.verify(), 2);
  }
  assert.throws(() => r.search(" "));
  assert.throws(() => r.search("a", 101));
});

test("an empty scan retains evidence, a declared tombstone hides historical reads and export", t => {
  const { v, dir } = setup(t);
  const a = message("obsolete");
  const key = origin(binding, a);
  v.register(binding);
  v.commit(plan, batch(plan, [a]), first);
  const r = v.reader(binding, { history: true });
  const empty = nextPlan("empty");
  v.commit(empty, batch(empty, []), { generation: 2 });
  assert.deepEqual(r.read(key)?.item, a);
  const deleted: Item = { op: "delete", nativeId: a.nativeId, revision: "2", stream: a.stream,
    locator: "delete/2", timeMs: null };
  const p = nextPlan("delete");
  const opts = { generation: 3, expectedHeads: new Map([[key, "1"]]) };
  assert.throws(() => v.commit(p, batch(p, [deleted]), opts), /undeclared/);
  p.manifest = { ...p.manifest, deletion: "explicit" };
  v.commit(p, batch(p, [deleted]), opts);
  assert.equal(r.read(key, "1"), undefined);
  assert.deepEqual(r.search("obsolete"), []);
  assert.equal(v.verify(), 2);
  const out = join(dir, "out");
  v.export(binding, out);
  assert.doesNotMatch(readFileSync(out, "utf8"), /obsolete/);
});

test("forget checks scope and freshness, purges a subtree and rejects old and fresh imports", t => {
  const { v, dir } = setup(t);
  const f = fixture("chat");
  const p = f.plan;
  const b = read(p, f.name, f.input);
  v.register(p.binding);
  v.commit(p, b, first);
  const old = v.reader(p.binding);
  const scope = { binding: p.binding, key: origin(p.binding, b.items[1]!) };
  const stale = v.previewForget(scope);
  assert.equal(stale.count, 3);
  v.register(binding);
  const shared = message("Old suggestion: 800 px.");
  v.commit(plan, batch(plan, [shared]), first);
  assert.throws(() => v.forget(scope, stale), /stale/);
  const preview = v.previewForget(scope);
  assert.throws(() => v.forget(scope, { ...preview, count: 1 }), /stale/);
  const secret = Vault.newBackupKey();
  const file = join(dir, "old");
  v.backup(file, secret);
  const result = v.forget(scope, preview);
  assert.deepEqual(result, { removed: 3, epoch: 2 });
  assert.throws(() => old.search("800"), /denied/);
  assert.equal(v.reader(binding).search("800").length, 1);
  assert.deepEqual(v.reader(p.binding).search("800"), []);
  assert.equal(v.stats().chunks, 1);
  assert.throws(() => v.commit(p, b, first), /denied/);
  const q = { ...p, scan: "new", policyEpoch: 2 };
  const retry = { ...b, scan: q.scan, policyEpoch: 2 };
  assert.throws(() => v.commit(q, retry, { generation: 2 }), /forgotten/);
  assert.equal(v.losses(q.binding, p.scan, 0)?.[0]?.locator, "removed");
  assert.throws(() => Vault.restore(join(dir, "stale"), "test", file, secret, v.stamp()), /stale/);
  v.compact();
  assert.equal(v.verify(), 2);
  const fresh = join(dir, "new");
  const stamp = v.backup(fresh, secret);
  const copy = Vault.restore(join(dir, "restored"), "test", fresh, secret, stamp);
  try {
    const policyEpoch = copy.setAccess(q.binding, true);
    assert.throws(() => copy.commit({ ...q, policyEpoch }, { ...retry, policyEpoch },
      { generation: 2 }), /forgotten/);
  } finally { copy.close(); }
});

test("portable export is scoped, checksummed and originals are opt in", t => {
  const { v, dir } = setup(t);
  const a = message("original");
  const bytes = Buffer.from([1, 2, 3, 4]);
  v.register(binding);
  v.commit(plan, batch(plan, [a]), { ...first, originals: new Map([[a.locator, bytes]]) });
  const second = { ...plan, binding: { ...binding, account: "second" } };
  v.register(second.binding);
  v.commit(second, batch(second, [message("different")]), first);
  for (const originals of [false, true]) {
    const dest = join(dir, "export-" + originals);
    v.export(binding, dest, originals);
    assert.throws(() => v.export(binding, dest, originals));
    const lines = readFileSync(dest, "utf8").trimEnd().split("\n");
    assert.equal(lines.length, 3);
    const record = JSON.parse(lines[1]!);
    assert.deepEqual(record.item, a);
    assert.equal(record.original, originals ? bytes.toString("base64") : undefined);
    assert.deepEqual(JSON.parse(lines[2]!), { count: 1, sha256: sha(lines.slice(0, 2).join("\n") + "\n") });
  }
});

test("encrypted backup rejects substitution, missing freshness, tampering and overwrite", t => {
  const { v, dir, root } = setup(t);
  v.register(binding);
  const a = message("sensitive data");
  v.commit(plan, batch(plan, [a]), first);
  const key = Vault.newBackupKey();
  const file = join(dir, "snapshot");
  const stamp = v.backup(file, key);
  const bytes = readFileSync(file);
  assert(!bytes.includes("sensitive data"));
  assert.throws(() => v.backup(file, key));
  assert.throws(() => Vault.restore(root, "test", file, key, stamp), /target exists/);
  const out = join(dir, "restored");
  assert.throws(() => Vault.restore(out, "test", file, key, ""), /stale/);
  assert.throws(() => Vault.restore(out, "wrong", file, key, stamp), /wrong vault/);
  assert.throws(() => Vault.restore(out, "test", file, Vault.newBackupKey(), stamp));
  const tampered = join(dir, "bad");
  bytes[41] = bytes[41]! ^ 1;
  writeFileSync(tampered, bytes);
  assert.throws(() => Vault.restore(out, "test", tampered, key, stamp));
  writeFileSync(tampered, bytes.subarray(0, 21));
  assert.throws(() => Vault.restore(out, "test", tampered, key, stamp));
  assert(!existsSync(out));
  const copy = Vault.restore(out, "test", file, key, stamp);
  try {
    assert.throws(() => copy.reader(binding));
    copy.setAccess(binding, true);
    const r = copy.reader(binding);
    const ref = r.search("sensitive")[0]!;
    assert.deepEqual(r.read(ref.key, ref.revision)?.item, a);
    assert.equal(copy.verify(), 1);
    assert.notEqual(copy.stamp(), stamp);
  } finally { copy.close(); }
});

test("content corruption fails verification and cannot silently serve evidence", t => {
  const { v, open, dbPath } = setup(t);
  const a = message("verify exact bytes");
  v.register(binding);
  v.commit(plan, batch(plan, [a]), first);
  v.close();
  const sql = new DatabaseSync(dbPath);
  sql.exec("UPDATE chunks SET data=zeroblob(length(data))");
  sql.close();
  const db = open();
  try {
    assert.throws(() => db.verify(), /integrity/);
    assert.throws(() => db.reader(binding).read(origin(binding, a)), /integrity/);
  } finally { db.close(); }
});

test("Markdown source bytes, CSV cell and Git evidence retain independent authorities", t => {
  const { v, dir } = setup(t);
  const p: Plan = { ...plan, binding: { ...binding, provider: "synthetic-markdown" },
    manifest: { ...plan.manifest, connector: "synthetic/markdown" } };
  const text = "# Release\r\n\r\n- approved **640 px**\r\n";
  const raw = Buffer.from("\ufeff" + text);
  const md: Upsert = { ...message(text), locator: "note.md", kind: "document" };
  const key = origin(p.binding, md);
  v.register(p.binding);
  v.commit(p, batch(p, [md]), { generation: 1, originals: new Map([[md.locator, raw]]) });
  const reader = v.reader(p.binding, { originals: true });
  assert.deepEqual(reader.original({ key, revision: "1" }), raw);
  for (const name of ["test", "repo"]) {
    const f = fixture(name);
    const input = read(f.plan, name, f.input);
    v.register(f.plan.binding);
    v.commit(f.plan, input, first);
    const scoped = v.reader(f.plan.binding);
    assert.equal(scoped.read(key), undefined);
    assert.deepEqual(scoped.read(origin(f.plan.binding, input.items[0]!))?.item, input.items[0]);
  }
  const other = Vault.create(join(dir, "unrelated"), "unrelated");
  try {
    const local = { ...p.binding, vault: "unrelated" };
    other.register(local);
    assert.throws(() => other.commit(p, batch(p, [md]), first), /invalid binding/);
    assert.equal(other.reader(local).read(key), undefined);
  } finally { other.close(); }
});

test("invalid scan state is diagnosed even when the SQLite file itself is intact", t => {
  const { v, dbPath, open } = setup(t);
  v.register(binding);
  v.commit(plan, batch(plan, [message("one")]), first);
  v.close();
  const sql = new DatabaseSync(dbPath);
  sql.exec("UPDATE scans SET cursor=42");
  sql.close();
  const db = open();
  try { assert.throws(() => db.verify(), /checkpoint/); }
  finally { db.close(); }
});

test("tombstone alone cannot create a parent and refused batches leave no rows", t => {
  const { v } = setup(t);
  const p: Plan = { ...plan, manifest: { ...plan.manifest, deletion: "explicit" } };
  v.register(binding);
  const orphan = message("text", "child", "1", "parent");
  const d: Item = { op: "delete", stream: orphan.stream, nativeId: "parent", revision: "1",
    locator: "parent/1", timeMs: null };
  assert.throws(() => v.commit(p, batch(p, [orphan, d]), first), /missing parent/);
  assert.equal(v.stats().resources, 0);
});

test("revision suffix collisions never identify a version, including mixed encodings", t => {
  const { v, dbPath } = setup(t);
  v.register(binding);
  const suffix = "abcd";
  const ids = ["a".repeat(60)+suffix, "b".repeat(60)+suffix, "A".repeat(60)+suffix,
    "文档-"+suffix, "🚀"+suffix, suffix, "x", "001"];
  const items = ids.map((id, i) => message("version " + i, "same", id));
  const key = origin(binding, items[0]!);
  v.commit(plan, batch(plan, items), first);
  const r = v.reader(binding, { history: true });
  assert.deepEqual(r.revisions(key).map(x => x.item), items);
  for (const row of items) assert.deepEqual(r.read(key, row.revision)?.item, row);
  assert.equal(r.read(key, "c".repeat(60)+suffix), undefined);
  const p = nextPlan("collision");
  assert.throws(() => v.commit(p, batch(p, [message("fake", "same", ids[1])]), {generation:2}), /collision/);
  assert.equal(v.verify(), items.length);
  const sql = new DatabaseSync(dbPath);
  try {
    const query = sql.prepare(`EXPLAIN QUERY PLAN SELECT digest FROM versions
      WHERE resource=? AND substr(revision,-4)=substr(?,-4) AND revision=?`);
    assert.match(String(query.get(1, suffix, suffix)!.detail), /version_history .*resource=\? AND <expr>=\?/);
  } finally { sql.close(); }
});

test("short block reuse stays in one batch, preserves kinds and respects the plain profile", t => {
  const { dir } = setup(t);
  for (const profile of ["balanced","plain"] as const) {
    const db = Vault.create(join(dir,profile),binding.vault,profile);
    try {
      db.register(binding);
      const firstRow = message("shared","a");
      firstRow.blocks.push({type:"code",text:"shared"});
      const other = message("shared","b");
      const original = Buffer.from(JSON.stringify("shared"));
      db.commit(plan,batch(plan,[firstRow,other]), {generation:1,originals:new Map([[other.locator,original]])});
      assert.equal(db.stats().chunks,profile==="plain"?4:2);
      const reader = db.reader(binding,{originals:true});
      assert.deepEqual(reader.read(origin(binding, firstRow))?.item,firstRow);
      assert.deepEqual(reader.original({key:origin(binding,other),revision:other.revision}),original);
      for (const row of [firstRow,other]) {
        const target = {binding,key:origin(binding,row)};
        db.forget(target,db.previewForget(target));
      }
      assert.equal(db.stats().chunks,0);
      const p = nextPlan("after-forget",3);
      const fresh = message("shared","c");
      db.commit(p,batch(p,[fresh]),{generation:2});
      assert.equal(db.verify(),1);
      assert.deepEqual(db.reader(binding).read(origin(binding,fresh))?.item,fresh);
    } finally { db.close(); }
  }
});
