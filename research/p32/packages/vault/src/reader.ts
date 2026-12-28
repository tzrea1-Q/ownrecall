import { type Binding, origin, type Item } from "@ownrecall/contract";
import { Db, requireThat } from "./database.ts";
import { type Version, type Block, unpack, materialize, normalize, matches, expression } from "./blocks.ts";
import { source } from "./writer.ts";

export type Reference = { key: string; revision: string };
export type Evidence = Reference & { item: Item };
export type Grant = { history?: boolean; originals?: boolean; ttlMs?: number };

export function keyBytes(key: string): Buffer {
  requireThat(typeof key === "string" && /^[0-9a-f]{64}$/.test(key), "invalid reference");
  return Buffer.from(key, "hex");
}

function lookUp(db: Db, id: number, key: string, revision?: string): Version | undefined {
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

function search(db: Db, id: number, input: string, limit: number, userText: boolean): Reference[] {
  requireThat(typeof input === "string" && input.length <= 512, "invalid query");
  const query = normalize(input).trim();
  requireThat(query && Number.isInteger(limit) && limit > 0 && limit <= 100, "invalid search");
  const filter = db.meta().profile === "archive" ? "" : expression(query);
  const results = new Map<number, Reference>();
  // Drive indexed queries from postings exactly once. A source-first IN subquery
  // can otherwise try each matching chunk against every version in a source.
  const projection = "SELECT p.chunk AS id,v.id AS versionId,v.revision,r.origin ";
  // Apply this before the result limit. A long assistant transcript must not
  // evict every user message from an owner review.
  const restrict = userText ? " AND p.kind='text' AND json_extract(v.header,'$[3]')='user'" : "";
  const order = restrict + " AND v.deleted=0 AND p.position>=0 ORDER BY v.id DESC,p.position";
  const rows = filter ? db.stmt(projection + `FROM terms
    CROSS JOIN parts p INDEXED BY chunk_refs ON p.chunk=terms.rowid
    CROSS JOIN versions v ON v.id=p.version
    CROSS JOIN resources r ON r.id=v.resource AND r.head=v.id
    WHERE terms MATCH ? AND r.source=?` + order).iterate(filter, id) :
    db.stmt(projection + `FROM resources r JOIN versions v ON v.id=r.head
      JOIN parts p ON p.version=v.id WHERE r.source=?` + order).iterate(id);
  for (const candidate of rows) {
    const row = candidate as { id: number; origin: Uint8Array; revision: string; versionId: number };
    if (results.has(row.versionId)) continue;
    // Avoid putting potentially large payloads into the candidate sort.
    const block = db.one<Block>("SELECT * FROM chunks WHERE id=?", row.id)!;
    requireThat(block.original === 0, "invalid search block");
    if (!matches(JSON.parse(unpack(block).toString("utf8")), query)) continue;
    results.set(row.versionId, { key: Buffer.from(row.origin).toString("hex"), revision: row.revision });
    if (results.size === limit) break;
  }
  return [...results.values()];
}

// A frozen in-process capability, scoped by the owner. Never hand out the Db
// or Vault to a connector. Each method rechecks the current binding and epoch.
export function grant(db: Db, input: Binding, options: Grant = {}) {
  const { history = false, originals = false, ttlMs = 300_000 } = options;
  requireThat(Number.isSafeInteger(ttlMs) && ttlMs > 0 && ttlMs <= 3_600_000, "invalid lifetime");
  requireThat(typeof history === "boolean" && typeof originals === "boolean", "invalid grant");
  const bound = source(db, input);
  const binding = JSON.parse(bound.binding) as Binding;
  const until = performance.now() + ttlMs;
  function scoped<T>(action: (id: number) => T) {
    return db.transaction(() => {
      requireThat(performance.now() < until, "grant expired");
      return action(source(db, binding, bound.epoch).id);
    }, false);
  }
  function resolve(id: number, key: string, revision?: string) {
    const row = lookUp(db, id, key, history ? revision : undefined);
    if (!row || (revision !== undefined && revision !== row.revision)) return undefined;
    const evidence = materialize(db, row);
    requireThat(origin(binding, evidence.item) === key && evidence.item.revision === row.revision,
      "invalid evidence identity");
    return evidence;
  }
  return Object.freeze({
    revisions(key: string): Evidence[] {
      requireThat(history, "history access denied");
      return scoped(id => {
        // Only bounded owner ledgers use this API. A truncated chain could
        // revive a superseded fact, so reject the entire read on overflow.
        const rows = db.all<{ revision: string }>(`SELECT v.revision FROM resources r
          JOIN versions h ON h.id=r.head JOIN versions v ON v.resource=r.id
          WHERE r.source=? AND r.origin=? AND h.deleted=0 AND v.deleted=0 ORDER BY v.id LIMIT 257`,
          id, keyBytes(key));
        requireThat(rows.length <= 256, "history limit");
        return rows.map(({ revision }) => {
          const found = resolve(id, key, revision);
          requireThat(found, "invalid history");
          return { key, revision, item: found.item };
        });
      });
    },
    read(key: string, revision?: string): Evidence | undefined {
      return scoped(id => {
        const found = resolve(id, key, revision);
        return found && { key, revision: found.item.revision, item: found.item };
      });
    },
    original(ref: Reference): Buffer | undefined {
      requireThat(originals, "original access denied");
      return scoped(id => resolve(id, ref.key, ref.revision)?.original);
    },
    search(query: string, limit = 20, options: { userText?: boolean } = {}): Reference[] {
      return scoped(id => search(db, id, query, limit, options.userText === true));
    },
  });
}
