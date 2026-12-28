import { type Binding, origin, type Item } from "@ownrecall/contract";
import { Db, requireThat } from "./database.ts";
import { type Version, type Block, unpack, materialize, normalize, matches, expression } from "./blocks.ts";
import { source } from "./writer.ts";
import { checkReadHistory, historyLimit, ownerMemory, segmentedRevisions } from "./segments.ts";

export type Reference = { key: string; revision: string };
export type Evidence = Reference & { item: Item };
export type Grant = { history?: boolean; originals?: boolean; ttlMs?: number; reuseWithinSnapshot?: boolean };

export function keyBytes(key: string): Buffer {
  requireThat(typeof key === "string" && /^[0-9a-f]{64}$/.test(key), "invalid reference");
  return Buffer.from(key, "hex");
}

export function lookUp(db: Db, id: number, key: string, revision?: string): Version | undefined {
  // A source tombstone denies access to all prior content. A current-only
  // reference becomes unreadable as soon as its revision changes.
  if (revision === undefined) {
    return db.one<Version>(`SELECT h.* FROM resources r JOIN versions h ON h.id=r.head
      WHERE r.source=? AND r.origin=? AND h.resource=r.id AND h.deleted=0`, id, keyBytes(key));
  }
  return db.one<Version>(`SELECT v.* FROM resources r JOIN versions h ON h.id=r.head
    JOIN versions v ON v.resource=r.id WHERE r.source=? AND r.origin=? AND h.deleted=0
    AND v.deleted=0 AND substr(v.revision,-4)=substr(?,-4) AND v.revision=?`,
    id, keyBytes(key), revision, revision);
}

// Estimate all unfinished grants together. A covering-index probe can
// reject large sources without touching the parts of thousands of heads.
// Only the estimates have limits. Neither search path truncates candidates.
function preferScope(db: Db, predicate: string, value: number | string, filter: string) {
  const maxSlots = 16384;
  if (db.one("SELECT 1 FROM resources r INDEXED BY by_source WHERE " + predicate +
      " LIMIT 1 OFFSET ?", value, maxSlots)) return false;
  // Discount the first 2048 postings used to establish a broad query. Allow
  // a slot per two further matching chunks, up to the materialization cap.
  const { extra } = db.one<{ extra: number }>(`SELECT count(*) AS extra FROM
    (SELECT 1 FROM terms WHERE terms MATCH ? LIMIT ? OFFSET 2048)`, filter, 2 * maxSlots)!;
  // Charge all parts, including originals. The left join charges at least
  // one slot per resource, even for tombstones and empty heads.
  return !db.one(`SELECT 1 FROM resources r INDEXED BY by_source
    LEFT JOIN parts p ON p.version=r.head WHERE ` + predicate + " LIMIT 1 OFFSET ?", value, Math.floor(extra / 2));
}

