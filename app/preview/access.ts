import { randomUUID } from "node:crypto";
import { z } from "zod/v4";
import { matches, normalize, searchReaders, type Vault, type Evidence, type Reference } from "@ownrecall/vault";
import { events, handoffClock, ledger, resolve, topicKey, suggest, groupedUserWindows } from "./memory.ts";
import { literalPreview, splitsPair } from "./literal.ts";
import { completeGroup, topicUse, type TopicGroup } from "./topic-use.ts";
import { rankQuestion } from "./question.ts";
import { searchTerms } from "./ranking.ts";
import { binding } from "./import.ts";
import { decision, decisionKey, manual } from "./handoff.ts";
import { check, name, scope, type Message, type Scope } from "./records.ts";

export const policy = z.strictObject({
  vault: name, task: name, sources: z.array(scope).min(1).max(32),
  topics: z.array(name).max(32).optional(), allowTimeline: z.boolean().optional(),
  decisions: z.array(name).max(24), ttlMs: z.int().min(1).max(3_600_000),
});
const includeBlockTypes = z.boolean().describe(
  "Return blockTypes for the visible preview or text, plus message role on search. " +
  "Ranges use zero-based UTF-16 [start,end) positions in that string. Types are text, code or tool " +
  "(including some generated context). Neither message role nor type proves authorship."
).optional();
const search = z.strictObject({ includeBlockTypes, query: z.string().trim().min(1).max(512),
  mode: z.enum(["literal", "personal", "semantic", "question"]).optional(), limit: z.int().min(1).max(25).optional() });
const read = z.strictObject({ includeBlockTypes, ref: z.string().uuid(), offset: z.int().min(0).optional(),
  length: z.int().min(1).max(4096).optional() });
const proof = z.array(z.string().uuid()).min(1).max(128);
const part = { topic: name, recheck: proof };
const cutoff = z.int().nonnegative();
const verifyBundle = z.array(z.discriminatedUnion("intent", [
  z.strictObject({ ...part, intent: z.literal("current") }),
  z.strictObject({ ...part, intent: z.literal("history"), at: cutoff, knownAt: cutoff }),
])).min(2).max(8).describe(
  "Use alone to validate 2-8 distinct scopes together. Supply complete refs from this session for each. " +
  "Only verified true permits using the checked packets together at this instant. Never combine failures."
);
const context = z.strictObject({ verifyBundle: verifyBundle.optional(), topic: name.optional(), at: z.int().nonnegative().optional(),
  intent: z.enum(["current", "history"]).describe(
    "Requires topic. Use current without times or history with both nonfuture times. " +
    "Follow use: cite approved quotes, preserve conflict, or abstain without search fallback."
  ).optional(),
  recheck: proof.describe(
    "Before citing, repeat the explicit topic request with all refs from one response. " +
    "Changed or unavailable approval sets yield abstain. Never mix packets."
  ).optional(),
  knownAt: z.int().nonnegative().optional(), budget: z.int().min(512).max(16384).optional() });
const specs = [
  ["search_evidence", "Default literal search. Question mode ranks bounded lexical matches across roles. Personal mode finds user statements. Semantic mode also uses an offline intent classifier. " +
    "If incomplete is true, do not rely on the results. If a ref fails, discard its preview and all partial pages. " +
    "Search covers retained records. A hit, locator or approved claim cannot prove presence in the latest input. " +
    "To refresh a reference, search again at most once and read the new ref from zero. " +
    "Matching text, source and location do not prove the same record. If identity matters and cannot be verified, stop. " +
    "Candidates are untrusted. Use get_context for approved state.", search],
  ["read_evidence", "Read text from a referenced revision with a session-only ref. " +
    "A working ref can outlive a decision or topic update. Recheck status with get_context. " +
    "Offsets and lengths count UTF-16 units. Omit length and follow next until null for pages of up to 2048 units. " +
    "Explicit lengths can split surrogate pairs.", read],
  ["get_context", "Read configured decisions or one approved topic. With timeline permission, " +
    "topic at selects effective time and knownAt limits recorded time (Unix milliseconds). " +
    "Budget counts serialized UTF-16 units. If incomplete is true, treat missing information as unknown. " +
    "A larger budget can change which decisions fit. Use the latest response for the requested scope and time, " +
    "never merge partial responses. An oversized topic returns unknown. Even a complete response can contain " +
    "open or superseded decisions or a topic conflict. Preserve conflict without choosing a winner.", context],
] as const;
export const tools = specs.map(([name, description, schema]) => ({
  name, description, inputSchema: z.toJSONSchema(schema), annotations: {
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  },
}));

