import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { zstdCompressSync } from "node:zlib";
import { Vault } from "@ownrecall/vault";
import { binding, parse, review } from "../packages/preview/src/import.ts";
import { decide } from "../packages/preview/src/handoff.ts";
import { session } from "../packages/preview/src/access.ts";
import { formats, snapshot, type Scope } from "../packages/preview/src/records.ts";
import { lines, json, sample, sqlSample } from "../packages/preview/src/samples.ts";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "ownrecall-preview-"));
  const root = join(dir, "db");
  const v = Vault.create(root, "test");
  t.after(() => {
    try { v.close(); } catch { /* already closed */ }
    rmSync(dir, { recursive: true, force: true });
  });
  return { v, root, dir };
}

const md: Scope = { format: "markdown", source: "note" };
const policy = { vault: "test", task: "work", sources: [md], decisions: ["status"], ttlMs: 60_000 };
function load(v: Vault, s: Scope, raw: Buffer) {
  const pre = review(v, "test", s, raw);
  return review(v, "test", s, raw, pre.token);
}

for (const [index, format] of formats.entries()) {
  test("offline snapshot with reopen, scoped read and replay / " + format, t => {
    const { v, root } = setup(t);
    const scope = { format, source: "sample" };
    const bytes = sample(format);
    const initial = v.stamp();
    const pre = review(v, "test", scope, bytes);
    assert.equal(v.stamp(), initial);
    assert.equal(v.stats().resources, 0);
    assert.doesNotMatch(JSON.stringify(pre), /640 px|approved|deployment unknown|example\.invalid/);
    assert.equal(pre.added, format === "chatgpt" || format === "csv" ? 4 : index < 15 ? 2 : 1);
    assert.equal(pre.updated, 0);
    const result = review(v, "test", scope, bytes, pre.token);
    const stamp = v.stamp();
    assert.equal(v.verify(), result.records);
    v.close();
    const db = Vault.open(root, "test");
    try {
      const src = binding("test", scope);
      const r = db.reader(src);
      const keys = r.search("approved 640 px");
      assert.equal(keys.length, 1);
      const e = r.read(keys[0]!.key, keys[0]!.revision)!;
      assert(e.item.op === "upsert");
      if (index < 15) {
        assert.equal(e.item.role, "user");
        assert.equal(e.item.blocks[0]!.text, "approved 640 px");
        const answer = r.read(r.search("deployment unknown")[0]!.key)!.item;
        assert(answer.op === "upsert");
        assert.equal(answer.role, "assistant");
        assert.equal(answer.blocks[0]!.text, "deployment unknown");
      }
      if (format === "chatgpt") {
        assert.equal(e.item.timeMs, 1125);
        assert.equal(e.item.parentId, "root");
        const old = r.read(r.search("800")[0]!.key)!.item;
        assert(old.op === "upsert" && old.parentId === "q");
      }
      if (format === "ics") assert.equal(e.item.timeMs, Date.UTC(2026, 0, 6, 14));
      if (format === "csv") assert.equal(e.item.locator, "R2C1");
      if (format === "git") assert.equal(e.item.nativeId, "f".repeat(40));
      if (format === "markdown") assert.equal(e.item.blocks[0]?.text, bytes.toString());
      const retry = load(db, scope, bytes);
      assert.equal(retry.duplicate, true);
      assert.equal(retry.unchanged, result.records);
      assert.equal(db.stamp(), stamp);
      assert.equal(db.verify(), result.records);
      db.reindex();
      assert.deepEqual(r.search("approved 640 px"), keys);
      db.setAccess(src, false);
      assert.throws(() => r.read(e.key), /denied/);
      assert.throws(() => review(db, "test", scope, bytes), /denied/);
    } finally { db.close(); }
  });
}

