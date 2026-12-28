import { zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { Item } from "@ownrecall/contract";
import { Db, type Profile, sha, requireThat } from "./database.ts";

export type Block = {
  id: number; original: number; bytes: number; codec: number; digest: Uint8Array; data: Uint8Array;
};
export type Version = {
  id: number; resource: number; revision: string; header: string; digest: Uint8Array; deleted: number;
};

export const maxBlock = 16 * 1024 * 1024;
const textBytes = (text: string) => Buffer.from(JSON.stringify(text));

function validatedBytes(row: Block): Uint8Array {
  requireThat(row.bytes >= 0 && row.bytes <= maxBlock && (row.codec === 0 || row.codec === 1),
    "invalid block header");
  const raw = row.codec === 1
    ? zstdDecompressSync(row.data, { maxOutputLength: Math.max(1, row.bytes) })
    : row.data;
  requireThat(raw.length === row.bytes && sha(raw).equals(row.digest), "block integrity failure");
  return raw;
}

export function unpack(row: Block): Buffer {
  const raw = validatedBytes(row);
  return Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
}

export function normalize(text: string) { return text.normalize("NFKC").toLowerCase(); }

// Keep terms separate from stored bytes. Han pairs support two-character queries.
// Unindexable queries use a scan. Final verification always checks the original block.
function tokens(normalized: string): string[] {
  const values = new Set<string>();
  for (const run of normalized.match(/\p{Script=Han}+|[a-z0-9]+/gu) ?? []) {
    if (/^[a-z0-9]/.test(run)) {
      if (run.length <= 128) values.add(run);
    } else {
      const chars = [...run];
      for (let i = 1; i < chars.length; i++) values.add(chars[i - 1]! + chars[i]!);
    }
  }
  return [...values];
}

// ASCII runs are whole identifier components in both paths. Punctuation and
// ordering are checked after retrieval. CJK portions use contiguous substrings.
export function matches(text: string, query: string): boolean {
  return normalizedMatchIndex(normalize(text), query) >= 0;
}

// Both inputs and the returned position are in normalized text, never raw offsets.
export function normalizedMatchIndex(value: string, query: string): number {
  let at = value.indexOf(query);
  while (at >= 0) {
    const before = value[at - 1] ?? "";
    const after = value[at + query.length] ?? "";
    if (!(/^[a-z0-9]/.test(query) && /[a-z0-9]/.test(before)) &&
        !(/[a-z0-9]$/.test(query) && /[a-z0-9]/.test(after))) return at;
    at = value.indexOf(query, at + 1);
  }
  return -1;
}

export function expression(query: string): string {
  // FTS5 treats symbol-only Han pairs (e.g. ⺀⺁) as separators. Leave
  // them to the literal check, scanning if no other terms remain.
  return tokens(query).filter(t => !/^\p{S}+$/u.test(t)).slice(0, 32).map(t => '"' + t + '"').join(" AND ");
}

function indexTerms(raw: Buffer) {
  return tokens(normalize(JSON.parse(raw.toString("utf8")))).join(" ");
}

function index(db: Db, id: number, raw: Buffer) {
  const terms = indexTerms(raw);
  if (terms) db.run("INSERT INTO terms(rowid,tokens) VALUES(?,?)", id, terms);
}

// Feeding FTS5 decreasing rowids can flush pending postings into many
// segments. Walk the rowid table directly, without sorting payloads or
// following the (original, digest) index. Originals are filtered in SQLite.
const textChunks = "SELECT * FROM chunks NOT INDEXED WHERE original=0 ORDER BY id";

export function rebuild(db: Db, profile: Profile) {
  db.sql.exec("INSERT INTO terms(terms) VALUES('delete-all')");
  if (profile === "archive") return;
  for (const row of db.stmt(textChunks).iterate()) {
    const block = row as Block;
    index(db, block.id, unpack(block));
  }
}

// A contentless FTS5 index can be internally consistent yet omit hits
// or point at different chunks. Build an independent reference in TEMP
// (memory only). This runs inside verify's transaction: failure rolls
// back all TEMP objects, success drops them before commit.
export function verifyIndex(db: Db) {
  db.sql.exec(`CREATE VIRTUAL TABLE temp.vocabulary USING fts5vocab(main,terms,row);
    CREATE VIRTUAL TABLE temp.actual_hits USING fts5vocab(main,terms,instance);
    CREATE VIRTUAL TABLE temp.reference_terms USING fts5(tokens, content='', detail=none, columnsize=0);
    CREATE VIRTUAL TABLE temp.expected_hits USING fts5vocab(temp,reference_terms,instance)`);
  if (db.meta().profile !== "archive") {
    const insert = db.sql.prepare("INSERT INTO temp.reference_terms(rowid,tokens) VALUES(?,?)");
    for (const row of db.stmt(textChunks).iterate()) {
      const block = row as Block;
      const terms = indexTerms(unpack(block));
      if (terms) insert.run(block.id, terms);
    }
  }
  // Seek once per distinct term. A linear scan alone can still read
  // every posting after loss of the segment directory used by searches.
  // Both instance cursors traverse the same FTS5 term and rowid order.
  // No content is returned or included in a diagnostic.
  const actual = db.sql.prepare(`SELECT v.term,h.doc FROM temp.vocabulary v
    LEFT JOIN temp.actual_hits h ON h.term=v.term ORDER BY v.term`);
  const reference = db.sql.prepare("SELECT term,doc FROM temp.expected_hits ORDER BY term");
  // Avoid constructing two named result objects for every posting. These
  // statements are private to this check and always project [term, doc].
  actual.setReturnArrays(true);
  reference.setReturnArrays(true);
  const expected = reference.iterate();
  try {
    for (const hit of actual.iterate()) {
      const next = expected.next();
      requireThat(!next.done && typeof hit[0] === "string" && typeof hit[1] === "number" &&
        next.value[0] === hit[0] && next.value[1] === hit[1], "search index mismatch");
    }
    requireThat(expected.next().done, "search index mismatch");
  } finally { expected.return?.(); }
  db.sql.exec(`DROP TABLE temp.expected_hits; DROP TABLE temp.reference_terms;
    DROP TABLE temp.actual_hits; DROP TABLE temp.vocabulary`);
}

export function put(db: Db, profile: Profile, raw: Buffer, original: boolean): number {
  requireThat(raw.length <= maxBlock, "block too large");
  const digest = sha(raw);
  if (profile !== "plain") {
    const prior = db.one<Block>("SELECT * FROM chunks WHERE original=? AND digest=?", +original, digest);
    if (prior) {
      requireThat(unpack(prior).equals(raw), "digest collision");
      return prior.id;
    }
  }
  let data = raw;
  let codec = 0;
  if (profile !== "plain" && profile !== "dedup" && raw.length >= 128) {
    const packed = zstdCompressSync(raw);
    if (packed.length + 8 < raw.length) { data = packed; codec = 1; }
  }
  const id = Number(db.run("INSERT INTO chunks(digest,original,bytes,codec,data) VALUES(?,?,?,?,?)",
    digest, +original, raw.length, codec, data).lastInsertRowid);
  if (!original && profile !== "archive") index(db, id, raw);
  return id;
}

export function itemDigest(item: Item, original?: Buffer): Buffer {
  return revisionDigest(item, original ? sha(original) : undefined);
}

function revisionDigest(item: Item, digest?: Uint8Array) {
  return sha(JSON.stringify([item, digest ? Buffer.from(digest).toString("hex") : null]));
}

// This map is per transaction batch, never shared across rollbacks, vaults,
// or forget operations. Key by exact JS text, before lossless JSON encoding.
export function partWriter(db: Db, profile: Profile) {
  const recent = new Map<string, number>();
  return (version: number, item: Item, original?: Buffer) => {
    if (item.op === "upsert") item.blocks.forEach(({ type, text }, position) => {
      const cache = profile !== "plain" && text.length <= 128;
      let chunk = cache ? recent.get(text) : undefined;
      if (chunk === undefined) {
        chunk = put(db, profile, textBytes(text), false);
        if (cache && recent.size < 1024) recent.set(text, chunk);
      }
      db.run("INSERT INTO parts VALUES(?,?,?,?)", version, position, type, chunk);
    });
    if (original) {
      const chunk = put(db, profile, original, true);
      db.run("INSERT INTO parts VALUES(?,?,?,?)", version, -1, "original", chunk);
    }
  };
}

type TextCache = ReturnType<Db["snapshotText"]>;
export function materialize(db: Db, v: Version, text?: TextCache, fifo = false): { item: Item; original?: Buffer } {
  return readVersion(db, v, undefined, text, fifo);
}

// Create once inside verify's transaction. Never retain payloads or reuse
// checks across transactions, including the two sides of publication.
export function versionVerifier(db: Db) {
  const checked = new Set<number>();
  return (v: Version) => readVersion(db, v, checked).item;
}

function readVersion(db: Db, v: Version, checked?: Set<number>, cache?: TextCache, fifo = false): { item: Item; original?: Buffer } {
  // In verification mode load a shared original only on its first reference.
  const columns = checked
    ? "c.id,c.original,c.bytes,c.codec,c.digest,CASE WHEN c.original=0 THEN c.data END AS data"
    : "c.*";
  const content = db.all<Block & { kind: string; position: number }>(
    `SELECT p.kind,p.position,${columns} FROM parts p JOIN chunks c ON c.id=p.chunk WHERE p.version=? ORDER BY p.position`, v.id);
  const identity = db.one<{ stream: string; nativeId: string; parentId: string | null }>(
    `SELECT r.stream,r.native nativeId,p.native parentId FROM resources r
      LEFT JOIN resources p ON p.id=r.parent WHERE r.id=?`, v.resource);
  requireThat(identity, "missing resource");
  const { stream, nativeId, parentId } = identity;
  const [locator, timeMs, kind, role] = JSON.parse(v.header);
  const fields = { stream, nativeId, revision: v.revision, locator, timeMs };
  const item = Item.parse(v.deleted ? { ...fields, op: "delete" } :
    { ...fields, op: "upsert", kind, parentId, role, blocks: [] });
  let original: Buffer | undefined;
  let originalDigest: Uint8Array | undefined;
  for (const row of content) {
    if (row.kind === "original") {
      requireThat(row.position === -1 && row.original === 1 && item.op === "upsert", "invalid original");
      if (!checked) original = unpack(row);
      else if (!checked.has(row.id)) {
        const block = db.one<Block>("SELECT * FROM chunks WHERE id=?", row.id);
        requireThat(block, "missing original");
        validatedBytes(block);
        if (checked.size < 1024) checked.add(row.id);
      }
      originalDigest = row.digest;
    } else {
      requireThat(item.op === "upsert" && row.original === 0 && row.position === item.blocks.length,
        "invalid block ordering");
      // A chunk id identifies one immutable row only in this SQLite snapshot.
      // Never cache original buffers or share mutable objects. The full item
      // digest below is still checked for every version, including cache hits.
      if (cache && row.bytes >= 128) {
        let text = cache.values.get(row.id);
        if (text === undefined) {
          text = JSON.parse(unpack(row).toString("utf8"));
          requireThat(typeof text === "string", "invalid text block");
          if (fifo && text.length <= 4 * 1024 * 1024) {
            for (const [id, value] of cache.values) {
              if (cache.values.size < 512 && text.length <= cache.remaining) break;
              cache.values.delete(id);
              cache.remaining += value.length;
            }
          }
          if (cache.values.size < 512 && text.length <= cache.remaining) {
            cache.values.set(row.id, text);
            cache.remaining -= text.length;
          }
        }
        item.blocks.push({ type: row.kind as "text" | "code" | "tool", text });
      } else {
        item.blocks.push({ type: row.kind as "text" | "code" | "tool", text: JSON.parse(unpack(row).toString("utf8")) });
      }
    }
  }
  requireThat(revisionDigest(item, originalDigest).equals(v.digest), "revision integrity failure");
  return original ? { item, original } : { item };
}
