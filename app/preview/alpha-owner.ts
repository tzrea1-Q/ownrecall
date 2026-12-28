import { z } from "zod/v4";
import { matches, normalize, type Vault } from "@ownrecall/vault";
import { binding, review } from "./import.ts";
import { events, ledger, ownerFind, pin, remember, resolve, reviewRecord, type Proposal } from "./memory.ts";
import { check, name, type Scope } from "./records.ts";
import { claudeMarkup, fencedBlocks } from "./fragments.ts";

// A new, private directory per project. Never derive scope from cwd or filenames.
export const vaultId = "local-alpha";
export const task = "project";
export const memory = ledger(vaultId, task);
const formats = z.enum(["codex", "claude-code", "markdown"]);
const kinds = z.enum(["decision", "preference", "fact", "experience"]);
export function kindName(input: string | undefined) {
  const parsed = kinds.safeParse(input);
  check(parsed.success, "invalid kind");
  return parsed.data;
}
type Kind = z.infer<typeof kinds>;
type View = Pick<Vault, "reader" | "snapshotStatus">;

export function sourceScope(alias: string) {
  const parts = alias.split("/");
  const format = formats.safeParse(parts[0]);
  const source = name.safeParse(parts[1]);
  check(parts.length === 2 && format.success && source.success, "invalid scope");
  return { format: format.data, source: source.data };
}

export function inventory(v: Vault) {
  const { sources, topics } = v.ownerInventory(memory);
  return {
    sources: sources.filter(s => s.binding.channel === "offline").map(({ binding: b, ...rest }) =>
      ({ scope: b.provider + "/" + b.profile, ...rest })),
    topics: topics.map(t => ({ ...t, remaining: v.memoryHistoryLimit - t.events })),
  };
}

export function ingest(v: Vault, s: Scope, bytes: Buffer, token?: string) {
  // A missing row is not a deletion in the general importer. Keep each
  // conversation snapshot immutable here so an old omitted row cannot survive
  // a purported file replacement. Markdown is exactly one revisioned document.
  // For Markdown, review re-prepares and checks the token under the current
  // stamp. Do not parse the same document a second time before that check.
  const document = s.format === "markdown";
  const preview = review(v, vaultId, s, bytes, document ? token : undefined);
  if (!document) {
    check(preview.duplicate || !v.snapshotStatus(binding(vaultId, s)), "new alias required");
    if (token !== undefined) review(v, vaultId, s, bytes, token);
  }
  const { scan: _scan, token: approval, ...counts } = preview;
  return { scope: s.format + "/" + s.source, ...counts, applied: token !== undefined,
    ...(token === undefined ? { token: approval } : {}) };
}

function historyFor(v: View, topic: string) {
  const reader = v.snapshotStatus(memory) && v.reader(memory, { history: true });
  return events(reader, vaultId, task, name.parse(topic));
}

export function current(v: View, topic: string, now = Date.now()) {
  const history = historyFor(v, topic);
  return { history, state: resolve(history, undefined, undefined, ownerFind(v, vaultId), now) };
}

// Do not return quotes observed before a concurrent import, correction or revocation.
// The write path independently checks the approval under the write lock.
function stableRead<T>(v: Vault, read: () => T) {
  const snapshot = v.withReadSnapshot(() => ({ stamp: v.stamp(), result: read() }));
  check(snapshot.stamp === v.stamp(), "stale preview");
  return snapshot.result;
}

function simpleAssertions(history: ReturnType<typeof historyFor>, now: number) {
  if (!history.every(e => e.known <= now && e.value.validFrom <= now &&
    (e.value.action !== "assert" || e.value.until === null))) return;
  const retired = new Set(history.flatMap(e => e.value.replaces));
  return history.filter(e => e.value.action === "assert" && !retired.has(e.id));
}

type Claim = Extract<Proposal, { action: "assert" }>;
// Explain only to the local owner. An MCP consumer gets the same stop
// response for unavailable, superseded, and never-approved state.
export function recall(v: Vault, topic: string) {
  return stableRead(v, () => {
    const now = Date.now();
    const { state, history } = current(v, topic, now);
    const entries = state.entries.map(({ evidence, ...e }) => ({ ...e, locator: evidence.item.locator }));
    if (state.status !== "unknown") return { status: state.status, entries };
    const active = simpleAssertions(history, now);
    let reason = "needs_review";
    if (!history.length) reason = "not_recorded";
    else if (active) {
      if (!active.length) reason = "withdrawn";
      if (active.length === 1) {
        const a = active[0]!.value.evidence!;
        try {
          const src = binding(vaultId, { format: a.format, source: a.source });
          if (v.snapshotStatus(src) && !v.reader(src).read(a.key, a.revision)) reason = "source_changed";
        } catch (error) {
          if (!(error instanceof Error) || error.message !== "source denied") throw error;
          reason = "source_disabled";
        }
      }
    }
    return { status: state.status, entries, reason };
  });
}

type Candidate = { evidence: Claim["evidence"]; text: string; locator: string; role: string };

