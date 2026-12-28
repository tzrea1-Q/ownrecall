import { createHmac } from "node:crypto";
import {
  Binding, batchReceipt, origin, parsePlan, validateBatch, type Batch, type Item, type Plan, type Receipt,
} from "@ownrecall/contract";
import { Db, type Source, type Meta, sha, requireThat } from "./database.ts";
import { appendSegment, checkHistory, ownerMemory } from "./segments.ts";
import { itemDigest, partWriter, maxBlock } from "./blocks.ts";

export type Options = {
  generation: number;
  expectedHeads?: ReadonlyMap<string, string>;
  originals?: ReadonlyMap<string, Uint8Array>;
  // Only the trusted reader may supply SHA-256 values computed over source bytes.
  prefix?: { before: string; after: string };
};
type Scan = { id: number; name: string; generation: number; plan: string; cursor: number; prefix: string | null; state: string };
type Existing = { id: number; head: number | null; parent: number | null };
type Entry = { item: Item; key: string; parent: string | null; original?: Buffer };

export function bindingKey(meta: Pick<Meta, "vault">, input: Binding) {
  const parsed = Binding.safeParse(input);
  requireThat(parsed.success && parsed.data.vault === meta.vault, "invalid binding");
  return JSON.stringify(parsed.data);
}

export function source(db: Db, binding: Binding, epoch?: number): Source {
  const row = db.one<Source>("SELECT * FROM sources WHERE binding=?", bindingKey(db.meta(), binding));
  requireThat(row?.enabled && (epoch === undefined || row.epoch === epoch), "source denied");
  return row;
}

// Internal only. The caller reads the row under its writer lock and must
// rotate the vault stamp before committing the transaction.
export function updateAccess(db: Db, row: Source, enabled: boolean) {
  requireThat(db.sql.isTransaction, "transaction required");
  let increment = 1;
  if (ownerMemory(JSON.parse(row.binding))) {
    // Never prevent revocation. A damaged ledger stays disabled at its
    // current epoch so reauthorization cannot obscure a known gap.
    try { checkHistory(db, row); }
    catch (error) {
      if (enabled) throw error;
      increment = 0;
    }
  }
  const result = db.one<{ epoch: number }>(
    "UPDATE sources SET epoch=epoch+?,enabled=? WHERE id=? RETURNING epoch", increment, +enabled, row.id)!;
  return result.epoch;
}

export function mark(secret: Uint8Array, key: Buffer): Buffer {
  return createHmac("sha256", secret).update(key).digest();
}

function prepare(plan: Plan, batch: Batch, options: Options, pending: Set<string> | undefined) {
  let bytes = 0;
  const entries: Entry[] = [];
  const hashes: [string, string][] = [];
  for (const item of batch.items) {
    requireThat([item.nativeId, item.stream, item.revision].every(id => !/\p{Surrogate}/u.test(id)),
      "invalid identifier encoding");
    const key = origin(plan.binding, item);
    const parent = item.op === "upsert" && item.parentId !== null ?
      origin(plan.binding, { stream: item.stream, nativeId: item.parentId }) : null;
    const data = options.originals?.get(item.locator);
    bytes += Buffer.byteLength(JSON.stringify(item)) + (data?.byteLength ?? 0);
    requireThat(bytes <= 32 * 1024 * 1024, "batch too large");
    if (data !== undefined) {
      requireThat(item.op === "upsert" && data instanceof Uint8Array && data.byteLength <= maxBlock,
        "invalid original");
      const original = Buffer.from(data);
      hashes.push([item.locator, sha(original).toString("hex")]);
      entries.push({ item, key, parent, original });
      requireThat(pending?.delete(item.locator), "duplicate scan record");
    } else entries.push({ item, key, parent });
  }
  return { entries, extra: sha(JSON.stringify([hashes, options.prefix?.before, options.prefix?.after])) };
}

export function preview(inputPlan: unknown, input: unknown) {
  const plan = parsePlan(inputPlan);
  const batch = validateBatch(plan, input);
  return {
    format: plan.manifest.format, fidelity: plan.manifest.fidelity,
    unsupported: plan.manifest.unsupported, seen: batch.seen, state: batch.state,
    deletions: batch.items.filter(i => i.op === "delete").length,
    missingTimes: batch.items.filter(i => i.timeMs === null).length,
    losses: batch.losses.map(({ action, code, field }) => ({ action, code, field })),
  };
}

