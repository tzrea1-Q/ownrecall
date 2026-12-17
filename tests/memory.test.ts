import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Vault } from "@ownrecall/vault";
import { binding, review } from "../packages/preview/src/import.ts";
import { ledger, ownerRecall, pin, remember, suggest, topicKey } from "../packages/preview/src/memory.ts";
import { session } from "../packages/preview/src/access.ts";
import { reviewPage } from "../packages/preview/src/review.ts";
import { lines } from "../packages/preview/src/samples.ts";

const user = (content: string, seq = 1, kind = "user") =>
  ({ type: "user/message", seq, data: { source: { kind }, content } });
const scope = (source: string) => ({ format: "dsh", source } as const);
const topic = "theme";
const config = { vault: "test", task: "docs", decisions: [], topics: [topic],
  sources: [scope("a"), scope("b")], ttlMs: 60000 };
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "ownrecall-memory-"));
  const root = join(dir, "db");
  const v = Vault.create(root, "test");
  t.after(() => {
    try { v.close(); } catch { /* explicitly closed */ }
    rmSync(dir, { recursive: true, force: true });
  });
  const load = (source: string, text: string, ...other: unknown[]) => {
    const s = scope(source);
    const bytes = lines(user(text), ...other);
    review(v, "test", s, bytes, review(v, "test", s, bytes).token);
    const r = v.reader(binding("test", s));
    const row = r.read(r.search(text.slice(0, 5))[0]!.key)!;
    const value = { topic, kind: "preference", action: "assert", validFrom: 100, until: null,
      replaces: [], evidence: pin(s, row, 0, 0, text.length) };
    return { s, row, r, value };
  };
  const write = (value: unknown, time = 100) => {
    const token = remember(v, "test", "docs", value).token;
    return remember(v, "test", "docs", value, token, () => time).token;
  };
  const recall = (at = 500, known = 500) => ownerRecall(v, "test", "docs", topic, at, known);
  return { v, load, write, recall, dir, root };
}

test("only explicit user statements are suggested, local review is inert and private", t => {
  const { v, load, dir, recall } = setup(t);
  const text = "我偏好蓝色。</script><script>alert(1)</script>\n我决定发布。\n经验：先测试。\n我使用终端。";
  const { s, row, r } = load("a", text, user("我决定删除所有插件。", 2, "plugin"),
    { type: "assistant/message", seq: 3, data: { message: { content: "我偏好红色。" } } });
  assert.deepEqual(suggest(s, row).map(x=>x.kind), ["preference", "decision", "experience", "fact"]);
  for (const word of ["插件","红色"]) {
    assert.deepEqual(suggest(s, r.read(r.search(word)[0]!.key)!), []);
  }
  const missing = load("indirect", "以后改成浅色。");
  assert.deepEqual(suggest(missing.s, missing.row), []);
  assert.equal(suggest(missing.s, missing.row, true)[0]?.kind, undefined);
  assert.equal(reviewPage(v, "test", missing.s, "浅色", join(dir, "manual.html"), true).candidates, 1);
  const attack = load("b", "我偏好</script><script>alert(1)</script>。");
  const out = join(dir, "review.html");
  const before = v.stamp();
  assert.equal(reviewPage(v, "test", attack.s, "偏好", out).candidates, 1);
  assert.throws(() => reviewPage(v, "test", attack.s, "偏好", out), /EEXIST/);
  const html = readFileSync(out, "utf8");
  assert.doesNotMatch(html, /<script>alert|innerHTML/);
  assert.match(html, /default-src 'none'/);
  if (process.platform !== "win32") assert.equal(statSync(out).mode & 0o077, 0);
  assert.equal(v.stamp(), before);
  assert.equal(recall().status, "unknown");
});