function search(db: Db, sources: number[], input: string, limit: number, userText: boolean) {
  requireThat(typeof input === "string" && input.length <= 512, "invalid query");
  const query = normalize(input).trim();
  requireThat(query && Number.isInteger(limit) && limit > 0 && limit <= 100, "invalid search");
  const filter = db.meta().profile === "archive" ? "" : expression(query);
  const groups = new Map(sources.map(id => [id, new Map<number, Reference>()]));
  const pending = new Set(sources);
  const ids = "SELECT r.source,p.chunk AS id,v.id AS versionId";
  const projection = ids + ",v.revision,r.origin ";
  type Identity = { origin: Uint8Array; revision: string };
  const current = " CROSS JOIN resources r ON r.id=v.resource AND r.head=v.id ";
  // Apply scope and role before counting hits. FTS is only a candidate filter.
  const restrict = userText ? " AND p.kind='text' AND json_extract(v.header,'$[3]')='user'" : "";
  const conditions = " AND v.deleted=0 AND p.position>=0" + restrict;
  const visible = "r.source=?" + conditions;
  const order = " ORDER BY v.id DESC,p.position";
  let sharedMatch = false;
  function collect(rows: Iterable<unknown>, path: "single" | "recent" | "scan" | "all" = "all") {
    for (const candidate of rows) {
      const row = candidate as { source: number; id: number; versionId: number } & (Identity | { origin?: never });
      const results = groups.get(row.source)!;
      if (results.size === limit || results.has(row.versionId)) continue;
      // Limit the number of FTS probes even for a large multi-block source.
      if (path === "recent" && !db.one("SELECT 1 FROM terms WHERE rowid=? AND terms MATCH ?", row.id, filter)) continue;
      // Decode only after authorization. Every reference to a shared chunk
      // has the same literal match, even if it occurs twice in one version.
      if (path !== "single" || !sharedMatch) {
        const block = db.one<Block>("SELECT * FROM chunks WHERE id=?", row.id)!;
        requireThat(block.original === 0, "invalid search block");
        if (!matches(JSON.parse(unpack(block).toString("utf8")), query)) {
          if (path === "single") break;
          continue;
        }
        if (path === "single") sharedMatch = true;
      }
      // The broad fallback sorts only IDs. Hydrate its winning references
      // inside this read snapshot, without extra queries on the common paths.
      const ref = row.origin ? row : db.one<Identity>("SELECT r.origin,v.revision FROM versions v" +
        current + "WHERE v.id=? AND r.source=? AND v.deleted=0", row.versionId, row.source)!;
      results.set(row.versionId, { key: Buffer.from(ref.origin).toString("hex"), revision: ref.revision });
      if (results.size === limit) {
        pending.delete(row.source);
        if (!pending.size || path === "recent" || path === "scan") break;
        if (path === "single") return row.versionId;
      }
    }
  }
  if (!filter) {
    for (const id of groups.keys()) {
      collect(db.stmt(projection + `FROM resources r JOIN versions v ON v.id=r.head
        JOIN parts p ON p.version=v.id WHERE ` + visible + order).iterate(id), "scan");
    }
    return groups;
  }

  const chunks = db.all<{ rowid: number }>("SELECT rowid FROM terms WHERE terms MATCH ? LIMIT 2", filter);
  if (!chunks.length) return groups;
  const references = " CROSS JOIN versions v ON v.id=p.version" + current;
  // Use a fixed statement shape for all allowlist sizes. The only IDs passed
  // to SQLite come from live grants checked in this transaction.
  function scope() {
    if (pending.size === 1) return { predicate: "r.source=?", value: pending.values().next().value! };
    return { predicate: "r.source IN (SELECT value FROM json_each(?))", value: JSON.stringify([...pending]) };
  }
  if (chunks.length === 1) {
    // Resume the reverse index scan below the last filled version. Exclude
    // completed sources in SQLite rather than streaming all their older rows.
    let before: number | undefined;
    do {
      const { predicate, value } = scope();
      const where = predicate + conditions;
      const upper = before === undefined ? "" : " AND p.version<?";
      const stmt = db.stmt(projection + "FROM parts p INDEXED BY chunk_refs" + references +
        "WHERE p.chunk=? AND " + where + upper + " ORDER BY p.version DESC");
      const bounds = before === undefined ? [] : [before];
      before = collect(stmt.iterate(chunks[0]!.rowid, value, ...bounds), "single");
    } while (before !== undefined);
  } else {
    const broad = db.one("SELECT 1 FROM terms WHERE terms MATCH ? LIMIT 1 OFFSET 2047", filter);
    if (broad) {
      // An early miss must not send every later dense source through the
      // full sort. Keep a short probe for those sources even after a miss.
      const prefix = 256;
      let budget = prefix;
      for (const id of groups.keys()) {
        // Bound the per-source sort to 65,536 slots across 32 grants.
        // Check the covering index first. A left join also charges empty
        // resources and bounds visits to large multi-block messages.
        const cap = 2048;
        const slots = groups.size > 1 && !db.one(
          "SELECT 1 FROM resources INDEXED BY by_source WHERE source=? LIMIT 1 OFFSET ?", id, cap)
          ? db.one<{ n: number }>(`SELECT count(*) AS n FROM (SELECT 1 FROM resources r
              LEFT JOIN parts p ON p.version=r.head WHERE r.source=? LIMIT ?)`, id, cap + 1)!.n
          : Infinity;
        if (slots <= cap) {
          // A source can be entirely older than the recent version window.
          // Only retire it on a miss if the whole scope fit the probe.
          const complete = slots <= prefix;
          collect(db.stmt(projection + `FROM resources r INDEXED BY by_source
            CROSS JOIN versions v ON v.id=r.head AND v.resource=r.id
            CROSS JOIN parts p ON p.version=v.id WHERE ` + visible + order + " LIMIT ?")
            .iterate(id, complete ? prefix : budget), "recent");
          if (complete) pending.delete(id);
        } else {
          collect(db.stmt(projection + "FROM versions v" + current +
            `CROSS JOIN parts p ON p.version=v.id
             WHERE v.id>(SELECT max(id) FROM versions)-65536 AND ` +
            visible + order + " LIMIT ?").iterate(id, budget), "recent");
        }
        if (pending.has(id)) budget = 2 * limit;
      }
    }
    if (pending.size) {
      const { predicate, value } = scope();
      const where = predicate + conditions;
      if (broad && preferScope(db, predicate, value, filter)) {
        // Materialize only authorized IDs. Unary + keeps SQLite from
        // turning the membership test into one FTS lookup per chunk.
        collect(db.stmt("WITH allowed AS MATERIALIZED (" + ids + ",p.position" +
          ` FROM resources r INDEXED BY by_source
            CROSS JOIN versions v ON v.id=r.head AND v.resource=r.id
            CROSS JOIN parts p ON p.version=v.id WHERE ` + where +
          `) SELECT * FROM allowed WHERE id IN (
            SELECT rowid FROM terms WHERE terms MATCH ? AND +rowid IN (SELECT id FROM allowed)
          ) ORDER BY versionId DESC,position`).iterate(value, filter));
        return groups;
      }
      const select = broad ? ids + " " : projection;
      collect(db.stmt(select + "FROM terms CROSS JOIN parts p INDEXED BY chunk_refs ON p.chunk=terms.rowid" +
        references + "WHERE terms MATCH ? AND " + where + order).iterate(filter, value));
    }
  }
  return groups;
}