function scanFor(db: Db, src: Source, plan: Plan, batch: Batch, options: Options): Scan {
  const { generation, prefix } = options;
  requireThat(!/\p{Surrogate}/u.test(plan.scan), "invalid scan encoding");
  requireThat(Number.isSafeInteger(generation) && generation > 0, "invalid generation");
  if (prefix) {
    requireThat(plan.manifest.cursorUnit === "bytes" &&
      [prefix.before, prefix.after].every(x => /^[\da-f]{64}$/.test(x)), "invalid prefix");
  }
  const json = JSON.stringify(plan);
  const previous = db.one<Scan>("SELECT * FROM scans WHERE source=? AND name=?", src.id, plan.scan);
  if (previous) {
    requireThat(previous.plan === json && previous.generation === generation, "conflicting scan");
    return previous;
  }
  requireThat(generation > src.generation, "stale scan");
  if (batch.from !== 0) {
    const last = db.one<Scan>("SELECT * FROM scans WHERE source=? AND generation=?", src.id, src.generation);
    requireThat(prefix && last && last.state === "incomplete" && last.cursor === batch.from &&
      last.prefix === prefix.before && JSON.parse(last.plan).policyEpoch === src.epoch &&
      JSON.stringify(JSON.parse(last.plan).manifest) === JSON.stringify(plan.manifest), "unverified prefix");
  }
  db.run("DELETE FROM pending WHERE scan IN (SELECT id FROM scans WHERE source=? AND generation=?)",
    src.id, src.generation);
  db.run("UPDATE sources SET generation=? WHERE id=?", generation, src.id);
  const id = Number(db.run("INSERT INTO scans(source,name,generation,plan,cursor,prefix) VALUES(?,?,?,?,?,?)",
    src.id, plan.scan, generation, json, batch.from, prefix?.before ?? null).lastInsertRowid);
  return { id, name: plan.scan, generation, plan: json, cursor: batch.from,
    prefix: prefix?.before ?? null, state: "more" };
}

function reserve(db: Db, scan: Scan, batch: Batch, entries: Entry[]) {
  const marks = new Set<string>();
  const add = (x: string) => {
    requireThat(!marks.has(x), "duplicate scan record");
    marks.add(x);
    if (batch.from > 0 || batch.state === "more") {
      const result = db.run("INSERT OR IGNORE INTO pending VALUES(?,?)", scan.id, sha(x));
      requireThat(result.changes === 1, "duplicate scan record");
    }
  };
  for (const { key, item } of entries) {
    add("v:" + key + ":" + item.revision);
    add("p:" + item.locator);
  }
  for (const loss of batch.losses) if (loss.action === "skip") add("p:" + loss.locator);
  if (batch.state !== "more") db.run("DELETE FROM pending WHERE scan=?", scan.id);
}

// Topologically check only new edges. Existing resources have immutable parents.
function link(db: Db, meta: Meta, src: Source, entries: Entry[]) {
  // Under BEGIN IMMEDIATE the suppression set cannot change during this batch.
  const hasSuppression = db.one("SELECT 1 FROM suppressed LIMIT 1") !== undefined;
  const rows = new Map<string, Existing>();
  const edges = new Map<string, string | null>();
  const known = (key: string) => rows.get(key) ??
    db.one<Existing>("SELECT id,parent,head FROM resources WHERE source=? AND origin=?",
      src.id, Buffer.from(key, "hex"));
  for (const { key, item, parent } of entries) {
    if (item.op === "upsert") {
      requireThat(!edges.has(key) || edges.get(key) === parent, "changed parent");
      edges.set(key, parent);
    }
    if (rows.has(key)) continue;
    const digest = Buffer.from(key, "hex");
    if (hasSuppression) {
      requireThat(!db.one("SELECT 1 FROM suppressed WHERE mark=?", mark(meta.secret, digest)), "forgotten");
    }
    const result = db.run(`INSERT INTO resources(source,origin,stream,native) VALUES(?,?,?,?)
      ON CONFLICT(origin) DO NOTHING`, src.id, digest, item.stream, item.nativeId);
    if (result.changes) rows.set(key, { id: Number(result.lastInsertRowid), parent: null, head: null });
    else {
      const existing = known(key);
      requireThat(existing, "origin collision");
      rows.set(key, existing);
    }
  }
  const verified = new Set<string>();
  for (const [key, parent] of edges) {
    const row = rows.get(key)!;
    const target = parent === null ? null : known(parent);
    requireThat(target !== undefined, "missing parent");
    if (target && parent !== null && !edges.has(parent)) {
      requireThat(db.one("SELECT 1 FROM versions WHERE resource=? AND deleted=0", target.id),
        "missing parent");
    }
    const id = target?.id ?? null;
    if (row.head !== null) requireThat(row.parent === id, "changed parent");
    if (id !== null && row.head === null) db.run("UPDATE resources SET parent=? WHERE id=?", id, row.id);
    if (parent === null || verified.has(key)) continue;
    const path = new Set<string>();
    let node: string | null = key;
    while (node !== null && edges.has(node) && !verified.has(node)) {
      requireThat(!path.has(node), "parent cycle");
      path.add(node);
      node = edges.get(node)!;
    }
    for (const k of path) verified.add(k);
  }
  return rows;
}

// Keep the generation and prefix used for validation, replay and tail metadata identical.
function capture({ generation, expectedHeads, originals, prefix }: Options): Options {
  const options: Options = { generation };
  if (expectedHeads) options.expectedHeads = new Map(expectedHeads);
  if (originals) options.originals = new Map(originals);
  if (prefix) options.prefix = { before: prefix.before, after: prefix.after };
  return options;
}

