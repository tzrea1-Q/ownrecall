import { z } from "zod/v4";
import { origin, type Plan } from "@ownrecall/contract";
import { copyLimit, historyLimit, matches, normalize, searchReaders, type Evidence, type Reference, type Vault } from "@ownrecall/vault";
import { claudeMarkup, fencedBlocks, quotedStarts, request, requestMarkers } from "./fragments.ts";
import { classify, excluded } from "./intent.ts";
import { approvedProjection, binding } from "./import.ts";
import { citation, manual } from "./handoff.ts";
import { check, hash, name, Records, type Message, type Scope } from "./records.ts";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const instant = z.int().min(0);
const types = z.enum(["fact", "preference", "decision", "experience"]);
const anchor = citation.extend({ block: z.int().min(0).max(63), start: z.int().min(0), end: z.int().positive(),
  sha256: digest });
function proposalSchema(limit: number) {
  const replaces = z.array(digest).max(limit);
  const base = z.strictObject({ topic: name, validFrom: instant, replaces });
  return z.discriminatedUnion("action", [
    base.extend({ action: z.literal("assert"), kind: types, until: instant.nullable(), evidence: anchor }),
    base.extend({ action: z.literal("withdraw"), evidence: anchor.optional(), replaces: replaces.min(1) }),
  ]);
}
export const proposal = proposalSchema(historyLimit);
const extended = proposalSchema(copyLimit);
const schemaFor = (limit: number) => limit === copyLimit ? extended : proposal;
export type Proposal = z.infer<typeof proposal>;
type Anchor = z.infer<typeof anchor>;
type Reader = ReturnType<Vault["reader"]>;
type Event = { value: Proposal; id: string; known: number };
export type Find = (a: Anchor) => Evidence | undefined;
export function ledger(vault: string, task: string) { return { ...manual(vault, task), channel: "memory" }; }
export function topicKey(vault: string, task: string, topic: string) {
  return origin(ledger(vault, task), { stream: "topics", nativeId: name.parse(topic) });
}

// In Unicode mode a complete surrogate pair is one code point outside this range.
// Validate the selected slice, not unrelated text in the same source block.
const unpairedSurrogate = /[\ud800-\udfff]/u;

function quoteAt(text: string | undefined, start: number, end: number) {
  if (!text || start < 0 || start >= end || end > text.length || end - start > 512) return;
  const quote = text.slice(start, end);
  if (!unpairedSurrogate.test(quote)) return quote;
}

export function pin(scope: Scope, e: Evidence, block: number, start: number, end: number): Anchor {
  check(e.item.op === "upsert");
  const quote = quoteAt(e.item.blocks[block]?.text, start, end);
  check(quote, "invalid quote");
  return anchor.parse({ format: scope.format, source: scope.source, key: e.key, revision: e.revision,
    block, start, end, sha256: hash(JSON.stringify(quote)) });
}

function dereference(a: Anchor, find: Find) {
  const e = find(a);
  if (!e || e.key !== a.key || e.revision !== a.revision || e.item.op !== "upsert") return;
  const quote = quoteAt(e.item.blocks[a.block]?.text, a.start, a.end);
  if (!quote?.trim() || hash(JSON.stringify(quote)) !== a.sha256) return;
  return { quote, evidence: e };
}

export function events(reader: Reader | undefined, vault: string, task: string, topic: string): Event[] {
  if (!reader) return [];
  return reader.revisions(topicKey(vault, task, topic)).map((e, i) => {
    check(e.item.op === "upsert" && e.item.timeMs !== null && e.item.blocks.length === 1, "invalid memory");
    // A wider copy must not make an invalid legacy event readable. Only
    // events in the second segment can have more than 256 earlier targets.
    const schema = i < historyLimit ? proposal : extended;
    const value = schema.parse(JSON.parse(e.item.blocks[0]!.text));
    check(value.topic === topic, "invalid memory");
    return { id: e.revision, known: e.item.timeMs, value };
  });
}