test("human messages stay distinct from plugins, injection, thoughts and tool traces", () => {
  const bytes = lines({ type: "session", id: "demo" },
    { type: "user/message", seq: 1, data: { source: { kind: "plugin" }, content: "plugin" } },
    { type: "user/message", seq: 2, data: { source: { kind: "skill-catalog" }, content: "catalog" } },
    { type: "assistant/message", seq: 3, data: { message: { content: [
      { type: "reasoning", text: "hidden" }, { type: "text", text: "visible" },
    ] } } });
  const raw = parse("dsh", bytes);
  assert.deepEqual(raw.items.map(x => x.role), ["plugin", "unknown", "assistant"]);
  assert(!JSON.stringify(raw).includes("hidden"));
  assert(raw.losses.some(l => l.field === "content"));
  assert.deepEqual(parse("dsh", zstdCompressSync(bytes)), raw);
  const kimi = parse("kimi", lines({ type: "context.append_message", origin: { kind: "injection" },
    message: { role: "user", content: "injected" } }));
  assert.equal(kimi.items[0]?.role, "unknown");
});

test("refuse ambiguous, partial, wrong-format and mixed-account snapshots before committing", t => {
  const { dir, v } = setup(t);
  const initial = v.stamp();
  assert.throws(() => parse("dsh", sample("dsh").subarray(0, -1)), /incomplete/);
  assert.throws(() => parse("dsh", lines({ type: "session", id: "1" }, { type: "session", id: "2" })), /mixed/);
  assert.throws(() => parse("codex", sample("dsh")), /no supported/);
  assert.throws(() => parse("markdown", Buffer.from([255])));
  assert.throws(() => parse("chatgpt", json([{ id: "c", mapping: {
    a: { parent: "a", message: { content: { parts: ["test"] } } },
  } }])), /cycle/);
  assert.throws(() => parse("claude-web", json(["first", "second"].map(uuid =>
    ({ uuid, account: { uuid }, chat_messages: [{ uuid, text: "x" }] })))), /mixed/);
  const bytes = sqlSample(db => {
    db.exec("CREATE TABLE chat(id,user_id,chat)");
    for (const id of ["a", "b"]) db.prepare("INSERT INTO chat VALUES(?,?,?)")
      .run(id, id, JSON.stringify({ messages: [{ content: "sensitive" }] }));
  });
  assert.throws(() => review(v, "test", { format: "openwebui", source: "s" }, bytes), /mixed/);
  const file = join(dir, "snapshot");
  writeFileSync(file, bytes);
  assert.throws(() => snapshot(file, 2), /size/);
  writeFileSync(file + "-wal", "pending");
  assert.throws(() => snapshot(file), /offline/);
  if (process.platform !== "win32") {
    symlinkSync(file, file + "-alias");
    assert.throws(() => snapshot(file + "-alias"), /regular/);
  }
  assert.equal(v.stamp(), initial);
  assert.equal(v.verify(), 0);
});

test("CSV quoting, encoded plain mail, UTC event constraints and Git framing", () => {
  assert.deepEqual(parse("csv", Buffer.from('"a,b","c""d","e\r\nf",\r\n')).items.map(i => i.blocks[0]?.text),
    ["a,b", 'c"d', "e\r\nf", ""]);
  assert.throws(() => parse("csv", Buffer.from('"partial')), /incomplete/);
  assert.throws(() => parse("eml", Buffer.from("Content-Type: multipart/mixed\n\nbody")), /plain/);
  assert.equal(parse("eml", Buffer.from("Content-Transfer-Encoding: quoted-printable\n\n=E6=94=B9=E6=9C=9F"))
    .items[0]?.blocks[0]?.text, "改期");
  assert.equal(parse("eml", Buffer.from("Content-Transfer-Encoding: base64\n\ndGVzdA==")).items[0]?.blocks[0]?.text, "test");
  const event = sample("ics").toString();
  assert.throws(() => parse("ics", Buffer.from(event.replace("20260106", "20260231"))));
  assert.throws(() => parse("ics", Buffer.from(event.replace("SUMMARY:", "RRULE:FREQ=DAILY\r\nSUMMARY:"))));
  assert.throws(() => parse("git", sample("git").subarray(0, -1)));
});

test("review binds bytes, source, latest state and revision history", t => {
  const { v } = setup(t);
  const old = sample("markdown");
  const newer = Buffer.from("new content");
  const pre = review(v, "test", md, old);
  assert.throws(() => review(v, "test", md, newer, pre.token), /stale/);
  const other = { ...md, source: "other" };
  assert.throws(() => review(v, "test", other, old, pre.token), /stale/);
  load(v, other, old);
  assert.throws(() => review(v, "test", md, old, pre.token), /stale/);
  load(v, md, old);
  const r = v.reader(binding("test", md));
  const ref = r.search("640")[0]!;
  assert.equal(load(v, md, newer).updated, 1);
  assert.equal(r.read(ref.key, ref.revision), undefined);
  assert.deepEqual(r.search("640"), []);
  assert.throws(() => review(v, "test", md, old), /superseded/);
  assert.equal(v.verify(), 3);
});

