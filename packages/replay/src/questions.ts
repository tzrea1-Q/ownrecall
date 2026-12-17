import { strict as assert } from "node:assert";
import { z } from "zod/v4";
import type { Batch, Item } from "@ownrecall/contract";

const refs = z.array(z.string().min(1));
export const Question = z.strictObject({
  id: z.string().regex(/^Q[0-9]{2}$/),
  at: z.int().nonnegative(),
  question: z.string().trim().min(1),
  status: z.enum(["known", "unknown", "partial"]),
  required: refs.min(1),
  excluded: refs,
  revoked: refs,
  answer: z.string().trim().min(1),
});

// Validate a human-labelled dataset independently of any proposed retrieval model.
// "required" can include a counterexample or evidence for refusing an answer.
export function checkQuestions(lines: string, batches: Map<string, Batch>) {
  const evidence = new Map<string, { provider: string; item: Item }>();
  for (const [name, batch] of batches) {
    for (const item of batch.items) {
      if (item.op !== "upsert" || item.kind === "root") continue;
      const ref = name + "/" + item.nativeId;
      assert(!evidence.has(ref), "ambiguous reference");
      evidence.set(ref, { provider: batch.binding.provider, item });
    }
  }
  const ids = new Set<string>();
  const prompts = new Set<string>();
  const totals = { known: 0, unknown: 0, partial: 0 };
  for (const line of lines.trimEnd().split("\n")) {
    const q = Question.parse(JSON.parse(line));
    assert(!ids.has(q.id) && !prompts.has(q.question), "duplicate question");
    ids.add(q.id);
    prompts.add(q.question);
    const all = [...q.required, ...q.excluded];
    assert.equal(new Set(all).size, all.length, "repeated or contradictory reference");
    const providers = new Set<string>();
    for (const ref of all) {
      const e = evidence.get(ref);
      assert(e, "unknown reference: " + ref);
      providers.add(e.provider);
      if (q.required.includes(ref)) {
        assert(e.item.timeMs !== null && e.item.timeMs <= q.at, "future or undated evidence");
        assert(!q.revoked.includes(ref), "revoked evidence");
      }
    }
    assert(providers.size >= 2, "question must cross sources");
    assert(q.revoked.every(ref => q.excluded.includes(ref)), "revocation outside excluded set");
    totals[q.status]++;
  }
  return totals;
}
