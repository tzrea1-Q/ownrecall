import { strict as assert } from "node:assert";
import { test } from "node:test";
import { zstdCompressSync } from "node:zlib";
import { ReplaySession, origin, parsePlan, validateBatch, type Batch, type Item } from "@ownrecall/contract";
import { fixtures } from "../packages/replay/src/fixtures.ts";
import { read } from "../packages/replay/src/readers.ts";
import { checkQuestions } from "../packages/replay/src/questions.ts";

function sample(name = "chat") {
  const f = fixtures.find(x => x.name === name)!;
  const plan = structuredClone(f.plan);
  return { plan, batch: read(plan, name, f.input) };
}

function expectInvalid(change: (batch: Batch) => void, error: RegExp) {
  const { plan, batch } = sample();
  const session = new ReplaySession(plan);
  const changed = structuredClone(batch);
  change(changed);
  assert.throws(() => session.accept(changed, 1), error);
  assert.equal(session.checkpoint, 0);
  assert.equal(session.accept(batch, 1).next, 4);
}

function message(item: Item | undefined) {
  assert(item && item.op === "upsert");
  return item;
}

test("a tree retains the empty root, both alternatives and native time precision", () => {
  const { batch } = sample();
  assert.deepEqual(batch.items.map(i => message(i).parentId), [null, "root", "q", "q"]);
  assert.deepEqual(batch.items.map(i => i.timeMs), [null, 1000, 1200, 1500]);
  assert.equal(message(batch.items[2]).blocks[0]?.text, "Old suggestion: 800 px.");
  assert.equal(message(batch.items[3]).blocks[0]?.text, "Try 640 px instead.");
});

test("no automatic identity merge across bindings or streams, even for the same native ID", () => {
  const { batch } = sample();
  const item = batch.items[0]!;
  const key = origin(batch.binding, item);
  for (const field of Object.keys(batch.binding)) {
    const other = { ...batch.binding, [field]: "other" };
    assert.notEqual(key, origin(other, item));
  }
  assert.notEqual(key, origin(batch.binding, { ...item, stream: "other" }));
  assert.equal(key, origin(batch.binding, { ...item, revision: "2" } as Item));
});

test("untrusted version, extra grant, ill-typed time and invalid role are rejected", () => {
  expectInvalid(b => Object.assign(b, { protocol: "ownrecall.input/2" }), /invalid batch/);
  expectInvalid(b => Object.assign(b.items[0]!, { grant: "admin" }), /invalid batch/);
  expectInvalid(b => Object.assign(b.items[0]!, { timeMs: 1.5 }), /invalid batch/);
  expectInvalid(b => Object.assign(b.items[1]!, { role: "owner" }), /invalid batch/);
});

test("manifest pins network and cursor units", () => {
  const { plan } = sample();
  assert.throws(() => parsePlan({ ...plan, network: "all" }), /invalid plan/);
  assert.throws(() => parsePlan({ ...plan, manifest: { ...plan.manifest, network: "all" } }), /invalid plan/);
  plan.manifest.cursorUnit = "bytes";
  assert.throws(() => parsePlan(plan), /cursor unit/);
});

test("reject scope spoofing and stale authority, including retries", () => {
  expectInvalid(b => { b.binding.vault = "other"; }, /scope/);
  expectInvalid(b => { b.policyEpoch++; }, /scope/);
  expectInvalid(b => { b.scan = "other"; }, /scope/);
  const { plan, batch } = sample();
  const session = new ReplaySession(plan);
  session.accept(batch, 1);
  assert.throws(() => session.accept(batch, 2), /revoked/);
});

test("duplicate replay is idempotent and changed content conflicts", () => {
  const { plan, batch } = sample();
  const session = new ReplaySession(plan);
  const first = session.accept(batch, 1);
  assert(Object.isFrozen(first));
  assert.equal(session.accept(structuredClone(batch), 1), first);
  message(batch.items[1]).blocks[0]!.text = "changed";
  assert.throws(() => session.accept(batch, 1), /conflicting replay/);
  assert.equal(session.checkpoint, 4);
});

test("bad edges roll back all items, including earlier siblings", () => {
  expectInvalid(b => { message(b.items[2]).parentId = "missing"; }, /missing parent/);
  expectInvalid(b => { message(b.items[1]).parentId = "a1"; }, /cycle/);
  expectInvalid(b => { message(b.items[2]).stream = "other"; }, /missing parent/);
  expectInvalid(b => { message(b.items[2]).nativeId = "a2"; }, /duplicate revision/);
});

test("no silent dropped items, unbound losses, or unexplained empty content", () => {
  expectInvalid(b => { b.seen++; }, /unaccounted/);
  expectInvalid(b => { b.losses[0]!.locator = "unrelated"; }, /unbound/);
  expectInvalid(b => { b.items[0]!.locator = b.items[1]!.locator; }, /duplicate position/);
  expectInvalid(b => { message(b.items[1]).blocks = []; }, /silent content/);
});

test("explicit deletes require declared source support and contain no payload", () => {
  const { plan, batch } = sample("repo");
  batch.items[1] = { op: "delete", stream: "repo", nativeId: "c1", locator: "records/2",
    revision: "2", timeMs: 6000 };
  assert.throws(() => validateBatch(plan, batch), /undeclared deletion/);
  plan.manifest.deletion = "explicit";
  assert.equal(new ReplaySession(plan).accept(batch, 1).next, 2);
  Object.assign(batch.items[1], { blocks: [] });
  assert.throws(() => validateBatch(plan, batch), /invalid batch/);
});

