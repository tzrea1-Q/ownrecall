import { handoffClock, type resolve } from "./memory.ts";
import { check, hash } from "./records.ts";

type State = ReturnType<typeof resolve>;
type Intent = "current" | "history";
type Request = { intent: Intent; topic: string; at: number | undefined; knownAt: number | undefined };

// Shared by the handles of exactly one issued response. A reference may
// still read its source long after its approval has been superseded.
export type TopicGroup = { size: number; identity: string };

function identity(request: Request, state: State) {
  // Include the assertion IDs even when the same quote is approved twice.
  // Retain no quotes, raw ledger history or public stable identifiers.
  // The single-topic and bundle parsers need not enumerate keys in the same order.
  const { intent, topic, at, knownAt } = request;
  return hash(JSON.stringify([{ intent, topic, at, knownAt }, state.status, state.entries.map(e =>
    [e.id, e.known, e.validFrom, e.until, e.kind, e.anchor])]));
}

export function completeGroup(refs: string[], lookup: (ref: string) => TopicGroup | undefined) {
  const group = lookup(refs[0]!);
  if (group && refs.length === group.size && new Set(refs).size === refs.length &&
      refs.every(ref => lookup(ref) === group)) return group;
}

export function topicUse(request: Request, now: number, load: () => {
    history: Parameters<typeof handoffClock>[0]; state: State;
  }, prior?: TopicGroup | null) {
  const { intent, at, knownAt } = request;
  check(Number.isSafeInteger(now) && now >= 0, "invalid clock");
  check(intent === "current" ? at === undefined && knownAt === undefined :
    at !== undefined && knownAt !== undefined && at <= now && knownAt <= now, "invalid topic time");
  if (prior === null) return;
  const { state } = load();
  if (state.status === "unknown") return;
  const group = { size: state.entries.length, identity: identity(request, state) };
  if (prior && prior.identity !== group.identity) return;
  let stable: ReturnType<typeof handoffClock> | undefined;
  return {
    group, state,
    // Called under a second read snapshot, after the first has committed.
    // Re-resolve via the original grants. A changed active set invalidates
    // the entire response, even when a surviving citation is still readable.
    verify() {
      const fresh = load();
      // A scheduled replacement may have been added between the snapshots.
      if (intent === "current") stable = handoffClock(fresh.history);
      return identity(request, fresh.state) === group.identity;
    },
    timely(end = Date.now()) {
      return Number.isSafeInteger(end) && end >= now && (!stable || stable(now, end));
    },
  };
}