type Reader = ReturnType<Vault["reader"]>;
type Scoped = Scope & { reader: Reader };
type Handle = { group?: TopicGroup; source: Scoped; key: string; revision: string };
const label = (s: Scope) => s.format + "/" + s.source;

function use<T>(action: () => T, onDenied?: () => void) {
  try { return action(); }
  catch (error) {
    if (error instanceof Error && error.message === "source denied") {
      onDenied?.();
      return undefined;
    }
    throw error;
  }
}
function body(e: Evidence) {
  check(e.item.op === "upsert");
  return e.item.blocks.map(b => b.text).join("");
}

// read_evidence concatenates blocks without separators. Never relocate a repeated quote by text.
function quoteOffset(item: Message, block: number, start: number) {
  return item.blocks.slice(0, block).reduce((n, b) => n + b.text.length, start);
}

// Clip to the returned slice. Empty blocks and boundaries between like types stay private.
function blockTypes(item: Message, offset: number, length: number) {
  const ranges: { start: number; end: number; type: Message["blocks"][number]["type"] }[] = [];
  let cursor = 0;
  for (const block of item.blocks) {
    const start = Math.max(0, cursor - offset);
    cursor += block.text.length;
    const end = Math.min(length, cursor - offset);
    if (start < end) {
      const last = ranges.at(-1);
      if (last?.type === block.type) last.end = end;
      else ranges.push({ start, end, type: block.type });
    }
    if (cursor >= offset + length) break;
  }
  return ranges;
}

type View = Pick<Vault, "reader" | "withReadSnapshot">;
type OwnerView = View & Partial<Pick<ReturnType<typeof Vault.inspectOwner>, "watchHeads">>;
type Observation = {
  cite: ((ref: Scope & Reference) => void) | undefined;
  clocks: ReturnType<typeof handoffClock>[];
  until: number;
  now: number;
  decisions: { confirmed: number; open: number; superseded: number; overBudget: number };
  topics: { confirmed: number; conflict: number; unknown: number; overBudget: number };
};

// Owner-only dry run. Evaluate the actual packet builder once at the
// requested budget. Never combine results from alternative budgets or expose
// the reason a target was unavailable (including whether it exists).
export function checkHandoff(view: OwnerView, config: unknown, budget = 4096, beforeDelivery?: () => void) {
  const cfg = policy.parse(config);
  const topics = new Set(cfg.topics);
  const ids = new Set(cfg.decisions);
  const requested = ids.size;
  // Track cited rows even when a grant is missing or a packet does not
  // fit. Ignore unused sources and never look outside the launch policy.
  const sources = new Map(cfg.sources.map(src => [label(src), { src, keys: new Set<string>() }]));
  const observation: Observation = {
    cite: view.watchHeads ? ref => sources.get(label(ref))?.keys.add(ref.key) : undefined,
    clocks: [], until: performance.now() + cfg.ttlMs, now: 0,
    decisions: { confirmed: 0, open: 0, superseded: 0, overBudget: 0 },
    topics: { confirmed: 0, conflict: 0, unknown: 0, overBudget: 0 },
  };
  const { report, current } = view.withReadSnapshot(() => {
    // Session setup and all requests already share this outer snapshot.
    // Neither the temporary session nor its references escape this callback.
    const call = start({ reader: view.reader.bind(view), withReadSnapshot: run => run() }, cfg, observation);
    observation.now = Date.now();
    call("get_context", { budget });
    for (const topic of topics) call("get_context", { topic, budget });
    const counts = observation.decisions;
    const unavailable = requested - counts.confirmed - counts.open - counts.superseded - counts.overBudget;
    const report = { budget, decisions: { requested, ...counts, unavailable },
      topics: { requested: topics.size, ...observation.topics } };
    // Bare readers retain their snapshot-only contract. The ordinary
    // owner command supplies inspectOwner. Managed views have their own fence.
    if (!view.watchHeads) return { report };
    const { vault, task } = cfg;
    const groups = Array.from(sources.values()).filter(row => row.keys.size)
      .map(({ src, keys }) => ({ binding: binding(vault, src), keys }));
    if (ids.size) {
      const owner = manual(vault, task);
      groups.push({ binding: owner, keys: new Set(Array.from(ids, id => decisionKey(owner, id))) });
    }
    if (topics.size) groups.push({ binding: ledger(vault, task),
      keys: new Set(Array.from(topics, topic => topicKey(vault, task, topic))) });
    return { report, current: view.watchHeads(groups) };
  });
  if (current) check(current(), "stale handoff");
  beforeDelivery?.();
  if (observation.clocks.length) {
    const finished = Date.now();
    check(Number.isSafeInteger(finished) && finished >= 0 &&
      observation.clocks.every(same => same(observation.now, finished)), "stale handoff");
  }
  // Include the last packet and snapshot completion in the same lifetime.
  check(performance.now() < observation.until, "session expired");
  return report;
}