// Bind the batching path to the exact frozen capabilities, never to caller-
// supplied source IDs. No lookup results or authorizations survive a request.
const grants = new WeakMap<object, { db: Db; authorize: () => number }>();
export function searchReaders(readers: readonly ReturnType<typeof grant>[], query: string, limit: number,
    options: { userText?: boolean } = {}) {
  if (readers.length < 2 || readers.length > 32) return undefined;
  const entries = Array.from(readers, reader => grants.get(reader));
  const db = entries[0]?.db;
  // Decorated readers and independent hosts must use their own search methods.
  if (!db || entries.some(entry => entry?.db !== db)) return undefined;
  return db.readGrant(() => {
    const ids = entries.map(entry => {
      try { return entry!.authorize(); }
      catch (error) {
        if (error instanceof Error && error.message === "source denied") return undefined;
        throw error;
      }
    });
    const allowed = ids.filter(id => id !== undefined);
    const groups = allowed.length ? search(db, allowed, query, limit, options.userText === true) : undefined;
    return ids.map(id => id === undefined ? [] : [...groups!.get(id)!.values()]);
  });
}

function copyItem(item: Item): Item {
  return item.op === "upsert" ? { ...item, blocks: item.blocks.map(block => ({ ...block })) } : { ...item };
}

export const defaultLifetime = 300_000;

