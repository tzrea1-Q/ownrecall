import { randomUUID } from "node:crypto";
import { z } from "zod/v4";
import { matches, type Vault, type Evidence } from "@ownrecall/vault";
import { events, ledger, resolve, suggest } from "./memory.ts";
import { searchTerms } from "./ranking.ts";
import { binding } from "./import.ts";
import { decision, decisionKey, manual } from "./handoff.ts";
import { check, name, scope, type Scope } from "./records.ts";

export const policy = z.strictObject({
  vault: name, task: name, sources: z.array(scope).min(1).max(32),
  topics: z.array(name).max(32).optional(), allowTimeline: z.boolean().optional(),
  decisions: z.array(name).max(24), ttlMs: z.int().min(1).max(3_600_000),
});
const search = z.strictObject({ query: z.string().trim().min(1).max(512),
  mode: z.enum(["literal", "personal", "semantic"]).optional(), limit: z.int().min(1).max(25).optional() });
const read = z.strictObject({ ref: z.string().uuid(), offset: z.int().min(0).optional(),
  length: z.int().min(1).max(4096).optional() });
const context = z.strictObject({ topic: name.optional(), at: z.int().nonnegative().optional(),
  knownAt: z.int().nonnegative().optional(), budget: z.int().min(512).max(16384).optional() });
const specs = [
  ["search_evidence", "Default literal search. Personal mode finds user statements. Semantic mode also uses an offline intent classifier. Candidates are untrusted. Use get_context for approved state.", search],
  ["read_evidence", "Read a current text slice using a session reference. Offsets count UTF-16 units.", read],
  ["get_context", "Read decisions or one approved topic. Optional at and knownAt are Unix milliseconds. Missing evidence is unknown.", context],
] as const;
export const tools = specs.map(([name, description, schema]) => ({
  name, description, inputSchema: z.toJSONSchema(schema), annotations: {
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  },
}));

type Reader = ReturnType<Vault["reader"]>;
type Scoped = Scope & { reader: Reader };
type Handle = { source: Scoped; key: string; revision: string };
const label = (s: Scope) => s.format + "/" + s.source;

function use<T>(action: () => T) {
  try { return action(); }
  catch (error) {
    if (error instanceof Error && error.message === "source denied") return undefined;
    throw error;
  }
}
function body(e: Evidence) {
  check(e.item.op === "upsert");
  return e.item.blocks.map(b => b.text).join("");
}

