import { origin, type Batch, type Binding, type Loss, type Plan } from "@ownrecall/contract";
import type { Vault } from "@ownrecall/vault";
import { check, hash, Records, scope, type Format, type Message, type Scope } from "./records.ts";
import { trees, logs } from "./agents.ts";
import { sqlite } from "./sqlite.ts";
import { personal } from "./personal.ts";

const version = "0.1.0";
const databases = ["cursor", "openwebui", "opencode"];
const documents = ["markdown", "csv", "git", "eml", "ics"];

export function binding(vault: string, input: Scope): Binding {
  const { format, source } = scope.parse(input);
  return { vault, provider: format, profile: source, account: "owner", device: "local", channel: "offline" };
}

export function parse(format: Format, bytes: Buffer) {
  const records = new Records();
  if (databases.includes(format)) sqlite(format, bytes, records);
  else if (documents.includes(format)) personal(format, bytes, records);
  else if (["chatgpt", "claude-web", "gemini"].includes(format)) trees(format, bytes, records);
  else logs(format, bytes, records);
  return records.finish();
}

function partition(plan: Plan, items: Message[], losses: Loss[]) {
  const omitted = new Map<string, Loss[]>();
  for (const l of losses) if (l.action === "omit") {
    const group = omitted.get(l.locator) ?? [];
    group.push(l);
    omitted.set(l.locator, group);
  }
  const batches: Batch[] = [];
  let bytes = 0;
  function add(row: Message | null, lost: Loss[]) {
    let b = batches.at(-1);
    const size = row ? Buffer.byteLength(JSON.stringify(row)) : 0;
    if (!b || b.seen >= 500 || b.losses.length + lost.length > 1000 || bytes + size > 16 * 1024 * 1024) {
      const from = b?.next ?? 0;
      b = { protocol: plan.manifest.protocol, scan: plan.scan, binding: plan.binding,
        policyEpoch: plan.policyEpoch, from, next: from, state: "more", seen: 0, items: [], losses: [] };
      bytes = 0;
      batches.push(b);
    }
    if (row) b.items.push(row);
    b.losses.push(...lost);
    bytes += size;
    b.next++;
    b.seen++;
  }
  for (const item of items) add(item, omitted.get(item.locator) ?? []);
  for (const loss of losses) if (loss.action === "skip") add(null, [loss]);
  batches.at(-1)!.state = "complete";
  return batches;
}

// Offline adapters produce a finite row snapshot, including for decompressed logs.
// Byte locators are provenance. There is no partial append or implicit sync.
export function review(v: Vault, vault: string, input: Scope, data: Buffer, approval?: string) {
  const source = binding(vault, input);
  const stamp = v.stamp();
  const status = v.snapshotStatus(source);
  const policyEpoch = status?.epoch ?? 1;
  const generation = (status?.generation ?? 0) + 1;
  const { format } = input;
  const plan: Plan = {
    binding: source, scan: hash(JSON.stringify([version, policyEpoch, hash(data)])), policyEpoch,
    manifest: {
      protocol: "ownrecall.input/1", connector: "offline/" + format, version,
      format: databases.includes(format) ? "sqlite" : format === "chatgpt" ? "tree" : "export",
      cursorUnit: "rows", fidelity: "projection", network: "none", deletion: "unknown",
      unsupported: ["metadata", "attachments", "branch", "relation"],
    },
  };
  const prior = status && v.checkpoint(source, plan.scan);
  check(!prior || prior.generation === status?.generation, "older snapshot already superseded");
  const { items, losses } = parse(format, data);
  const reader = status && v.reader(source);
  const heads = new Map<string, string>();
  let unchanged = 0;
  for (const row of items) {
    const key = origin(source, row);
    const old = reader?.read(key);
    if (old) {
      row.revision = old.revision;
      if (JSON.stringify(row) === JSON.stringify(old.item)) { unchanged++; continue; }
      heads.set(key, old.revision);
    }
    row.revision = hash(JSON.stringify([generation, row]));
  }
  check(!prior || unchanged === items.length, "conflicting snapshot");
  const token = hash(JSON.stringify([plan, stamp, items, losses]));
  const result = {
    format, inputBytes: data.length, records: items.length, added: items.length - unchanged - heads.size,
    updated: heads.size, unchanged, missingTimes: items.filter(x => x.timeMs === null).length,
    skipped: losses.filter(x => x.action === "skip").length, omitted: losses.filter(x => x.action === "omit").length,
    unsupported: plan.manifest.unsupported, scan: plan.scan, token, duplicate: Boolean(prior),
  };
  check(v.stamp() === stamp, "stale preview");
  if (approval === undefined) return result;
  check(approval === token, "stale preview");
  if (!prior) v.commitSnapshot(plan, partition(plan, items, losses), { generation, expectedHeads: heads }, stamp);
  return result;
}