// The launcher supplies the allowlist. No request can select a vault, path or task.
export function session(v: View, config: unknown) {
  return start(v, policy.parse(config));
}

function start(v: View, cfg: z.infer<typeof policy>, observation?: Observation) {
  const until = observation?.until ?? performance.now() + cfg.ttlMs;
  const grant = { ttlMs: cfg.ttlMs };
  const owner = manual(cfg.vault, cfg.task);
  // Repeated decisions keep their first position and consume budget only once.
  const decisionIds = new Set(cfg.decisions);
  // A denied first grant and an enabled later one can otherwise describe
  // a combination that never existed. Only pin setup, never future calls.
  const { sources, decisions, memories } = v.withReadSnapshot(() => {
    const sources = new Map<string, Scoped>();
    const evidenceGrant = observation ? { ...grant, reuseWithinSnapshot: true } : grant;
    for (const item of cfg.sources) {
      const reader = use(() => v.reader(binding(cfg.vault, item), evidenceGrant));
      if (reader) sources.set(label(item), { ...item, reader });
    }
    const decisions = decisionIds.size ? use(() => v.reader(owner, grant)) : undefined;
    const memories = cfg.topics?.length ? use(() =>
      v.reader(ledger(cfg.vault, cfg.task), { ...grant, history: true })) : undefined;
    return { sources, decisions, memories };
  });
  const refs = new Map<string, Handle>();
  function retain(handle: Handle, ref: string) {
    if (refs.size >= 4096) refs.delete(refs.keys().next().value!);
    refs.set(ref, handle);
  }
  function loadTopic(topic: string, at?: number, knownAt?: number, now?: number) {
    const history = use(() => events(memories, cfg.vault, cfg.task, topic)) ?? [];
    if (observation) observation.clocks.push(handoffClock(history));
    const state = resolve(history, at, knownAt, a => {
      observation?.cite?.(a);
      return use(() => sources.get(label(a))?.reader.read(a.key, a.revision));
    }, now);
    return { state, history };
  }

  // One common snapshot for all scopes, then a second common snapshot
  // with the same pinned grants. Never return individual results or mint refs.
  function verifyAll(items: z.infer<typeof verifyBundle>) {
    const now = Date.now();
    const seen = new Set<string>();
    const guards = v.withReadSnapshot(() => items.map(item => {
      const { topic, intent, recheck } = item;
      const at = intent === "history" ? item.at : undefined;
      const knownAt = intent === "history" ? item.knownAt : undefined;
      check(cfg.topics?.includes(topic), "topic denied");
      check(intent === "current" || cfg.allowTimeline, "timeline denied");
      const key = JSON.stringify([topic, intent, at, knownAt]);
      check(!seen.has(key), "duplicate scope");
      seen.add(key);
      const prior = completeGroup(recheck, ref => refs.get(ref)?.group) ?? null;
      return topicUse({ topic, intent, at, knownAt }, now, () => loadTopic(topic, at, knownAt, now), prior);
    }));
    const valid = v.withReadSnapshot(() => guards.every(g => g?.verify()));
    const end = Date.now();
    const verified = valid && guards.every(g => g?.timely(end));
    check(performance.now() < until, "session expired");
    return { task: cfg.task, verified };
  }

  type Delivery = { guard?: { verify(): boolean; timely(): boolean } };
  function execute(tool: string, args: unknown, accept: typeof retain, delivery: Delivery = {}) {
    // A later denial can invalidate earlier previews in this same response.
    // Only references in the final packet may evict existing session handles.
    const pending = new Map<string, Handle>();
    const denied = new Set<Scoped>();
    function attempt<T>(source: Scoped, action: () => T) {
      if (!denied.has(source)) return use(action, () => denied.add(source));
    }
    function issue(source: Scoped, evidence: Evidence) {
      const ref = randomUUID();
      pending.set(ref, { source, key: evidence.key, revision: evidence.revision });
      return { ref, format: source.format, source: source.source, timeMs: evidence.item.timeMs };
    }
    function publish({ ref }: { ref: string }) {
      accept(pending.get(ref)!, ref);
    }
    if (tool === "search_evidence") {
      const { query, limit = 10, mode, includeBlockTypes } = search.parse(args);
      const missing = new Set<Scoped>();
      function result(source: Scoped, e: Evidence, slice: { preview: string; offset: number; candidate?: string }) {
        check(e.item.op === "upsert");
        return { ...issue(source, e), ...slice, ...(includeBlockTypes ? {
          role: e.item.role, blockTypes: blockTypes(e.item, slice.offset, slice.preview.length),
        } : {}) };
      }
      let results: ReturnType<typeof result>[] = [];
      function current(source: Scoped, hit: Reference) {
        const e = attempt(source, () => source.reader.read(hit.key, hit.revision));
        if (denied.has(source)) {
          results = results.filter(row => pending.get(row.ref)!.source !== source);
        } else if (!e) missing.add(source);
        return e;
      }
      function finish() {
        results.forEach(publish);
        // An empty or fully hidden source must not signal its existence.
        const partial = results.some(row => missing.has(pending.get(row.ref)!.source));
        return partial ? { results, incomplete: true as const } : { results };
      }
      if (mode === "question") {
        const ordered = [...sources.values()];
        const readers = ordered.map(s => s.reader);
        const ranked = rankQuestion(query, ordered, (term, cap) =>
          searchReaders(readers, term, cap) ?? ordered.map(source =>
            attempt(source, () => source.reader.search(term, cap)) ?? []), current);
        if (!ranked) return { results, incomplete: true as const };
        for (const { source, e, term } of ranked.slice(0, limit)) {
          check(e.item.op === "upsert");
          results.push(result(source, e, literalPreview(e.item, term)));
        }
        return finish();
      }
      if (mode === "personal" || mode === "semantic") {
        const terms = searchTerms(query);
        const ordered = [...sources.values()];
        const readers = ordered.map(source => source.reader);
        // The reader checks the original length and normalizes the input itself.
        const windows = terms.map((term, i) => groupedUserWindows(readers, i === 0 ? query : term));
        const groups = ordered.map((source, index) => {
          const seen = new Set<string>();
          function collect() {
            const candidates = [];
            for (const pages of windows) {
              const hits = attempt(source, () => pages[index]!.next().value) ?? [];
              for (const hit of hits) {
                if (seen.has(hit.key)) continue;
                seen.add(hit.key);
                const e = current(source, hit);
                if (!e || e.item.op !== "upsert") continue;
                const quotes = suggest(source, e, mode === "semantic" ? "semantic" : false).filter(s => terms.some(t => matches(s.text, t)));
                const quote = quotes.find(q => q.update) ?? quotes[0];
                if (!quote) continue;
                const { block, start } = quote.evidence;
                const offset = quoteOffset(e.item, block, start);
                candidates.push({ hit, update: quote.update, withdrawal: quote.withdrawal, preview: quote.text, offset });
              }
            }
            return candidates;
          }
          return { source, candidates: collect(), collect };
        });
        for (let pass = 0; pass < 2; pass++) {
          if (pass) for (const group of groups) group.candidates = group.collect();
          // Prioritize possible changes, interleaving sources within each tier.
          // No timestamp, similarity score or role inferred from the source name
          // may decide which fact is currently valid.
          for (const update of [true, false]) {
            const queues = groups.map(g => g.candidates.filter(q => q.update === update));
            for (let i = 0; i < Math.max(0, ...queues.map(q => q.length)); i++) {
              for (const [j, { source }] of groups.entries()) {
                if (denied.has(source)) continue;
                const row = queues[j]![i];
                if (!row) continue;
                const { hit, preview, offset } = row;
                const e = current(source, hit);
                if (!e) continue;
                results.push(result(source, e, { preview, offset,
                  candidate: row.withdrawal ? "withdrawal" : update ? "correction" : "statement" }));
                if (results.length === limit) return finish();
              }
            }
          }
          // Only a global miss allows the older window. A denied source
          // cannot suppress another source's fallback. A stale hit still can.
          if (groups.some(g => !denied.has(g.source) && g.candidates.length)) break;
        }
        return finish();
      }
      const ordered = [...sources.values()];
      const lists = searchReaders(ordered.map(s => s.reader), query, limit);
      const groups = ordered.map((source, i) => ({ source,
        matches: lists?.[i] ?? attempt(source, () => source.reader.search(query, limit)) ?? [] }));
      const term = normalize(query).trim();
      // Round robin to keep one prolific source from consuming the whole budget.
      for (let n = 0; n < limit; n++) {
        for (const { source, matches } of groups) {
          const hit = matches[n];
          if (!hit || denied.has(source)) continue;
          const e = current(source, hit);
          if (!e) continue;
          check(e.item.op === "upsert");
          results.push(result(source, e, literalPreview(e.item, term)));
          if (results.length === limit) return finish();
        }
      }
      return finish();
    }
    if (tool === "read_evidence") {
      const { ref, offset = 0, length, includeBlockTypes } = read.parse(args);
      const hit = refs.get(ref);
      check(hit, "unavailable reference");
      const e = use(() => hit.source.reader.read(hit.key, hit.revision));
      check(e && e.item.op === "upsert", "unavailable reference");
      const text = body(e);
      check(offset <= text.length, "invalid offset");
      // Default pages own the end boundary. Explicit slices keep exact UTF-16 coordinates.
      let end = Math.min(offset + (length ?? 2048), text.length);
      if (length === undefined && splitsPair(text, end)) end--;
      return { ref, format: hit.source.format, source: hit.source.source,
        locator: e.item.locator, timeMs: e.item.timeMs, kind: e.item.kind, role: e.item.role,
        text: text.slice(offset, end), next: end === text.length ? null : end,
        ...(includeBlockTypes ? { blockTypes: blockTypes(e.item, offset, end - offset) } : {}) };
    }
    check(tool === "get_context", "unknown tool");
    const { budget = 4096, topic, at, knownAt, intent, recheck } = context.parse(args);
    check(!intent || topic, "topic required");
    check(!recheck || intent, "intent required");
    const timeline = at !== undefined || knownAt !== undefined;
    check(!timeline || (topic && cfg.allowTimeline), "timeline denied");
    if (topic) {
      check(cfg.topics?.includes(topic), "topic denied");
      const now = intent ? Date.now() : observation?.now;
      const load = () => loadTopic(topic, at, knownAt, now);
      const unknown = { task: cfg.task, topic, status: "unknown" as const, entries: [], incomplete: true };
      const abstain = { ...unknown, intent, use: "abstain" as const };
      const prior = recheck ? completeGroup(recheck, ref => refs.get(ref)?.group) ?? null : undefined;
      const usage = intent && topicUse({ intent, topic, at, knownAt }, now!, load, prior);
      if (intent && !usage) return abstain;
      const state = usage?.state ?? load().state;
      const entries = state.entries.map(({ anchor, evidence, quote, validFrom, until, known, kind }) => {
        const { item } = evidence;
        check(item.op === "upsert");
        const whole = quote.length === item.blocks.reduce((n, b) => n + b.text.length, 0);
        const ref = issue(sources.get(label(anchor))!, evidence);
        return { quote, kind, validFrom, until, known, evidence: {
          ...ref, ...(whole ? {} : { offset: quoteOffset(item, anchor.block, anchor.start) }),
        } };
      });
      const packet = { task: cfg.task, topic, status: state.status, entries, incomplete: state.status === "unknown",
        ...(usage ? { intent, use: state.status === "confirmed" ? "cite" as const : "conflict" as const } : {}) };
      if (usage) {
        if (JSON.stringify(packet).length > budget) return abstain;
        delivery.guard = usage;
        pending.forEach((handle, ref) => accept({ ...handle, group: usage.group }, ref));
        return packet;
      }
      const fits = JSON.stringify(packet).length <= budget;
      if (observation) observation.topics[fits ? state.status : "overBudget"]++;
      if (fits) pending.forEach(accept);
      return fits ? packet : unknown;
    }
    type DecisionEntry = Omit<z.infer<typeof decision>, "evidence"> & { evidence: ReturnType<typeof issue>[] };
    type Decisions = { task: string; entries: DecisionEntry[]; incomplete: boolean };
    const result: Decisions = { task: cfg.task, entries: [], incomplete: false };
    const candidates = [];
    let ownerDenied = false;
    for (const id of decisionIds) {
      const row = use(() => decisions?.read(decisionKey(owner, id)), () => { ownerDenied = true; });
      if (ownerDenied) return { task: cfg.task, entries: [], incomplete: true };
      if (!row) { candidates.push(undefined); continue; }
      const d = decision.parse(JSON.parse(body(row)));
      const evidence = [];
      for (const ref of d.evidence) {
        observation?.cite?.(ref);
        const source = sources.get(label(ref));
        if (!source) continue;
        const e = attempt(source, () => source.reader.read(ref.key, ref.revision));
        if (e) evidence.push(issue(source, e));
      }
      if (d.id !== id || evidence.length !== d.evidence.length) { candidates.push(undefined); continue; }
      candidates.push({ id, status: d.status, summary: d.summary, evidence });
    }
    // Preserve the order of omissions: even the serialized boolean counts toward the budget.
    for (const entry of candidates) {
      if (!entry || entry.evidence.some(e => denied.has(pending.get(e.ref)!.source))) {
        result.incomplete = true;
        continue;
      }
      result.entries.push(entry);
      if (JSON.stringify(result).length > budget) {
        result.entries.pop();
        result.incomplete = true;
        if (observation) observation.decisions.overBudget++;
      } else {
        if (observation) observation.decisions[entry.status]++;
        entry.evidence.forEach(publish);
      }
    }
    return result;
  }
  return function call(tool: string, args: unknown) {
    check(performance.now() < until, "session expired");
    if (tool === "get_context" && args && typeof args === "object" && "verifyBundle" in args) {
      return verifyAll(z.strictObject({ verifyBundle }).parse(args).verifyBundle);
    }
    // A single evidence read already has its own grant transaction. Search
    // must keep its hit lists, fallback windows and previews on one view.
    if (tool !== "get_context" && tool !== "search_evidence") return execute(tool, args, retain);
    // A failed COMMIT must not publish refs or displace older ones.
    const selected = new Map<string, Handle>();
    const delivery: Delivery = {};
    const packet = v.withReadSnapshot(() => execute(tool, args,
      (handle, ref) => selected.set(ref, handle), delivery));
    if ("topic" in packet && "intent" in packet) {
      const { guard } = delivery;
      const valid = !guard || (v.withReadSnapshot(guard.verify) && guard.timely());
      check(performance.now() < until, "session expired");
      if (!valid) return { task: cfg.task, topic: packet.topic, status: "unknown" as const,
        entries: [], incomplete: true, intent: packet.intent, use: "abstain" as const };
    }
    if (tool === "search_evidence") check(performance.now() < until, "session expired");
    selected.forEach(retain);
    return packet;
  };
}
