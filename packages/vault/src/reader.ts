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
  return db.one<Version>(`SELECT v.* FROM resources r JOIN versions h ON h.id=r.head
    JOIN versions v ON v.resource=r.id WHERE r.source=? AND r.origin=? AND h.deleted=0
    AND v.deleted=0 AND ((? IS NULL AND v.id=h.id) OR v.revision=?)`,
    id, keyBytes(key), revision ?? null, revision ?? null);
}

function search(db: Db, id: number, input: string, limit: number): Reference[] {
  requireThat(typeof input === "string" && input.length <= 512, "invalid query");
  const query = normalize(input).trim();
  requireThat(query && Number.isInteger(limit) && limit > 0 && limit <= 100, "invalid search");
  const filter = db.meta().profile === "archive" ? "" : expression(query);
  const results = new Map<number, Reference>();
  const sql = `SELECT c.id,v.id AS versionId,v.revision,r.origin
    FROM resources r JOIN versions v ON v.id=r.head JOIN parts p ON p.version=v.id
    JOIN chunks c ON c.id=p.chunk
    WHERE r.source=? AND v.deleted=0 AND c.original=0` +
    (filter ? " AND c.id IN (SELECT rowid FROM terms WHERE terms MATCH ?)" : "") +
    " ORDER BY v.id DESC, p.position";
  const rows = db.stmt(sql).iterate(id, ...(filter ? [filter] : []));
  for (const candidate of rows) {
    const row = candidate as { id: number; origin: Uint8Array; revision: string; versionId: number };
    if (results.has(row.versionId)) continue;
    // Avoid putting potentially large payloads into the candidate sort.
    const block = db.one<Block>("SELECT * FROM chunks WHERE id=?", row.id)!;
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
    search(query: string, limit = 20): Reference[] {
      return scoped(id => search(db, id, query, limit));
    },
  });
}
