import { z } from "zod/v4";
import { origin, type Batch, type Binding, type Loss, type Plan } from "@ownrecall/contract";
import type { Vault } from "@ownrecall/vault";
import { check, hash, Records, scope, type Format, type Message, type Scope } from "./records.ts";
import { trees, logs } from "./agents.ts";
import { sqlite } from "./sqlite.ts";
import { personal } from "./personal.ts";

const clockVersion = "0.1.1";
const originVersion = "0.1.3";
const releaseFor = (format: Format) =>
  ["opencode", "codex", "claude-code", "gemini-cli", "qwen", "dsh"].includes(format) ? originVersion : clockVersion;
const scanId = (release: string, epoch: number, digest: string) => hash(JSON.stringify([release, epoch, digest]));
const count = z.int().nonnegative();
const logState = z.strictObject({
  version: z.literal(originVersion), subagent: z.boolean(), bytes: count, digest: z.string().regex(/^[a-f0-9]{64}$/), projected: count,
  session: z.string().min(1).max(256).optional(), records: count, missingTimes: count, skipped: count, omitted: count,
});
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

// Only a complete receipt for these exact bytes, parser and authorization
// epoch can establish membership. Reproject the entire file, including any
// prefix skipped during import. Callers also fence the evidence read by stamp.
export function approvedProjection(v: Pick<Vault, "snapshotStatus" | "checkpoint">, vault: string, input: Scope, data: Buffer) {
  const source = binding(vault, input);
  const status = v.snapshotStatus(source);
  check(status, "unverified input");
  const scan = scanId(releaseFor(input.format), status.epoch, hash(data));
  const receipt = v.checkpoint(source, scan);
  check(receipt?.state === "complete" && receipt.generation === status.generation, "unverified input");
  return parse(input.format, data).items;
}