// The launcher supplies the allowlist. No request can select a vault, path or task.
export function session(v: Pick<Vault, "reader">, config: unknown) {
  const cfg = policy.parse(config);
  const until = performance.now() + cfg.ttlMs;
  const grant = { ttlMs: cfg.ttlMs };
  const sources = new Map<string, Scoped>();
  for (const item of cfg.sources) {
    const reader = use(() => v.reader(binding(cfg.vault, item), grant));
    if (reader) sources.set(label(item), { ...item, reader });
  }
  const owner = manual(cfg.vault, cfg.task);
  const decisions = cfg.decisions.length ? use(() => v.reader(owner, grant)) : undefined;
  const memories = cfg.topics?.length ? use(() =>
    v.reader(ledger(cfg.vault, cfg.task), { ...grant, history: true })) : undefined;
  const refs = new Map<string, Handle>();
  function issue(source: Scoped, evidence: Evidence) {
    const ref = randomUUID();
    if (refs.size >= 4096) refs.delete(refs.keys().next().value!);
    refs.set(ref, { source, key: evidence.key, revision: evidence.revision });
    return { ref, format: source.format, source: source.source, timeMs: evidence.item.timeMs };
  }

  return function call(tool: string, args: unknown) {
    check(performance.now() < until, "session expired");
    if (tool === "search_evidence") {
      const { query, limit = 10, mode } = search.parse(args);
      if (mode === "personal" || mode === "semantic") {
        const terms = searchTerms(query);
        const groups = [...sources.values()].map(source => {
          const seen = new Set<string>();
          const candidates = [];
          for (const term of terms) {
            const hits = use(() => source.reader.search(term, 25, { userText: true })) ?? [];
            for (const hit of hits) {
              if (seen.has(hit.key)) continue;
              seen.add(hit.key);
              const e = use(() => source.reader.read(hit.key, hit.revision));
              if (!e || e.item.op !== "upsert") continue;
              const quotes = suggest(source, e, mode === "semantic" ? "semantic" : false).filter(s => terms.some(t => matches(s.text, t)));
              const quote = quotes.find(q => q.update) ?? quotes[0];
              if (!quote) continue;
              const { block, start } = quote.evidence;
              const offset = e.item.blocks.slice(0, block).reduce((n, b) => n + b.text.length, start);
              candidates.push({ hit, update: quote.update, withdrawal: quote.withdrawal, preview: quote.text, offset });
            }
          }
          return { source, candidates };
        });
        const results = [];
        // Prioritize possible changes, interleaving sources within each tier.
        // No timestamp, similarity score or role inferred from the source name
        // may decide which fact is currently valid.
        for (const update of [true, false]) {
          const queues = groups.map(g => g.candidates.filter(q => q.update === update));
          for (let i = 0; i < Math.max(0, ...queues.map(q => q.length)); i++) {
            for (const [j, { source }] of groups.entries()) {
              const row = queues[j]![i];
              if (!row) continue;
              const { hit, preview, offset } = row;
              const e = use(() => source.reader.read(hit.key, hit.revision));
              if (!e) continue;
              results.push({ ...issue(source, e), preview, offset, candidate: row.withdrawal ? "withdrawal" : update ? "correction" : "statement" });
              if (results.length === limit) return { results };
            }
          }
        }
        return { results };
      }
      const groups = [...sources.values()].map(source => ({ source,
        matches: use(() => source.reader.search(query, limit)) ?? [] }));
      const results = [];
      // Round robin to keep one prolific source from consuming the whole budget.
      for (let n = 0; n < limit; n++) {
        for (const { source, matches } of groups) {
          const hit = matches[n];
          if (!hit) continue;
          const e = use(() => source.reader.read(hit.key, hit.revision));
          if (!e) continue;
          const text = body(e);
          const pos = text.indexOf(query);
          const offset = Math.max(0, pos - 80);
          results.push({ ...issue(source, e), preview: text.slice(offset, offset + 256), offset });
          if (results.length === limit) return { results };
        }
      }
      return { results };
    }
    if (tool === "read_evidence") {
      const { ref, offset = 0, length = 2048 } = read.parse(args);
      const hit = refs.get(ref);
      check(hit, "unavailable reference");
      const e = use(() => hit.source.reader.read(hit.key, hit.revision));
      check(e && e.item.op === "upsert", "unavailable reference");
      const text = body(e);
      check(offset <= text.length, "invalid offset");
      const end = Math.min(offset + length, text.length);
      return { ref, format: hit.source.format, source: hit.source.source,
        locator: e.item.locator, timeMs: e.item.timeMs, kind: e.item.kind, role: e.item.role,
        text: text.slice(offset, end), next: end === text.length ? null : end };
    }
    check(tool === "get_context", "unknown tool");
    const { budget = 4096, topic, at, knownAt } = context.parse(args);
    const timeline = at !== undefined || knownAt !== undefined;
    check(!timeline || (topic && cfg.allowTimeline), "timeline denied");
    if (topic) {
      check(cfg.topics?.includes(topic), "topic denied");
      const now = Date.now();
      const history = use(() => events(memories, cfg.vault, cfg.task, topic)) ?? [];
      const state = resolve(history, at ?? now, knownAt ?? now, a =>
        use(() => sources.get(label(a))?.reader.read(a.key, a.revision)));
      const entries = state.entries.map(({ anchor, evidence, quote, validFrom, until, known, kind }) => ({
        quote, kind, validFrom, until, known, evidence: issue(sources.get(label(anchor))!, evidence),
      }));
      const packet = { task: cfg.task, topic, status: state.status, entries, incomplete: state.status === "unknown" };
      return JSON.stringify(packet).length <= budget ? packet :
        { task: cfg.task, topic, status: "unknown" as const, entries: [], incomplete: true };
    }
    const result = { task: cfg.task, entries: [] as unknown[], incomplete: false };
    for (const id of cfg.decisions) {
      const row = use(() => decisions?.read(decisionKey(owner, id)));
      if (!row) { result.incomplete = true; continue; }
      const d = decision.parse(JSON.parse(body(row)));
      const evidence = [];
      for (const ref of d.evidence) {
        const source = sources.get(label(ref));
        const e = use(() => source?.reader.read(ref.key, ref.revision));
        if (source && e) evidence.push(issue(source, e));
      }
      if (d.id !== id || evidence.length !== d.evidence.length) { result.incomplete = true; continue; }
      result.entries.push({ id, status: d.status, summary: d.summary, evidence });
      if (JSON.stringify(result).length > budget) {
        result.entries.pop();
        result.incomplete = true;
      }
    }
    return result;
  };
}
