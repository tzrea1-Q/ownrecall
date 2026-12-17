import { z } from "zod/v4";
import { origin, type Plan } from "@ownrecall/contract";
import type { Evidence, Vault } from "@ownrecall/vault";
import { classify, excluded } from "./intent.ts";
import { binding } from "./import.ts";
import { citation, manual } from "./handoff.ts";
import { check, hash, name, Records, type Scope } from "./records.ts";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const instant = z.int().min(0);
const types = z.enum(["fact", "preference", "decision", "experience"]);
const anchor = citation.extend({ block: z.int().min(0).max(63), start: z.int().min(0), end: z.int().positive(),
  sha256: digest });
const base = z.strictObject({ topic: name, validFrom: instant, replaces: z.array(digest).max(256) });
export const proposal = z.discriminatedUnion("action", [
  base.extend({ action: z.literal("assert"), kind: types, until: instant.nullable(), evidence: anchor }),
  base.extend({ action: z.literal("withdraw"), evidence: anchor.optional(), replaces: z.array(digest).min(1).max(256) }),
]);
export type Proposal = z.infer<typeof proposal>;
type Anchor = z.infer<typeof anchor>;
type Reader = ReturnType<Vault["reader"]>;
type Event = { value: Proposal; id: string; known: number };
export type Find = (a: Anchor) => Evidence | undefined;
export function ledger(vault: string, task: string) { return { ...manual(vault, task), channel: "memory" }; }
export function topicKey(vault: string, task: string, topic: string) {
  return origin(ledger(vault, task), { stream: "topics", nativeId: name.parse(topic) });
}

export function pin(scope: Scope, e: Evidence, block: number, start: number, end: number): Anchor {
  check(e.item.op === "upsert");
  const text = e.item.blocks[block]?.text;
  check(text && start >= 0 && start < end && end <= text.length && end - start <= 512, "invalid quote");
  return anchor.parse({ format: scope.format, source: scope.source, key: e.key, revision: e.revision,
    block, start, end, sha256: hash(JSON.stringify(text.slice(start, end))) });
}

function dereference(a: Anchor, find: Find) {
  const e = find(a);
  if (!e || e.key !== a.key || e.revision !== a.revision || e.item.op !== "upsert") return;
  const block = e.item.blocks[a.block]?.text;
  if (!block || a.end > block.length || a.end <= a.start || a.end - a.start > 512) return;
  const quote = block.slice(a.start, a.end);
  if (!quote.trim() || hash(JSON.stringify(quote)) !== a.sha256) return;
  return { quote, evidence: e };
}

export function events(reader: Reader | undefined, vault: string, task: string, topic: string): Event[] {
  if (!reader) return [];
  return reader.revisions(topicKey(vault, task, topic)).map(e => {
    check(e.item.op === "upsert" && e.item.timeMs !== null && e.item.blocks.length === 1, "invalid memory");
    const value = proposal.parse(JSON.parse(e.item.blocks[0]!.text));
    check(value.topic === topic, "invalid memory");
    return { id: e.revision, known: e.item.timeMs, value };
  });
}

export function ownerFind(v: Vault, vault: string): Find {
  return ({ format, source, key, revision }) => {
    try { return v.reader(binding(vault, { format, source })).read(key, revision); }
    catch (err) {
      if (err instanceof Error && err.message === "source denied") return;
      throw err;
    }
  };
}

// Explicit replacement retires its target permanently, even when the successor
// is later withdrawn, expires, becomes unreadable or loses its evidence.
export function resolve(history: Event[], at: number, knownAt: number, find: Find) {
  instant.parse(at);
  instant.parse(knownAt);
  const due = history.filter(x => x.known <= knownAt && x.value.validFrom <= at);
  const retired = new Set(due.flatMap(x => x.value.replaces));
  const entries = [];
  const values = new Set<string>();
  const unknown = { status: "unknown" as const, entries: [] };
  for (const { value, known, id } of due) {
    if (value.action === "withdraw" || retired.has(id) || (value.until !== null && at >= value.until)) continue;
    const live = dereference(value.evidence, find);
    if (!live) return unknown;
    values.add(JSON.stringify([value.kind, live.quote]));
    entries.push({ id, known, kind: value.kind, validFrom: value.validFrom, until: value.until,
      anchor: value.evidence, ...live });
  }
  if (!entries.length) return unknown;
  return { status: values.size > 1 ? "conflict" as const : "confirmed" as const, entries };
}

