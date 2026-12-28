import { z } from "zod/v4";
import { origin, type Binding, type Plan } from "@ownrecall/contract";
import type { Vault } from "@ownrecall/vault";
import { binding } from "./import.ts";
import { check, hash, name, Records, scope } from "./records.ts";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const citation = scope.extend({ key: digest, revision: digest });
export const decision = z.strictObject({
  id: name, status: z.enum(["confirmed", "superseded", "open"]),
  summary: z.string().min(1).max(1000), evidence: z.array(citation).min(1).max(12),
});
export function manual(vault: string, task: string): Binding {
  return { vault, provider: "owner", profile: name.parse(task), account: "owner",
    device: "local", channel: "decisions" };
}
export const decisionKey = (source: Binding, id: string) =>
  origin(source, { stream: "decisions", nativeId: id });

// Only the local owner can supply or revise a decision. No connector can write this binding.
export function decide(v: Vault, vault: string, task: string, data: unknown, approval?: string) {
  const stamp = v.stamp();
  const value = decision.parse(data);
  for (const { format, source, key, revision } of value.evidence) {
    check(v.reader(binding(vault, { format, source })).read(key, revision), "unavailable evidence");
  }
  const src = manual(vault, task);
  const state = v.snapshotStatus(src);
  const generation = (state?.generation ?? 0) + 1;
  const policyEpoch = state?.epoch ?? 1;
  const key = decisionKey(src, value.id);
  const old = state && v.reader(src).read(key);
  const body = JSON.stringify(value);
  const duplicate = old?.item.op === "upsert" && old.item.blocks[0]?.text === body;
  const token = hash(JSON.stringify([stamp, src, body]));
  const result = { id: value.id, status: value.status, references: value.evidence.length, duplicate, token };
  // Preview and duplicate approval can return without a commit-time check.
  check(v.stamp() === stamp, "stale preview");
  if (!approval) return result;
  check(approval === token, "stale preview");
  if (duplicate) return result;
  const records = new Records();
  records.add({ stream: "decisions", native: value.id, body, role: "user", kind: "document" });
  const row = records.finish().items[0]!;
  row.revision = token;
  const plan: Plan = { scan: token, binding: src, policyEpoch, manifest: {
    protocol: "ownrecall.input/1", connector: "owner", version: "1", format: "export",
    cursorUnit: "rows", deletion: "unknown", network: "none", fidelity: "native", unsupported: [],
  } };
  v.commitSnapshot(plan, [{ protocol: plan.manifest.protocol, scan: token, binding: src, policyEpoch,
    from: 0, next: 1, state: "complete", seen: 1, items: [row], losses: [] }],
    { generation, expectedHeads: new Map(old ? [[key, old.revision]] : []) }, stamp);
  return result;
}