export function ingest(db: Db, inputPlan: unknown, input: unknown, options: Options): Receipt {
  const plan = parsePlan(inputPlan);
  const [apply] = stageBatches(db, plan, [validateBatch(plan, input)], capture(options));
  return db.transaction(apply!);
}

// Validate and materialize input before acquiring the write lock. A staged
// operation is internal and always invoked under the host's transaction.
export function stageSnapshot(db: Db, inputPlan: Plan, inputs: readonly Batch[], inputOptions: Options) {
  const options = capture(inputOptions);
  const plan = parsePlan(inputPlan);
  const batches = Array.from(inputs, input => validateBatch(plan, input));
  requireThat(batches.length && batches.every((batch, i) =>
    batch.from === (i ? batches[i - 1]!.next : 0) &&
    batch.state === (i === batches.length - 1 ? "complete" : "more")), "incomplete snapshot");
  return { plan, options, staged: stageBatches(db, plan, batches, options) };
}

function stageBatches(db: Db, plan: Plan, batches: Batch[], options: Options) {
  // Attach each supplied original exactly once in the transaction. Keep
  // per-batch hashes for retries and compare heads against the pre-write state.
  const pending = options.originals && new Set(options.originals.keys());
  const updated = new Set<string>();
  const staged = batches.map(batch => stageBatch(db, plan, batch, options, pending, updated));
  requireThat(!pending?.size, "unbound original");
  return staged;
}

function stageBatch(db: Db, plan: Plan, batch: Batch, options: Options,
  pending: Set<string> | undefined, updated: Set<string>) {
  const { entries, extra } = prepare(plan, batch, options, pending);
  const receipt = batchReceipt(plan, batch);
  return () => {
    const meta = db.meta();
    const src = source(db, plan.binding, plan.policyEpoch);
    if (ownerMemory(plan.binding)) checkHistory(db, src);
    const scan = scanFor(db, src, plan, batch, options);
    const prior = db.one<{ receipt: string; extra: Uint8Array }>(
      "SELECT receipt,extra FROM receipts WHERE scan=? AND start=?", scan.id, batch.from);
    if (prior) {
      requireThat(prior.receipt === JSON.stringify(receipt) && extra.equals(prior.extra), "conflicting replay");
      return receipt;
    }
    requireThat(scan.generation >= src.generation && scan.state === "more" &&
      scan.cursor === batch.from && scan.prefix === (options.prefix?.before ?? null), "unexpected cursor");
    reserve(db, scan, batch, entries);
    const resources = link(db, meta, src, entries);
    const storeParts = partWriter(db, meta.profile);
    for (const { key, item, original } of entries) {
      const row = resources.get(key)!;
      const digest = itemDigest(item, original);
      if (row.head !== null) {
        const old = db.one<{ digest: Uint8Array }>(`SELECT digest FROM versions
          WHERE resource=? AND substr(revision,-4)=substr(?,-4) AND revision=?`,
          row.id, item.revision, item.revision);
        if (old) {
          requireThat(digest.equals(old.digest), "revision collision");
          continue; // A previously observed revision cannot move the head backwards.
        }
        if (!updated.has(key)) {
          const current = db.one<{ revision: string }>("SELECT revision FROM versions WHERE id=?", row.head)!;
          requireThat(options.expectedHeads?.get(key) === current.revision, "head conflict");
        }
      }
      // Store immutable identity and graph edges once on the resource.
      const header = item.op === "delete" ? [item.locator, item.timeMs] :
        [item.locator, item.timeMs, item.kind, item.role];
      const id = Number(db.run(
        "INSERT INTO versions(resource,packed,header,digest,deleted,scan,start) VALUES(?,?,?,?,?,?,?)",
        row.id, /^[0-9a-f]{64}$/.test(item.revision) ? Buffer.from(item.revision, "hex") : item.revision,
        JSON.stringify(header), digest, +(item.op === "delete"), scan.id, batch.from).lastInsertRowid);
      if (db.segmented && ownerMemory(plan.binding)) {
        requireThat(item.op === "upsert" && item.stream === "topics" && item.revision === plan.scan &&
          plan.manifest.connector === "owner-memory", "invalid memory event");
        appendSegment(db, row.id, row.head, id);
      }
      storeParts(id, item, original);
      db.run("UPDATE resources SET head=? WHERE id=?", id, row.id);
      row.head = id;
      updated.add(key);
    }
    db.run("INSERT INTO receipts VALUES(?,?,?,?,?)", scan.id, batch.from, JSON.stringify(receipt), extra,
      JSON.stringify(batch.losses));
    db.run("UPDATE scans SET cursor=?,state=?,prefix=? WHERE id=?", batch.next, batch.state,
      options.prefix?.after ?? null, scan.id);
    db.stamp();
    return receipt;
  };
}