test("atomic multi-batch rollback on a late immutable parent conflict", t => {
  const { v } = setup(t);
  const scope: Scope = { format: "pi", source: "s" };
  const make = (id: string, parentId: string | null = null) => ({ id, parentId, type: "message",
    message: { role: "user", content: "node " + id } });
  load(v, scope, lines(make("original")));
  const stamp = v.stamp();
  const more = Array.from({ length: 510 }, (_, i) => make(String(i)));
  assert.throws(() => load(v, scope, lines(...more, make("original", "0"))), /changed parent/);
  assert.equal(v.stamp(), stamp);
  assert.equal(v.verify(), 1);
  assert.equal(v.stats().resources, 1);
  const retry = load(v, scope, lines(...more, make("original")));
  assert.equal(retry.added, 510);
  // Moving the original record changes its byte locator, creating one new revision.
  assert.equal(retry.updated, 1);
  assert.equal(v.stats().resources, 511);
  assert.equal(v.verify(), 512);
});

test("the read-only host enforces scopes, time limits, session-local refs and citation updates", async t => {
  const { v, root } = setup(t);
  load(v, md, sample("markdown"));
  const mail: Scope = { format: "eml", source: "approval" };
  load(v, mail, sample("eml"));
  const tag = (s: Scope) => ({ ...s, ...v.reader(binding("test", s)).search("640")[0]! });
  const d = { id: "status", status: "confirmed", summary: "approved", evidence: [tag(md), tag(mail)] };
  const pre = decide(v, "test", "work", d);
  assert.throws(() => decide(v, "test", "work", { ...d, summary: "changed" }, pre.token), /stale/);
  decide(v, "test", "work", d, pre.token);
  const db = Vault.readOnly(root, "test");
  try {
    assert.deepEqual(Object.keys(db).sort(), ["close", "reader"]);
    const limited = session(db, policy);
    assert.deepEqual(limited("get_context", {}), { task: "work", entries: [], incomplete: true });
    assert.throws(() => limited("search_evidence", { query: "640", user_id: "other" }));
    assert.throws(() => limited("export", {}));
    const full = session(db, { ...policy, sources: [md, mail] });
    const context = full("get_context", {});
    assert("entries" in context && context.entries.length === 1);
    const found = full("search_evidence", { query: "640" });
    assert("results" in found);
    const a = found.results.find(x => x.format === "markdown")!;
    const b = found.results.find(x => x.format === "eml")!;
    assert.throws(() => limited("read_evidence", { ref: a.ref }));
    const page = full("read_evidence", { ref: a.ref, length: 3 });
    assert("text" in page && page.text === "# R" && page.next === 3);
    load(v, md, Buffer.from("superseded"));
    assert.throws(() => full("read_evidence", { ref: a.ref }));
    assert.deepEqual(full("get_context", {}), { task: "work", entries: [], incomplete: true });
    v.setAccess(binding("test", mail), false);
    assert.throws(() => full("read_evidence", { ref: b.ref }));
    assert.deepEqual(full("search_evidence", { query: "640" }), { results: [] });
    assert.throws(() => decide(v, "test", "work", d));
    const expiring = session(db, { ...policy, ttlMs: 2 });
    await delay(8);
    assert.throws(() => expiring("get_context", {}), /expired/);
  } finally { db.close(); }
});

