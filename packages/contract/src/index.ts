import { createHash } from "node:crypto";
import { Batch, Plan, type Binding, type Item, type Receipt } from "./schema.ts";

export * from "./schema.ts";

// Input objects are reconstructed in schema order by strict parsing before hashing.
function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function origin(binding: Binding, item: Pick<Item, "stream" | "nativeId">): string {
  const { vault, provider, account, device, profile, channel } = binding;
  return hash([vault, provider, account, device, profile, channel, item.stream, item.nativeId]);
}

function ensure(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(reason);
}

export function parsePlan(input: unknown): Plan {
  const parsed = Plan.safeParse(input);
  ensure(parsed.success, "invalid plan");
  const { format, cursorUnit, unsupported } = parsed.data.manifest;
  const unit = format === "mock-page" ? "pages" :
    format === "jsonl" || format === "zstd-jsonl" ? "bytes" : "rows";
  ensure(cursorUnit === unit, "wrong cursor unit");
  ensure(new Set(unsupported).size === unsupported.length, "duplicate manifest field");
  return parsed.data;
}

export function validateBatch(planInput: Plan, input: unknown): Batch {
  const plan = parsePlan(planInput);
  const parsed = Batch.safeParse(input);
  ensure(parsed.success, "invalid batch");
  const batch = parsed.data;
  ensure(hash(batch.binding) === hash(plan.binding) && batch.scan === plan.scan &&
    batch.policyEpoch === plan.policyEpoch, "scope mismatch");
  const { items, losses, seen, state, from, next } = batch;
  const skipped = losses.filter(l => l.action === "skip");
  const retries = losses.filter(l => l.action === "retry");
  ensure(seen === items.length + skipped.length, "unaccounted input");
  ensure((state === "incomplete") === (retries.length > 0), "inconsistent retry");
  ensure(next >= from && (next > from || (seen === 0 && state !== "more")), "invalid advance");
  if (plan.manifest.cursorUnit === "rows") ensure(next - from === seen, "row gap");
  const emitted = new Set(items.map(x => x.locator));
  const positions = new Set([...emitted, ...skipped.map(x => x.locator)]);
  ensure(positions.size === seen, "duplicate position");
  for (const loss of losses) {
    if (loss.action === "omit") ensure(emitted.has(loss.locator) && loss.field, "unbound omission");
    if (loss.action === "retry") ensure(!positions.has(loss.locator), "consumed retry");
    if (loss.code === "partial-tail" || loss.code === "denied" || loss.code === "rate-limit") {
      ensure(loss.action === "retry", "cannot skip blocked input");
    }
  }
  for (const item of items) {
    if (item.op === "delete") {
      ensure(plan.manifest.deletion === "explicit", "undeclared deletion");
    } else if (item.kind === "root") {
      ensure(item.parentId === null && item.blocks.length === 0, "invalid root");
    } else if (!item.blocks.length) {
      ensure(losses.some(l => l.locator === item.locator && l.action === "omit" &&
        l.field === "content"), "silent content loss");
    }
  }
  return batch;
}

// Both the offline harness and a durable host issue this receipt after validation.
export function batchReceipt(plan: Plan, batch: Batch): Receipt {
  return Object.freeze({
    key: hash([plan, batch.from]), digest: hash(batch), next: batch.next, state: batch.state,
  });
}

// One scan only. Incomplete scans resume under a fresh scan ID at the last verified
// boundary. The caller must independently verify that the input prefix is unchanged.
export class ReplaySession {
  readonly #plan: Plan;
  #cursor: number;
  #closed = false;
  #receipts = new Map<number, Receipt>();
  #revisions = new Set<string>();
  #consumed = new Set<string>();
  #parents = new Map<string, string | null>();

  constructor(input: unknown, start = 0) {
    this.#plan = parsePlan(input);
    ensure(Number.isSafeInteger(start) && start >= 0, "invalid checkpoint");
    this.#cursor = start;
  }

  get checkpoint(): number { return this.#cursor; }

  accept(input: unknown, currentEpoch: number): Receipt {
    const plan = this.#plan;
    ensure(currentEpoch === plan.policyEpoch, "revoked");
    const batch = validateBatch(plan, input);
    const receipt = batchReceipt(plan, batch);
    const old = this.#receipts.get(batch.from);
    if (old) {
      ensure(old.digest === receipt.digest, "conflicting replay");
      return old;
    }
    ensure(!this.#closed && batch.from === this.#cursor, "unexpected cursor");

    // Stage only the current batch. No mutations become visible on any failed check.
    const revisions = new Set<string>();
    const parents = new Map<string, string | null>();
    for (const item of batch.items) {
      const key = origin(plan.binding, item);
      const version = hash([key, item.revision]);
      ensure(!this.#revisions.has(version) && !revisions.has(version), "duplicate revision");
      revisions.add(version);
      if (item.op === "delete") continue;
      const parent = item.parentId === null ? null :
        origin(plan.binding, { stream: item.stream, nativeId: item.parentId });
      const previous = parents.get(key) ?? this.#parents.get(key);
      if (parents.has(key) || this.#parents.has(key)) {
        ensure((previous ?? null) === parent, "changed parent");
      }
      parents.set(key, parent);
    }
    const consumed = [...batch.items, ...batch.losses.filter(l => l.action === "skip")];
    for (const { locator } of consumed) {
      ensure(!this.#consumed.has(locator), "reused locator");
    }
    // A parent may appear later within this batch, never in a future batch.
    const verified = new Set<string>();
    for (const node of parents.keys()) {
      const path = new Set<string>();
      let current: string | null = node;
      while (current !== null && !verified.has(current) && !this.#parents.has(current)) {
        ensure(!path.has(current), "parent cycle");
        path.add(current);
        ensure(parents.has(current), "missing parent");
        current = parents.get(current)!;
      }
      for (const id of path) verified.add(id);
    }
    for (const { locator } of consumed) this.#consumed.add(locator);
    for (const v of revisions) this.#revisions.add(v);
    for (const [k, v] of parents) this.#parents.set(k, v);
    this.#receipts.set(batch.from, receipt);
    this.#cursor = receipt.next;
    this.#closed = batch.state !== "more";
    return receipt;
  }
}