test("multiple batches accept earlier parents, reject skipped cursors and repeated revisions", () => {
  const { plan, batch } = sample("db");
  const session = new ReplaySession(plan);
  const page1: Batch = { ...batch, seen: 1, next: 1, state: "more", items: batch.items.slice(0, 1) };
  const page2 = { ...batch, seen: 1, from: 1, items: batch.items.slice(1) };
  assert.throws(() => session.accept(page2, 1), /cursor/);
  session.accept(page1, 1);
  assert.throws(() => session.accept({ ...page2, items: page1.items }, 1), /duplicate revision/);
  assert.equal(session.checkpoint, 1);
  assert.equal(session.accept(page2, 1).next, 2);
  assert.throws(() => session.accept({ ...page2, from: 2, next: 3 }, 1), /cursor/);
});

test("only native revisions distinguish repeated content and changed parents fail", () => {
  const { plan, batch } = sample("repo");
  const first = batch.items[0]!;
  const second = message(batch.items[1]);
  second.nativeId = first.nativeId;
  second.revision = "2";
  second.parentId = "bad";
  assert.throws(() => new ReplaySession(plan).accept(batch, 1), /changed parent/);
  second.parentId = null;
  assert.equal(new ReplaySession(plan).accept(batch, 1).next, 2);
});

test("malformed records and partial UTF-8 tails have different checkpoint outcomes", () => {
  const { plan, batch } = sample("log");
  assert.equal(batch.next, 140);
  assert.equal(batch.seen, 2);
  assert.equal(batch.losses[1]?.locator, "byte:140");
  const tail = read(plan, "log", { format: "jsonl", bytes: Buffer.from([0xe6, 0xb5]) });
  assert.equal(tail.next, 0);
  assert.equal(tail.seen, 0);
  assert.equal(tail.state, "incomplete");
  assert.throws(() => validateBatch(plan, { ...tail, state: "complete" }), /retry/);
});

test("compression stops on the last verified frame and plugin text stays separate", () => {
  const { plan, batch } = sample("frames");
  assert.deepEqual(batch.items.map(i => message(i).role), ["plugin", "user"]);
  assert.equal(batch.next, 244);
  assert.equal(batch.state, "incomplete");
  const split = read(plan, "log", { format: "zstd-jsonl", frames: [zstdCompressSync("no newline")] });
  assert.equal(split.next, 0);
  assert.equal(split.state, "incomplete");
});

test("denied and rate-limited pages never advance beyond the last complete page", () => {
  const { plan, batch } = sample("web");
  assert.equal(batch.next, 1);
  assert.equal(batch.items.some(i => i.nativeId === "blocked"), false);
  assert.equal(batch.losses[0]?.code, "denied");
  const limited = read(plan, "web", { format: "mock-page", pages: [{ status: 429 }] });
  assert.equal(limited.state, "incomplete");
  assert.equal(limited.next, 0);
  assert.equal(limited.losses[0]?.code, "rate-limit");
});

test("row gaps, cursor stalls and empty nonterminal pages are invalid", () => {
  expectInvalid(b => { b.next++; }, /row gap/);
  expectInvalid(b => { b.next = 0; }, /invalid advance/);
  const { plan, batch } = sample();
  const empty = { ...batch, seen: 0, next: 0, items: [], losses: [] };
  assert.throws(() => validateBatch(plan, { ...empty, state: "more" }), /advance/);
  assert.equal(validateBatch(plan, empty).next, 0);
});

test("question labels reject fabricated, future, duplicate, revoked and single-provider evidence", () => {
  const batches = new Map([["cal", sample("cal").batch], ["mail", sample("mail").batch]]);
  const q = { id: "Q01", question: "When?", at: 1000, status: "unknown", answer: "Unknown",
    required: ["cal/invite"], excluded: ["mail/move"], revoked: [] };
  const check = (change: object) => checkQuestions(JSON.stringify({ ...q, ...change }), batches);
  assert.equal(check({}).unknown, 1);
  assert.throws(() => check({ required: ["missing/id"] }), /unknown reference/);
  assert.throws(() => check({ at: 999 }), /future/);
  assert.throws(() => check({ excluded: ["cal/invite"] }), /contradictory/);
  assert.throws(() => check({ revoked: ["cal/invite"] }), /revoked/);
  assert.throws(() => check({ excluded: ["cal/room"] }), /cross sources/);
});

test("corrupt frames are quarantined separately from an unfinished append", () => {
  const { plan } = sample("frames");
  const broken = read(plan, "log", { format: "zstd-jsonl", frames: [Buffer.from("broken")] });
  assert.equal(broken.next, 0);
  assert.equal(broken.losses[0]?.code, "malformed");
  assert.equal(broken.losses[0]?.action, "retry");
});

test("renaming an item cannot consume the same source position twice", () => {
  const { plan, batch } = sample("db");
  const session = new ReplaySession(plan);
  const first = batch.items[0]!;
  session.accept({ ...batch, items: [first], seen: 1, state: "more", next: 1 }, 1);
  const second = { ...batch.items[1]!, locator: first.locator };
  assert.throws(() => session.accept({ ...batch, items: [second], seen: 1, from: 1 }, 1), /reused locator/);
  assert.equal(session.checkpoint, 1);
});