// The clock is supplied by the owner process. Never accept recording time from
// an imported record, a proposal file or a remote tool call.
export function remember(v: Vault, vault: string, task: string, raw: unknown, approval?: string,
    clock: () => number = Date.now) {
  const stamp = v.stamp();
  const value = proposal.parse(raw);
  const src = ledger(vault, task);
  const state = v.snapshotStatus(src);
  const reader = state && v.reader(src, { history: true });
  const history = events(reader, vault, task, value.topic);
  check(history.length < 256, "history limit");
  check(new Set(value.replaces).size === value.replaces.length && value.replaces.every(id =>
    history.some(x => x.id === id && x.value.action === "assert")), "unknown replacement");
  let quote: string | undefined;
  if (value.action === "assert") {
    check(value.until === null || value.until > value.validFrom, "empty interval");
  }
  if (value.evidence) {
    quote = dereference(value.evidence, ownerFind(v, vault))?.quote;
    check(quote, "unavailable evidence");
  }
  const token = hash(JSON.stringify([stamp, src, value]));
  const duplicate = JSON.stringify(history.at(-1)?.value) === JSON.stringify(value);
  const result = { action: value.action, topic: value.topic, duplicate, token };
  if (approval === undefined) return { ...result, proposal: value, quote };
  check(approval === token && v.stamp() === stamp, "stale preview");
  if (duplicate) return result;
  const known = instant.parse(clock());
  check(known >= (history.at(-1)?.known ?? 0), "owner clock moved backward");
  const records = new Records();
  records.add({ stream: "topics", native: value.topic, body: JSON.stringify(value), role: "user", at: known,
    kind: "event" });
  const item = records.finish().items[0]!;
  item.revision = token;
  const plan: Plan = { binding: src, policyEpoch: state?.epoch ?? 1, scan: token, manifest: {
    protocol: "ownrecall.input/1", connector: "owner-memory", version: "1", format: "export",
    cursorUnit: "rows", deletion: "unknown", network: "none", fidelity: "native", unsupported: [],
  } };
  const last = history.at(-1);
  v.commitSnapshot(plan, [{ protocol: plan.manifest.protocol, scan: token, binding: src,
    policyEpoch: plan.policyEpoch, from: 0, next: 1, state: "complete", seen: 1, items: [item], losses: [] }],
    { generation: (state?.generation ?? 0) + 1, expectedHeads: new Map(last ? [[origin(src, item), last.id]] : []) },
    stamp);
  return result;
}

export function ownerRecall(v: Vault, vault: string, task: string, topic: string, at = Date.now(), knownAt = Date.now()) {
  const src = ledger(vault, task);
  const reader = v.snapshotStatus(src) && v.reader(src, { history: true });
  const result = resolve(events(reader, vault, task, topic), at, knownAt, ownerFind(v, vault));
  return { status: result.status, entries: result.entries.map(({ evidence, ...entry }) =>
    ({ ...entry, locator: evidence.item.locator })) };
}