// A frozen in-process capability, scoped by the owner. Never hand out the Db
// or Vault to a connector. Each method rechecks the current binding and epoch.
export function grant(db: Db, input: Binding, options: Grant = {}, study?: "joined" | "snapshot" | "fifo") {
  const { history = false, originals = false, ttlMs = defaultLifetime, reuseWithinSnapshot = false } = options;
  requireThat(Number.isSafeInteger(ttlMs) && ttlMs > 0 && ttlMs <= 3_600_000, "invalid lifetime");
  requireThat(typeof history === "boolean" && typeof originals === "boolean" &&
    typeof reuseWithinSnapshot === "boolean", "invalid grant");
  const bound = source(db, input);
  const binding = JSON.parse(bound.binding) as Binding;
  const until = performance.now() + ttlMs;
  function authorize() {
    requireThat(performance.now() < until, "grant expired");
    const src = source(db, binding, bound.epoch);
    if (memory) checkReadHistory(db, src);
    return src.id;
  }
  function scoped<T>(action: (id: number) => T) {
    return db.readGrant(() => action(authorize()));
  }
  function resolve(id: number, key: string, revision?: string, items?: Map<number, Item>) {
    const row = lookUp(db, id, key, history ? revision : undefined);
    if (!row || (revision !== undefined && revision !== row.revision)) return undefined;
    // The live grant and head lookup still run for every citation. Version
    // IDs are unique within this DB snapshot. Never retain original buffers
    // or share a mutable object with a caller or a decorated reader.
    const cached = items?.get(row.id);
    const evidence = cached ? { item: copyItem(cached) } : materialize(db, row);
    requireThat(origin(binding, evidence.item) === key && evidence.item.revision === row.revision,
      "invalid evidence identity");
    if (items && items.size < 12 && !cached && evidence.item.op === "upsert" &&
        evidence.item.blocks.reduce((n, block) => n + block.text.length, 0) <= 65536) {
      // Keep at most one full decision (12 references). Avoid copying each
      // row in a stream of unrelated evidence.
      items.set(row.id, copyItem(evidence.item));
    }
    return evidence;
  }
  const memory = ownerMemory(binding);
  const segmented = db.segmented && memory;
  if (study) requireThat(!memory && !originals && !history && !reuseWithinSnapshot, "invalid study scope");
  // Owner study only. Combine the grant and current-head lookups without
  // trusting a previous read. A denied source must not look like a missing key.
  function currentState(key: string) {
    requireThat(performance.now() < until, "grant expired");
    const row = db.one<Version>(`SELECT h.id,h.resource,h.revision,h.header,h.digest,h.deleted
      FROM sources s JOIN meta m ON m.id=1 AND m.vault=? AND m.dirty=0
      LEFT JOIN resources r ON r.source=s.id AND r.origin=? AND r.stream='states'
      LEFT JOIN versions h ON h.id=r.head AND h.resource=r.id AND h.deleted=0
      WHERE s.id=? AND s.binding=? AND s.enabled=1 AND s.epoch=?`,
      binding.vault, keyBytes(key), bound.id, bound.binding, bound.epoch);
    requireThat(row, "source denied");
    if (row.id === null) return undefined;
    const { item } = materialize(db, row, study === "joined" ? undefined : db.snapshotText(), study === "fifo");
    requireThat(origin(binding, item) === key && item.revision === row.revision, "invalid state identity");
    return { key, revision: item.revision, item };
  }
  const reader = Object.freeze({
    revisions(key: string): Evidence[] {
      requireThat(history, "history access denied");
      return scoped(id => {
        // Only bounded owner ledgers use this API. A truncated chain could
        // revive a superseded fact, so reject the entire read on overflow.
        let rows: { revision: string }[];
        if (segmented) {
          const topic = db.one<{ id: number; head: number }>(
            "SELECT id,head FROM resources WHERE source=? AND origin=?", id, keyBytes(key));
          if (!topic) return [];
          rows = segmentedRevisions(db, topic.id, topic.head);
        } else {
          rows = db.all<{ revision: string }>(`SELECT v.revision FROM resources r
            JOIN versions h ON h.id=r.head JOIN versions v ON v.resource=r.id
            WHERE r.source=? AND r.origin=? AND h.deleted=0 AND v.deleted=0 ORDER BY v.id LIMIT ?`,
            id, keyBytes(key), historyLimit + 1);
          requireThat(rows.length <= historyLimit, "history limit");
        }
        return rows.map(({ revision }) => {
          const found = resolve(id, key, revision);
          requireThat(found, "invalid history");
          return { key, revision, item: found.item };
        });
      });
    },
    read(key: string, revision?: string): Evidence | undefined {
      // Pinned probes and final evidence always use the original read path.
      if (study && revision === undefined) return db.readGrant(() => currentState(key));
      return scoped(id => {
        const items = reuseWithinSnapshot === true && !history && revision !== undefined
          ? db.snapshotItems() : undefined;
        const found = resolve(id, key, revision, items);
        return found && { key, revision: found.item.revision, item: found.item };
      });
    },
    original(ref: Reference): Buffer | undefined {
      requireThat(originals, "original access denied");
      // An omitted revision is valid for read(key), never for a pinned original.
      const revision = ref?.revision;
      requireThat(typeof revision === "string" && revision.length > 0, "invalid reference");
      return scoped(id => {
        const bytes = resolve(id, ref.key, revision)?.original;
        if (!bytes || bytes.buffer.byteLength === bytes.length) return bytes;
        // Small buffers and decompressor output can share a larger allocation.
        const exact = Buffer.alloc(bytes.length);
        bytes.copy(exact);
        return exact;
      });
    },
    search(query: string, limit = 20, options: { userText?: boolean } = {}): Reference[] {
      return scoped(id => [...search(db, [id], query, limit, options.userText === true).get(id)!.values()]);
    },
  });
  grants.set(reader, { db, authorize });
  return reader;
}