// Offline adapters produce a finite row snapshot, including for decompressed logs.
// Each approval commits atomically, even when a verified prefix skips parsing.
type PreviewReader = Pick<Vault, "stamp" | "snapshotStatus" | "checkpoint" | "logTail" | "reader">;
function prepare(v: PreviewReader, vault: string, input: Scope, data: Buffer) {
  const source = binding(vault, input);
  const stamp = v.stamp();
  const status = v.snapshotStatus(source);
  const policyEpoch = status?.epoch ?? 1;
  const generation = (status?.generation ?? 0) + 1;
  const { format } = input;
  const version = releaseFor(format);
  const digest = hash(data);
  const scan = (release: string) => scanId(release, policyEpoch, digest);
  const plan: Plan = {
    binding: source, scan: scan(version), policyEpoch,
    manifest: {
      protocol: "ownrecall.input/1", connector: "offline/" + format, version,
      format: databases.includes(format) ? "sqlite" : format === "chatgpt" ? "tree" : "export",
      cursorUnit: "rows", fidelity: "projection", network: "none", deletion: "unknown",
      unsupported: ["metadata", "attachments", "branch", "relation"],
    },
  };
  const prior = status && v.checkpoint(source, plan.scan);
  // A parser upgrade must not let a superseded file bypass rollback protection.
  let known = prior;
  let legacy: string | undefined;
  if (status && !prior) {
    const earlier = version === clockVersion ? ["0.1.0"] : [clockVersion, "0.1.0"];
    if (format === "claude-code") earlier.unshift("0.1.2");
    for (const release of earlier) {
      known = v.checkpoint(source, scan(release));
      if (known) { legacy = release; break; }
    }
  }
  check(!known || known.generation === status?.generation, "older snapshot already superseded");
  // Hash the actual prefix, never trust a filename, size or timestamp. Keep
  // absolute byte locators and session identity across process restarts.
  const eligible = (format === "dsh" || format === "codex") &&
    data.subarray(0, 4).toString("hex") !== "28b52ffd";
  const saved = eligible && status ? logState.safeParse(v.logTail(source)).data : undefined;
  let base = saved && saved.bytes <= data.length && data[saved.bytes - 1] === 10 &&
    hash(data.subarray(0, saved.bytes)) === saved.digest ? saved : undefined;
  const originState = { subagent: base?.subagent ?? false };
  let records = new Records();
  let session = eligible ? logs(format, data, records, base?.bytes, base?.session, undefined, "formal", originState) : undefined;
  // A late child marker changes even previously imported user messages.
  if (base && !base.subagent && originState.subagent) {
    base = undefined;
    records = new Records();
    session = logs(format, data, records);
  }
  const offset = base?.bytes ?? 0;
  const { items, losses } = eligible ? records.finish(Boolean(base)) : parse(format, data);
  const reader = status && v.reader(source);
  const heads = new Map<string, string>();
  // A previously omitted record can still have a live head. Only a collision
  // with the verified prefix constitutes a duplicate in this particular file.
  let prefixKeys: Set<string> | undefined;
  let previous: Message[] | undefined;
  let unchanged = 0;
  for (const [index, row] of items.entries()) {
    const key = origin(source, row);
    const old = reader?.read(key);
    if (legacy) check(old, "conflicting snapshot");
    if (old) {
      if (base) {
        prefixKeys ??= new Set(parse(format, data.subarray(0, offset)).items.map(item => origin(source, item)));
        check(!prefixKeys.has(key), "duplicate appended identity");
      }
      row.revision = old.revision;
      if (JSON.stringify(row) === JSON.stringify(old.item)) { unchanged++; continue; }
      if (legacy) {
        // Reproduce the exact former projection before accepting a role or
        // block correction. Never waive comparison for arbitrary text or IDs.
        if (!previous) {
          const original = new Records();
          if (format === "opencode") sqlite(format, data, original, true);
          else if (version === originVersion) {
            logs(format, data, original, 0, undefined, undefined, legacy === "0.1.2" ? "claude-0.1.2" : "counts");
          }
          previous = version === originVersion ? original.finish().items : items;
        }
        const priorRow = previous[index]!;
        const timeMs = legacy === "0.1.0" ? old.item.timeMs : priorRow.timeMs;
        check(JSON.stringify({ ...priorRow, revision: old.revision, timeMs }) === JSON.stringify(old.item),
          "conflicting snapshot");
      }
      heads.set(key, old.revision);
    }
    row.revision = hash(JSON.stringify([generation, row]));
  }
  // A legacy replay with identical projected rows needs no new receipt.
  const duplicate = Boolean(known && unchanged === items.length);
  check(!prior || duplicate, "conflicting snapshot");
  // A later submission can still be older, even after a new file has been
  // approved in this epoch. Matching past scans could disclose forgotten
  // inputs. Warn about the scope of the check, never about a historical hit.
  const orderWarning = policyEpoch > 1 && generation > 1 && !duplicate
    ? "旧快照检查仅覆盖当前授权期。请核对文件先后，确认是否要导入这份内容。"
    : undefined;
  const token = hash(JSON.stringify([plan, stamp, items, losses, ...(orderWarning ? [orderWarning] : [])]));
  const counts = {
    records: (base?.records ?? 0) + items.length,
    missingTimes: (base?.missingTimes ?? 0) + items.filter(x => x.timeMs === null).length,
    skipped: (base?.skipped ?? 0) + losses.filter(x => x.action === "skip").length,
    omitted: (base?.omitted ?? 0) + losses.filter(x => x.action === "omit").length,
  };
  const projected = (base?.projected ?? 0) + records.projectedBytes;
  check(projected <= 64 * 1024 * 1024 && counts.records <= 100_000 && counts.skipped <= 100_000, "projection too large");
  const result = {
    ...(orderWarning ? { orderWarning } : {}),
    format, inputBytes: data.length, ...counts, parsedBytes: prefixKeys ? data.length : data.length - offset,
    added: items.length - unchanged - heads.size, updated: heads.size, unchanged: unchanged + (base?.records ?? 0),
    unsupported: plan.manifest.unsupported, scan: legacy && duplicate ? scan(legacy) : plan.scan, token, duplicate,
  };
  check(v.stamp() === stamp, "stale preview");
  const tail = eligible ? { ...counts, projected, version, ...originState, session, digest, bytes: data.length } : undefined;
  return { result, stamp, plan, items, losses, generation, heads, tail };
}

// Keep this internal to the owner tools. Never serialize the map of prior heads.
export function changedRevisions(v: PreviewReader, vault: string, input: Scope, data: Buffer, token: string) {
  const { result, stamp, heads } = prepare(v, vault, input, data);
  check(token === result.token, "stale preview");
  return { stamp, heads };
}

export function review(v: Vault, vault: string, input: Scope, data: Buffer, approval?: string) {
  const { result, stamp, plan, items, losses, generation, heads, tail } = prepare(v, vault, input, data);
  if (approval === undefined) return result;
  check(approval === result.token, "stale preview");
  if (!result.duplicate) {
    v.commitSnapshot(plan, partition(plan, items, losses), { generation, expectedHeads: heads }, stamp,
      tail && logState.parse(tail));
  }
  return result;
}