// An update may change a fact, preference, decision or experience. Keep the
// type and target unset until the owner identifies both. These are cues only.
function correction(text: string) {
  // A change of place or a replacement can have the subject before the verb.
  // Exclude reported speech and hypothetical changes before matching.
  if (/^(?:他|她|别人|同事|据说|示例|例如)|(?:建议|提议|提过|考虑|打算|希望|听说|计划|尚未|没有|暂不|[“”「」"])|\b(?:suggests?|said|says|plans?|consider|proposes?)\b/iu.test(text)) return false;
  return /^(?:更正|纠正|修正)(?:一下)?[：:，, ]+\S|^(?:改为|改成|改用|换成|改主意了[，,])\S/u.test(text) ||
    /^(?:从(?:现在|今天|明天|下周)起|从今往后|以后|今后|现在)[，, ]*.{0,24}?(?:改[用为成到在走吃]|换成|调到|统一用|只用|只留)\S/u.test(text) ||
    /^[\p{Letter}\p{Number} ]{1,32}(?:已经|已)?(?:搬到|移至|迁至|挪到|换到|改至|调整为)了?[^。！？]{1,60}了?[。！]?$/u.test(text) ||
    /^[\p{Letter}\p{Number} '-]{1,64} (?:replaces|has replaced|has moved to|is now set to) \S/iu.test(text) ||
    /^不再.{1,48}[，,].{0,12}(?:换成|改成|改用)\S/u.test(text) ||
    /^(?:correction[: ,]+|(?:from now on|going forward|I changed my mind)[, ]+|I now (?:use|prefer) |switch .{1,64} to |make .{1,64} instead\b)/i.test(text);
}

function tentative(text: string) {
  return /[?？]|(?:是否|能不能|可不可以|也许|可能|假如|如果|的话|例如|举例|示例|翻译|吗[。！!]?\s*$)/u.test(text) ||
    /\b(?:if|would|could|should|maybe|perhaps|example|suppose|might|unless)\b/i.test(text);
}

// Only user-authored text blocks are eligible. Manual capture may surface
// questions or unclassified sentences but never preselects their type.
export type SuggestMode = boolean | "semantic";
export function suggest(s: Scope, e: Evidence, mode: SuggestMode = false) {
  const suggestions = [];
  if (e.item.op !== "upsert" || e.item.role !== "user") return [];
  for (const [block, b] of e.item.blocks.entries()) {
    if (b.type !== "text") continue;
    // Do not treat code or multi-line examples as instructions to remember.
    const fenced = /(?:^|\n)[ \t]*(?:```|~~~)/u.test(b.text);
    for (const match of b.text.matchAll(/[^。！？!?\n]+[。！？!?]?/gu)) {
      const text = match[0].trim();
      if (!text || text.length > 512) continue;
      const semantic = mode === "semantic";
      if (semantic && (fenced || excluded(text))) continue;
      const uncertain = fenced || tentative(text);
      const update = !uncertain && correction(text);
      const kind = uncertain || update ? undefined :
        /^(我偏好|我喜欢|我不喜欢|I prefer\b)/i.test(text) ? "preference" :
        /^(我决定|我们决定|I decided\b|We decided\b)/i.test(text) ? "decision" :
        /^(经验[：:]|我的经验|Lesson learned\b)/i.test(text) ? "experience" :
        /^(事实[：:]|我住在|我使用|I live in\b|I use\b)/i.test(text) ? "fact" : undefined;
      const prediction = semantic ? classify(text) : undefined;
      // Thresholds chosen on the P3.1 diagnostic before the separate evaluation.
      const threshold = prediction?.label === "change" ? 0.58 : 0.68;
      const hint = prediction && prediction.score >= threshold ? prediction.label : "none";
      const withdrawal = hint === "withdraw";
      const change = update || withdrawal || hint === "change";
      const selected = change ? undefined : (kind ?? (hint === "preference" ? "preference" : undefined));
      if (!selected && !change && mode !== true) continue;
      const start = match.index + match[0].indexOf(text);
      suggestions.push({ kind: selected, update: change, withdrawal, text,
        inferred: semantic && (withdrawal || (change && !update) || (!kind && !!selected)), evidence: pin(s, e, block, start, start + text.length) });
      if (suggestions.length === 16) return suggestions;
    }
  }
  return suggestions;
}