test("owner approval covers the exact evidence, ledger and semantics", t => {
  const { v, load, write, recall } = setup(t);
  const { value } = load("a", "我喜欢深色。");
  const preview = (data: unknown) => remember(v, "test", "docs", data);
  assert.throws(() => preview({ ...value, known: 10 }));
  assert.throws(() => preview({ ...value, until: 100 }), /empty interval/);
  assert.throws(() => preview({ ...value, replaces: ["0".repeat(64)] }), /replacement/);
  assert.throws(() => preview({ ...value, evidence: { ...value.evidence, start: 1 } }), /unavailable/);
  const check = preview(value);
  assert("quote" in check && check.quote === "我喜欢深色。");
  assert.throws(() => remember(v, "test", "docs", { ...value, topic: "new" }, check.token), /stale/);
  load("b", "我喜欢紫色。");
  assert.throws(() => remember(v, "test", "docs", value, check.token), /stale/);
  const id = write(value);
  const stamp = v.stamp();
  assert(preview(value).duplicate);
  write(value);
  assert.equal(v.stamp(), stamp);
  assert.equal(recall().entries[0]?.id, id);
  const history = v.reader(ledger("test", "docs"), { history: true });
  assert.doesNotMatch(JSON.stringify(history.revisions(topicKey("test", "docs", topic))), /深色/);
  assert.equal(ownerRecall(v, "test", "other", topic).status, "unknown");
  assert.throws(() => write({ ...value, validFrom: 120 }, 99), /clock/);
});

test("late correction, expiry and withdrawal never revive superseded claims", t => {
  const { load, write, recall, v, root } = setup(t);
  const original = write(load("a", "我偏好深色。").value);
  const next = { ...load("b", "我偏好浅色。").value, validFrom: 200, replaces: [original], until: 300 };
  const id = write(next, 250);
  assert.equal(recall(99).status, "unknown");
  assert.equal(recall(199).entries[0]?.id, original);
  assert.equal(recall(200, 249).entries[0]?.id, original);
  assert.equal(recall(200, 250).entries[0]?.id, id);
  assert.equal(recall(300).status, "unknown");
  write({ action: "withdraw", topic, validFrom: 260, replaces: [id] }, 275);
  assert.equal(recall(260, 274).entries[0]?.id, id);
  assert.equal(recall(260, 275).status, "unknown");
  assert.equal(recall(259, 275).entries[0]?.id, id);
  v.close();
  const db = Vault.open(root, "test");
  try {
    assert.equal(ownerRecall(db, "test", "docs", topic, 260, 275).status, "unknown");
    assert.equal(db.verify(), 5);
  } finally { db.close(); }
});

test("MCP rechecks conflicts, current source access, budgets and opt-in timeline", t => {
  const { v, load, write, recall } = setup(t);
  write(load("a", "我偏好白色。" + "甲".repeat(260)).value);
  write(load("b", "我偏好黑色。" + "乙".repeat(260)).value);
  const call = session(v, config);
  assert.throws(() => call("get_context", { topic: "unlisted" }), /denied/);
  assert.throws(() => call("get_context", { topic, knownAt: 500 }), /denied/);
  assert.throws(() => session(v, { ...config, topics: [] })("get_context", { topic }), /denied/);
  const state = call("get_context", { topic });
  assert("status" in state && state.status === "conflict" && "entries" in state && state.entries?.length === 2);
  const entry = state.entries[0];
  assert(entry && typeof entry === "object" && "evidence" in entry);
  assert(entry.evidence && typeof entry.evidence === "object" && "ref" in entry.evidence);
  const ref = entry.evidence.ref;
  const read = call("read_evidence", { ref });
  assert("text" in read && read.text.includes("白色"));
  for (const packet of [call("get_context", { topic, budget: 512 }),
    session(v, { ...config, sources: [scope("a")] })("get_context", { topic })]) {
    assert("status" in packet && packet.status === "unknown" && "entries" in packet && packet.entries?.length === 0);
  }
  const timeline = session(v, { ...config, allowTimeline: true });
  const before = timeline("get_context", { topic, knownAt: 99 });
  assert("status" in before && before.status === "unknown");
  const src = binding("test", scope("a"));
  v.setAccess(src, false);
  assert.throws(() => call("read_evidence", { ref }), /unavailable/);
  assert.equal(recall().status, "unknown");
  v.setAccess(src, true);
  const stale = timeline("get_context", { topic, at: 110, knownAt: 110 });
  assert("status" in stale && stale.status === "unknown");
  assert.equal(recall().status, "conflict");
});

test("changing or forgetting evidence blocks both present and retrospective reads", t => {
  const { v, load, write, recall } = setup(t);
  const first = write(load("a", "我偏好深色。").value);
  const { value, row, s } = load("b", "我偏好浅色。");
  write({ ...value, replaces: [first] }, 150);
  load("b", "我偏好紫色。");
  assert.equal(recall().status, "unknown");
  assert.equal(recall(101, 150).status, "unknown");
  const target = { binding: binding("test", s), key: row.key };
  v.forget(target, v.previewForget(target));
  assert.equal(recall().status, "unknown");
  assert.equal(recall(101, 149).entries[0]?.id, first);
});