export function ownerFind(v: Pick<Vault, "reader">, vault: string): Find {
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
function* activeAssertions(history: Event[], at: number, knownAt: number) {
  const due = history.filter(x => x.known <= knownAt && x.value.validFrom <= at);
  const retired = new Set(due.flatMap(x => x.value.replaces));
  for (const { value, known, id } of due) {
    if (value.action === "withdraw" || retired.has(id) || (value.until !== null && at >= value.until)) continue;
    yield { value, known, id };
  }
}

export function resolve(history: Event[], at: number | undefined, knownAt: number | undefined,
  find: Find, now = Date.now()) {
  const effective = instant.parse(at === undefined ? now : at);
  const recorded = instant.parse(knownAt === undefined ? now : knownAt);
  const entries = [];
  const values = new Set<string>();
  const unknown = { status: "unknown" as const, entries: [] };
  // A clock behind this topic's ledger must not silently turn a current
  // request into a historical one, hiding a correction or withdrawal.
  // Future effective dates are valid. Only the recording clock matters here.
  if (knownAt === undefined && history.some(event => event.known > recorded)) return unknown;
  for (const { value, known, id } of activeAssertions(history, effective, recorded)) {
    const live = dereference(value.evidence, find);
    if (!live) return unknown;
    values.add(JSON.stringify([value.kind, live.quote]));
    entries.push({ id, known, kind: value.kind, validFrom: value.validFrom, until: value.until,
      anchor: value.evidence, ...live });
  }
  if (!entries.length) return unknown;
  return { status: values.size > 1 ? "conflict" as const : "confirmed" as const, entries };
}

// The verified current quote is well formed. Each added UTF-16 unit must
// complete a pair at that edge, with no extra context on either side.
function completesQuote(prior: Anchor, current: Anchor, quote: string) {
  const left = prior.start - current.start;
  const right = current.end - prior.end;
  if (prior.start >= prior.end || (left === 0 && right === 0)) return false;
  if (left !== 0 && (left !== 1 || !/^[\ud800-\udbff]/.test(quote))) return false;
  if (right !== 0 && (right !== 1 || !/[\udc00-\udfff]$/.test(quote))) return false;
  return hash(JSON.stringify(quote.slice(left, quote.length - right))) === prior.sha256;
}

// Local owner check only. Never infer source deletion from an omitted row.
export function checkInput(v: Vault, vault: string, raw: unknown, data: Buffer) {
  const stamp = v.stamp();
  const { evidence } = schemaFor(v.memoryHistoryLimit).parse(raw);
  check(evidence, "unavailable evidence");
  const live = dereference(evidence, ownerFind(v, vault));
  check(live, "unavailable evidence");
  const { format, source } = evidence;
  const items = approvedProjection(v, vault, { format, source }, data);
  const row = items.find(item => item.stream === live.evidence.item.stream &&
    item.nativeId === live.evidence.item.nativeId);
  if (row) {
    row.revision = evidence.revision;
    check(JSON.stringify(row) === JSON.stringify(live.evidence.item), "unverified input");
  }
  check(v.stamp() === stamp, "stale preview");
  return { inLatestProjection: Boolean(row) };
}

function retirementTimes(history: Event[]) {
  const retired = new Map<string, number>();
  for (const { value } of history) {
    for (const id of value.replaces) {
      retired.set(id, Math.min(retired.get(id) ?? Infinity, value.validFrom));
    }
  }
  return retired;
}

// A current query is unknown while the wall clock trails any known event.
// Once caught up, activeAssertions applies all replacements from their
// effective dates. Keep only numeric intervals, never quotes or grants.
export function handoffClock(history: Event[]) {
  const caughtUp = history.reduce((time, event) => Math.max(time, event.known), 0);
  const retired = retirementTimes(history);
  const intervals: { start: number; end: number }[] = [];
  for (const { value, id } of history) {
    if (value.action !== "assert") continue;
    const start = Math.max(caughtUp, value.validFrom);
    const end = Math.min(value.until ?? Infinity, retired.get(id) ?? Infinity);
    if (start < end) intervals.push({ start, end });
  }
  // Compare membership per assertion, including replacements that leave
  // the count unchanged. The clock may have moved in either direction.
  return (from: number, to: number) => intervals.every(({ start, end }) =>
    (start <= from && from < end) === (start <= to && to < end));
}

// For a final write, an older approval might still apply now or start later.
// Check its earliest possible instant. Once retired it cannot become live again.
// This is ledger metadata only, not a claim about access to the cited text.
function otherAssertionsMayApply(history: Event[], proposed: Proposal) {
  const retired = retirementTimes(history);
  const replaced = new Set(proposed.replaces);
  return history.some(({ id, value }) => {
    if (value.action !== "assert" || replaced.has(id)) return false;
    const start = Math.max(proposed.validFrom, value.validFrom);
    return start < Math.min(value.until ?? Infinity, retired.get(id) ?? Infinity);
  });
}

// The clock is supplied by the owner process. Never accept recording time from
// an imported record, a proposal file or a remote tool call.
export function remember(v: Vault, vault: string, task: string, raw: unknown, approval?: string,
    clock: () => number = Date.now) {
  const stamp = v.stamp();
  const limit = v.memoryHistoryLimit;
  const value = schemaFor(limit).parse(raw);
  const src = ledger(vault, task);
  const state = v.snapshotStatus(src);
  const reader = state && v.reader(src, { history: true });
  const history = events(reader, vault, task, value.topic);
  const last = history.at(-1);
  const duplicate = last !== undefined && JSON.stringify(last.value) === JSON.stringify(value);
  // A duplicate still needs current evidence and a fresh approval, but no new row.
  const remaining = limit - history.length;
  check(remaining > 0 || duplicate, "history limit");
  if (value.replaces.length) {
    const targets = new Set(history.filter(x => x.value.action === "assert").map(x => x.id));
    check(value.replaces.every(id => targets.delete(id)), "unknown replacement");
  }
  if (value.action === "assert") {
    check(value.until === null || value.until > value.validFrom, "empty interval");
  }
  const live = value.evidence && dereference(value.evidence, ownerFind(v, vault));
  if (value.evidence) check(live, "unavailable evidence");
  const token = hash(JSON.stringify([stamp, src, value]));
  const remainingAfterApproval = duplicate ? remaining : remaining - 1;
  const result = { action: value.action, topic: value.topic, duplicate, token,
    ...(remaining <= 2 ? { capacity: { limit, remainingAfterApproval } } : {}) };
  if (approval === undefined) {
    // Only the owner reviewing the current quote can recover matching IDs.
    // A matching span is not authorization to retire or rebind an assertion.
    const staleAssertionIds: string[] = [];
    const repairs: string[] = [];
    if (value.action === "assert" && live) {
      const current = value.evidence;
      for (const { value: old, id } of activeAssertions(history, value.validFrom, Infinity)) {
        const prior = old.evidence;
        if (old.kind !== value.kind || prior.format !== current.format || prior.source !== current.source ||
            prior.key !== current.key || prior.block !== current.block) continue;
        if (prior.revision === current.revision) {
          if (completesQuote(prior, current, live.quote)) repairs.push(id);
        } else if (prior.start === current.start && prior.end === current.end && prior.sha256 === current.sha256 &&
            !value.replaces.includes(id)) staleAssertionIds.push(id);
      }
    }
    // Selecting one of several possible targets must not disambiguate the rest.
    const repair = repairs.length === 1 ? repairs[0] : undefined;
    const a = value.evidence;
    const hints = a && live?.evidence.item.op === "upsert"
      ? sourceChecks(live.evidence.item, a.format)(a, live.quote) : {};
    check(v.stamp() === stamp, "stale preview");
    return { ...result, proposal: value, quote: live?.quote,
      // A matching key and quote can survive a change of speaker. Show the
      // current projection even when the owner has already chosen replacements.
      ...(value.action === "assert" && live?.evidence.item.op === "upsert"
        ? { currentRole: live.evidence.item.role } : {}),
      ...hints,
      ...(!duplicate && remainingAfterApproval === 0 && otherAssertionsMayApply(history, value)
        ? { otherAssertionsMayApply: true } : {}),
      ...(repair && !value.replaces.includes(repair) ? { repairableAssertionId: repair } : {}),
      ...(staleAssertionIds.length ? { staleAssertionIds } : {}) };
  }
  check(approval === token && v.stamp() === stamp, "stale preview");
  // A retry has a fresh approval token, but it did not create a new assertion.
  const receipt = value.action === "assert" ? { ...result, assertionId: duplicate ? last.id : token } : result;
  if (duplicate) return receipt;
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
  v.commitSnapshot(plan, [{ protocol: plan.manifest.protocol, scan: token, binding: src,
    policyEpoch: plan.policyEpoch, from: 0, next: 1, state: "complete", seen: 1, items: [item], losses: [] }],
    { generation: (state?.generation ?? 0) + 1, expectedHeads: new Map(last ? [[origin(src, item), last.id]] : []) },
    stamp);
  return receipt;
}

type OwnerView = Pick<Vault, "reader" | "snapshotStatus" | "withReadSnapshot">;

// The caller holds a single read snapshot over the ledger and supporting grants.
function ownerState(v: OwnerView, vault: string, task: string, topic: string, find: Find,
    at?: number, knownAt?: number) {
  const src = ledger(vault, task);
  const reader = v.snapshotStatus(src) && v.reader(src, { history: true });
  return resolve(events(reader, vault, task, topic), at, knownAt, find);
}

export function ownerRecall(v: Vault, vault: string, task: string, topic: string, at?: number, knownAt?: number) {
  return v.withReadSnapshot(() => {
    const result = ownerState(v, vault, task, topic, ownerFind(v, vault), at, knownAt);
    return { status: result.status, entries: result.entries.map(({ evidence, ...entry }) =>
      ({ ...entry, locator: evidence.item.locator })) };
  });
}

// Owner-only, current state. No proposal, write token, quote or historical override.
export function ownerRecheck(v: OwnerView, vault: string, task: string, topic: string) {
  name.parse(topic);
  return v.withReadSnapshot(() => {
    // Multiple approvals can point into one large message. Reuse materialized
    // evidence and its masks only for that exact binding and revision here.
    const read = ownerFind(v, vault);
    const seen = new Map<string, Evidence>();
    const checks = new Map<Evidence, ReturnType<typeof sourceChecks>>();
    function find(a: Anchor) {
      const key = JSON.stringify([a.format, a.source, a.key, a.revision]);
      const cached = seen.get(key);
      if (cached) return cached;
      const evidence = read(a);
      if (evidence) seen.set(key, evidence);
      return evidence;
    }
    let state;
    try { state = ownerState(v, vault, task, topic, find); }
    catch (err) {
      if (err instanceof Error && err.message === "source denied") return { status: "unknown" as const, entries: [] };
      throw err;
    }
    // resolve withholds the whole topic if even one active anchor is stale.
    const entries = state.entries.map(({ id, evidence, anchor, quote }) => {
      const { item } = evidence;
      check(item.op === "upsert");
      const hints = checks.get(evidence) ?? sourceChecks(item, anchor.format);
      checks.set(evidence, hints);
      return { id, locator: item.locator, anchor, currentRole: item.role, ...hints(anchor, quote) };
    });
    return { status: state.status, entries };
  });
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
export type Occurrence = number | "last";

type HitRange = { first: number; last: number };

export function checkOccurrence(mode: SuggestMode, occurrence?: Occurrence, hitPage?: number) {
  if (hitPage !== undefined) check(mode === true && occurrence === undefined &&
    Number.isSafeInteger(hitPage) && hitPage > 0 && hitPage <= Math.floor(Number.MAX_SAFE_INTEGER / 16));
  if (occurrence !== undefined) check(mode === true && (occurrence === "last" ||
    (Number.isSafeInteger(occurrence) && occurrence > 0)));
}

function candidates(item: Evidence["item"], mode: SuggestMode, limit = Infinity, query = "",
    markup?: ReturnType<typeof claudeMarkup>, occurrence?: Occurrence, page?: HitRange & { more: boolean }) {
  let hits = 0;
  const suggestions = [];
  if (item.op !== "upsert" || item.role !== "user") return [];
  const blocked=fencedBlocks(item.blocks);
  const quoted = quotedStarts(item.blocks, markup, blocked);
  for (const [block, b] of item.blocks.entries()) {
    if (b.type !== "text") continue;
    if (suggestions.length === 16 && !matches(b.text, query)) continue;
    // Do not treat code or multi-line examples as instructions to remember.
    const fenced = blocked.has(block);
    for (const match of b.text.matchAll(/[^。！？!?\n]+[。！？!?]?/gu)) {
      const text = match[0].trim();
      if (!text || text.length > 512 || unpairedSurrogate.test(text)) continue;
      const start = match.index + match[0].indexOf(text);
      if (start + text.length > limit) return suggestions;
      // Count eligible matching passages, not repetitions of a word in one passage.
      if (occurrence !== undefined || page) {
        if (!matches(text, query)) continue;
        hits++;
        if (page) {
          if (hits < page.first) continue;
          if (hits > page.last) {
            // Look ahead once without pinning or serializing the next quote.
            page.more = true;
            return suggestions;
          }
        } else if (occurrence !== "last" && occurrence !== hits) continue;
      } else if (suggestions.length === 16 && !matches(text, query)) continue;
      const sourceUncertain = markup?.(block, start, start + text.length) || quoted?.(block, start);
      if (sourceUncertain && mode !== true) continue;
      const semantic = mode === "semantic";
      if (semantic && (fenced || excluded(text))) continue;
      const uncertain = sourceUncertain || fenced || tentative(text);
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
      if (suggestions.length === 16 || occurrence === "last") suggestions.pop();
      suggestions.push({ ...(occurrence === undefined && !page ? {} : { matchNumber: hits }),
        ...(sourceUncertain ? { sourceUncertain: true } : {}),
        kind: selected, update: change, withdrawal, text,
        inferred: semantic && (withdrawal || (change && !update) || (!kind && !!selected)), block, start });
      if (typeof occurrence === "number") return suggestions;
      if (!page && suggestions.length === 16 && (!query || suggestions.some(c => matches(c.text, query)))) return suggestions;
    }
  }
  return suggestions;
}

// Counting a trigger needs no vault identity, synthetic citation or import binding.
export function predictions(item: Evidence["item"]) {
  return {rules:candidates(item,false).length>0,semantic:candidates(item,"semantic").length>0};
}

function antigravityRequest(item: Evidence["item"]) {
  if (item.op!=="upsert" || item.role!=="user") return;
  const result=request(item,"USER_REQUEST");
  if (!result) return;
  const raw=item.blocks[0]!.text;
  const prefix=raw.slice(0,raw.indexOf("<USER_REQUEST>")).trim();
  // ponytail: accept only an empty prefix or a complete flat sibling. Richer
  // envelopes need a source contract before they can supply personal quotes.
  if (prefix && !/^<([A-Za-z_][\w.-]*)>[^<>]*<\/\1>$/u.test(prefix)) return;
  if (raw.match(requestMarkers)?.length!==2 || fencedBlocks(item.blocks).size ||
      fencedBlocks(result.view.blocks).size) return;
  // Keep complete sentences before embedded markup. Cutting a sentence at a tag
  // could turn a qualification into a standalone claim.
  const nested=result.view.blocks[0]!.text.search(/<[\p{L}_:/!?]/u);
  return { ...result, end: result.start + result.view.blocks[0]!.text.length, limit: nested < 0 ? Infinity : nested };
}

// Check proposals and approved anchors against exactly the same source view.
// A hint is a property of a specific occurrence, never of the quoted words.
function sourceChecks(item: Message, format: Scope["format"]) {
  const markup = format === "claude-code" ? claudeMarkup(item.blocks) : undefined;
  const span = format === "antigravity" ? antigravityRequest(item) : undefined;
  const view = format === "antigravity" ? span?.view : item;
  const quoted = view?.role === "user" ? quotedStarts(view.blocks, markup) : undefined;
  return (a: Anchor, quote: string) => {
    const start = a.start + quote.length - quote.trimStart().length;
    const uncertain = (format === "opencode" && item.blocks[a.block]?.type === "tool") ||
      markup?.(a.block, a.start, a.end) || quoted?.(a.block, start - (span?.start ?? 0));
    return {
      ...(uncertain ? { sourceUncertain: true as const } : {}),
      ...(format === "antigravity" ? { requestRange: requestRange(span, a) } : {}),
    };
  };
}

// Classify the exact pinned interval, never the first matching text or the author's identity.
function requestRange(span: ReturnType<typeof antigravityRequest>, { start, end }: Anchor) {
  if (!span) return "unknown";
  if (end <= span.start || start >= span.end) return "outside";
  if (start < span.start || end > span.end) return "crossing";
  return end - span.start <= span.limit ? "inside" : "unknown";
}

const windowSize = 25;

// Default callers advance only on a miss. An explicit older review skips
// the first batch without reading its evidence. SQLite may still scan more.
export function* userWindows(reader: Reader, query: string, older = false) {
  const find = (limit: number) => reader.search(query, limit, { userText: true });
  yield* pages(older ? undefined : find(windowSize), () => find(windowSize * 2));
}

// One query per term and window inside the session snapshot. Keep individual
// calls lazy for decorated readers, whose errors belong to a single source.
export function groupedUserWindows(readers: Reader[], query: string) {
  const options = { userText: true };
  const first = searchReaders(readers, query, windowSize, options);
  if (!first) return readers.map(reader => userWindows(reader, query));
  const full = readers.filter((_, i) => first[i]!.length === windowSize);
  let older: Reference[][] | undefined;
  return first.map((hits, i) => pages(hits, () => {
    const limit = windowSize * 2;
    if (full.length === 1) return full[0]!.search(query, limit, options);
    older ??= searchReaders(full, query, limit, options)!;
    return older[full.indexOf(readers[i]!)]!;
  }));
}

function* pages(first: Reference[] | undefined, more: () => Reference[]) {
  if (first) {
    yield first;
    if (first.length < windowSize) return;
  }
  const current = more();
  // The fallback search already includes the first window. Do not cross
  // a shifted boundary or consume a replacement revision as a continuation.
  if (first) check(first.every(({ key, revision }, i) =>
    current[i]?.key === key && current[i]?.revision === revision), "review results changed");
  yield current.slice(windowSize);
}

export function suggest(s: Scope, e: Evidence, mode: SuggestMode = false, query = "", occurrence?: Occurrence) {
  const term = mode === true ? normalize(query).trim() : "";
  return reviewRecord(s, e, mode, term, occurrence).suggestions;
}

// The caller normalizes the term once. Test it within this record, independently
// of the selected sentences. An unverified suffix can hide another occurrence.
export function reviewRecord(s: Scope, e: Evidence, mode: SuggestMode, term: string,
    occurrence?: Occurrence, range?: HitRange) {
  checkOccurrence(mode, occurrence);
  if (range) check(mode === true && occurrence === undefined && Number.isSafeInteger(range.first) &&
    Number.isSafeInteger(range.last) && range.first > 0 && range.last >= range.first && range.last - range.first < 16);
  if (occurrence !== undefined || range) check(term);
  let bodyMatch: boolean | null | undefined;
  let item=e.item, offset=0, limit=Infinity;
  if (s.format==="antigravity") {
    const result=antigravityRequest(item);
    if (!result) return { suggestions: [], bodyMatch: null };
    item=result.view;
    offset=result.start;
    limit=result.limit;
    if (term) {
      bodyMatch = matches(item.blocks[0]!.text.slice(0, limit), term);
      if (!bodyMatch && Number.isFinite(limit)) bodyMatch = null;
    }
  }
  const markup = s.format === "claude-code" && item.op === "upsert" && item.role === "user"
    ? claudeMarkup(item.blocks) : undefined;
  const page = range && { ...range, more: false };
  const selected = candidates(item, mode, limit, mode === true ? term : "", markup, occurrence, page);
  const suggestions = selected.map(({block,start,...candidate}) => ({
    ...candidate, evidence: pin(s,e,block,offset+start,offset+start+candidate.text.length),
  }));
  return { suggestions, bodyMatch, ...(page && { more: page.more }) };
}