function find(v: Vault, scope: Scope, query: string) {
  const term = normalize(query).trim();
  check(term.length > 0 && query.length <= 512 && !/[\0\r\n]/.test(query), "invalid query");
  const reader = v.reader(binding(vaultId, scope));
  const document = scope.format === "markdown";
  const refs = reader.search(query, 25, { userText: !document });
  const rows: Candidate[] = [];
  for (const ref of refs) {
    const e = reader.read(ref.key, ref.revision);
    check(e && e.item.op === "upsert", "unavailable evidence");
    const { role, locator, blocks } = e.item;
    const fenced = fencedBlocks(blocks);
    // A role is only a hint. Withhold obvious injected envelopes rather than
    // proposing their contents as an owner's own words.
    if (!document && /^\s*(?:#\s*AGENTS\.md instructions\b|\[T3 Code:)/im.test(blocks.map(b => b.text).join(""))) continue;
    if (document) {
      for (const [index, block] of blocks.entries()) {
        if (block.type !== "text") continue;
        for (const match of block.text.matchAll(/[^\r\n]+/gu)) {
          // Do not present the suffix or prefix of a chunk-split line as a full line.
          if ((match.index === 0 && index > 0 && !/[\r\n]$/.test(blocks[index - 1]!.text)) ||
              (match.index + match[0].length === block.text.length && index + 1 < blocks.length &&
                !/^[\r\n]/.test(blocks[index + 1]!.text))) continue;
          const text = match[0].trim();
          if (!text || text.length > 512 || !matches(text, term)) continue;
          const start = match.index + match[0].indexOf(text);
          rows.push({ evidence: pin(scope, e, index, start, start + text.length), text, locator, role });
          if (rows.length === 10) return rows;
        }
      }
    } else {
      // Keep the existing speaker, nested quotation and code checks. A keyword
      // merely locates candidates. Only the owner can assign a kind and approve.
      const envelope = scope.format === "codex" ? claudeMarkup(blocks) : undefined;
      for (const c of reviewRecord(scope, e, true, term, undefined, { first: 1, last: 16 }).suggestions) {
        const { block, start, end } = c.evidence;
        if (c.sourceUncertain || fenced.has(block) || envelope?.(block, start, end)) continue;
        // A storage boundary can cut off a negation or a qualification.
        // The candidate offsets already exclude leading and trailing spaces.
        const text = blocks[block]!.text;
        if (block > 0 && /^[^\S\r\n]*$/u.test(text.slice(0, start)) &&
          !/[。！？!?\r\n]$/u.test(blocks[block - 1]!.text)) continue;
        if (block + 1 < blocks.length && /^[^\S\r\n]*$/u.test(text.slice(end)) &&
          !/[。！？!?]$/u.test(c.text) && !/^[\r\n]/u.test(blocks[block + 1]!.text)) continue;
        rows.push({ evidence: c.evidence, text: c.text, locator, role });
        if (rows.length === 10) return rows;
      }
    }
  }
  return rows;
}

export type Change = { action: "withdraw" } |
  { action: "remember" | "correct"; source: Scope; kind: Kind; query: string };

export function change(v: Vault, topic: string, request: Change, approval?: string) {
  const now = Date.now();
  const validFrom = approval === undefined ? now : Number(approval.split(".")[0]);
  check(Number.isSafeInteger(validFrom) && validFrom <= now && now - validFrom <= 900_000, "stale preview");
  const plan = stableRead(v, () => {
    const { state, history } = current(v, topic, now);
    // The simple editor owns one untimed assertion. Advanced schedules and
    // simultaneous assertions need the existing full owner review workflow.
    const active = simpleAssertions(history, now);
    check(active && active.length <= 1, "advanced history");
    if (request.action === "remember") check(!active.length, "use correct");
    else check(active.length === 1, "nothing to replace");
    const replaces = active.map(e => e.id);
    const remaining = v.memoryHistoryLimit - history.length;
    check(remaining > 0, "history limit");
    check(remaining > 1 || request.action === "withdraw", "reserved withdrawal");
    const proposals: { row?: Candidate; value: Proposal }[] = request.action === "withdraw"
      ? [{ value: { action: "withdraw", topic, validFrom, replaces } }]
      : find(v, request.source, request.query).map(row => ({ row, value: {
          action: "assert", topic, validFrom, replaces, kind: request.kind, until: null, evidence: row.evidence,
        } }));
    const choices = proposals.map(({ row, value }) => {
      const { token } = remember(v, vaultId, task, value);
      return { row, value, token, selection: validFrom + "." + token };
    });
    return { choices, previous: state.entries[0]?.quote, previousStatus: state.status, remaining };
  });
  if (approval !== undefined) {
    const choice = plan.choices.find(c => c.selection === approval);
    check(choice, "stale preview");
    // remember compares its token and the live stamp again under the write lock.
    remember(v, vaultId, task, choice.value, choice.token);
  }
  return { topic, action: request.action, applied: approval !== undefined,
    remaining: plan.remaining - (approval === undefined ? 0 : 1),
    ...(approval === undefined && request.action !== "withdraw" ? {
      search: { maxRecords: 25, maxChoices: 10, complete: false,
        result: plan.choices.length ? "review_required" : "no_eligible_match_in_window" },
    } : {}),
    ...(approval === undefined ? { previous: plan.previous, previousStatus: plan.previousStatus } : {}),
    candidates: approval !== undefined ? [] : plan.choices.map(({ row, selection, value }) => ({
      ...(row ? { quote: row.text, role: row.role, locator: row.locator, block: row.evidence.block,
        start: row.evidence.start, end: row.evidence.end, revision: row.evidence.revision,
        scope: row.evidence.format + "/" + row.evidence.source } : {}),
      ...(value.action === "assert" ? { kind: value.kind } : {}), token: selection,
    })) };
}
