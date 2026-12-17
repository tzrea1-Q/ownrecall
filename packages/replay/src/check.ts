import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { ReplaySession, type Batch } from "@ownrecall/contract";
import { fixtures } from "./fixtures.ts";
import { read } from "./readers.ts";
import { checkQuestions } from "./questions.ts";

const directory = new URL("../../../fixtures/v1/", import.meta.url);
const expected = JSON.parse(readFileSync(new URL("expected.json", directory), "utf8"));
const batches = new Map<string, Batch>();
for (const f of fixtures) {
  assert(!batches.has(f.name));
  const batch = read(f.plan, f.name, f.input);
  assert.deepEqual(batch.items.map(i => i.nativeId), f.expected.ids);
  assert.deepEqual(batch.losses, f.expected.losses);
  assert.equal(batch.next, f.expected.next);
  const session = new ReplaySession(f.plan);
  const receipt = session.accept(batch, f.plan.policyEpoch);
  assert.deepEqual({ plan: f.plan, receipt }, expected[f.name], f.name);
  assert.deepEqual(session.accept(structuredClone(batch), f.plan.policyEpoch), receipt);
  batches.set(f.name, batch);
  console.log(f.name, receipt.state, "items", batch.items.length, "losses", batch.losses.length,
    "checkpoint", receipt.next, f.plan.manifest.cursorUnit);
}
assert.equal(Object.keys(expected).length, batches.size);
assert.equal(new Set(fixtures.map(f => f.input.format)).size, 6);
const questions = readFileSync(new URL("questions.jsonl", directory), "utf8");
const counts = checkQuestions(questions, batches);
assert(Object.values(counts).every(n => n > 0));
assert(Object.values(counts).reduce((a, b) => a + b) >= 20);
console.log("Cross-source labels verified", counts);