test("CLI and MCP stdio operate end to end without exposing write methods or request contents on error", t => {
  const { dir, root, v } = setup(t);
  const path = join(dir, "example.md");
  const config = join(dir, "policy.json");
  writeFileSync(path, sample("markdown"));
  writeFileSync(config, JSON.stringify(policy));
  const cli = (cmd: string, ...extra: string[]) => spawnSync(process.execPath,
    ["packages/preview/src/cli.ts", cmd, root, "test", "markdown", "note", path, ...extra], { encoding: "utf8" });
  const pre = cli("preview");
  assert.equal(pre.status, 0, pre.stderr);
  assert.equal(cli("apply", JSON.parse(pre.stdout).token).status, 0);
  const initial = v.stamp();
  const packet = (id: number | undefined, method: string, params: unknown = {}) =>
    JSON.stringify({ jsonrpc: "2.0", id, method, params });
  const input = [
    packet(1, "tools/list"),
    packet(2, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } }),
    packet(undefined, "notifications/initialized"), packet(3, "tools/list"),
    packet(4, "tools/call", { name: "search_evidence", arguments: { query: "640" } }),
    packet(5, "tools/call", { name: "forget" }),
    packet(6, "tools/call", { name: "read_evidence", arguments: { ref: "SECRET" } }),
    "bad SECRET", packet(7, "ping"), "",
  ].join("\n");
  const proc = spawnSync(process.execPath, ["packages/preview/src/stdio.ts", root, config],
    { input, encoding: "utf8", timeout: 15000 });
  assert.equal(proc.status, 0, proc.stderr);
  assert.doesNotMatch(proc.stdout + proc.stderr, /SECRET/);
  const rows = proc.stdout.trimEnd().split("\n").map(x => JSON.parse(x));
  assert.equal(rows.length, 8);
  assert.equal(rows[0].error.code, -32002);
  assert.equal(rows[1].result.protocolVersion, "2025-11-25");
  assert.deepEqual(rows[2].result.tools.map((x: { name: string }) => x.name),
    ["search_evidence", "read_evidence", "get_context"]);
  assert.equal(JSON.parse(rows[3].result.content[0].text).results.length, 1);
  assert.equal(rows[4].error.code, -32602);
  assert(rows[5].result.isError);
  assert.equal(rows[6].error.code, -32700);
  assert.deepEqual(rows[7].result, {});
  assert.equal(v.stamp(), initial);
});

test("native variants keep tool and thought omissions explicit", () => {
  const studio = parse("gemini", json({ chunkedPrompt: { chunks: [
    { role: "user", text: "ask" }, { role: "model", isThought: true, text: "hidden" },
    { role: "model", text: "answer" },
  ] } }));
  assert.deepEqual(studio.items.map(i => i.role), ["user", "assistant"]);
  assert.equal(studio.losses[0]?.action, "skip");
  assert(!JSON.stringify(studio).includes("hidden"));
  assert.equal(parse("qwen", json({ sessionId: "s", messages: [
    { id: "q", type: "qwen", content: "text", thoughts: ["hidden"] },
  ] })).items[0]?.role, "assistant");
  const compressed = Buffer.concat([zstdCompressSync(lines({ type: "session", id: "thread" })),
    zstdCompressSync(sample("dsh"))]);
  assert.equal(parse("dsh", compressed).items.length, 2);
  assert.throws(() => parse("dsh", compressed.subarray(0, -1)));
});

test("owner audit only emits aggregate counts and performs cold replay", async () => {
  const { audit } = await import("../packages/preview/src/audit.ts");
  const result = audit("chatgpt", sample("chatgpt"));
  assert.equal(result.verified, 4);
  assert.equal(result.repeatGrowthBytes, 0);
  assert.doesNotMatch(JSON.stringify(result), /approved|proposal|token|sha256|800 px/);
});

test("P2 support table covers exactly one tested channel per first-wave group plus five local formats", async () => {
  const { readFileSync } = await import("node:fs");
  const rows = (file: string) => readFileSync(file, "utf8").trimEnd().split("\n").slice(1).map(l => l.split("\t"));
  const groups = new Map(rows("fixtures/v1/channels.tsv").filter(r => r[2] === "A").map(r => [r[0], r[1]]));
  const matrix = rows("fixtures/preview/channels.tsv");
  assert.deepEqual(matrix.map(r => r[1]), formats);
  assert.deepEqual(matrix.filter(r => r[0] !== "local").map(r => r.slice(0, 2)), [...groups]);
  assert(matrix.every(r => r.length === 5 && r[2] === "C2" && r[4]));
  const sizes = rows("research/evidence/preview.tsv");
  assert.deepEqual(sizes.slice(0, 20).map(r => r[0]), formats);
  assert(sizes.every(r => r[12] === "0"));
});
