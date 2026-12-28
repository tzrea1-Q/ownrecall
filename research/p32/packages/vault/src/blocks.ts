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

export function unpack(row: Block): Buffer {
  requireThat(row.bytes >= 0 && row.bytes <= maxBlock && (row.codec === 0 || row.codec === 1),
    "invalid block header");
  const raw = row.codec === 1
    ? zstdDecompressSync(row.data, { maxOutputLength: Math.max(1, row.bytes) })
    : Buffer.from(row.data);
  requireThat(raw.length === row.bytes && sha(raw).equals(row.digest), "block integrity failure");
  return raw;
}

export function normalize(text: string) { return text.normalize("NFKC").toLowerCase(); }

// Keep terms separate from stored bytes. Han pairs support two-character queries.
// Unindexable queries use a scan. Final verification always checks the original block.
function tokens(text: string): string[] {
  const values = new Set<string>();
  for (const run of normalize(text).match(/\p{Script=Han}+|[a-z0-9]+/gu) ?? []) {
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
  const value = normalize(text);
  let at = value.indexOf(query);
  while (at >= 0) {
    const before = value[at - 1] ?? "";
    const after = value[at + query.length] ?? "";
    if (!(/^[a-z0-9]/.test(query) && /[a-z0-9]/.test(before)) &&
        !(/[a-z0-9]$/.test(query) && /[a-z0-9]/.test(after))) return true;
    at = value.indexOf(query, at + 1);
  }
  return false;
}

export function expression(query: string): string {
  return tokens(query).slice(0, 32).map(t => '"' + t + '"').join(" AND ");
}

function index(db: Db, id: number, raw: Buffer) {
  const terms = tokens(JSON.parse(raw.toString("utf8"))).join(" ");
  if (terms) db.run("INSERT INTO terms(rowid,tokens) VALUES(?,?)", id, terms);
}

export function rebuild(db: Db, profile: Profile) {
  db.sql.exec("INSERT INTO terms(terms) VALUES('delete-all')");
  if (profile === "archive") return;
  for (const row of db.stmt("SELECT * FROM chunks WHERE original=0").iterate()) {
    const block = row as Block;
    index(db, block.id, unpack(block));
  }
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
  return sha(JSON.stringify([item, original ? sha(original).toString("hex") : null]));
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

export function materialize(db: Db, v: Version): { item: Item; original?: Buffer } {
  const content = db.all<Block & { kind: string; position: number }>(
    "SELECT p.kind,p.position,c.* FROM parts p JOIN chunks c ON c.id=p.chunk WHERE p.version=? ORDER BY p.position", v.id);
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
  for (const row of content) {
    const raw = unpack(row);
    if (row.kind === "original") {
      requireThat(row.position === -1 && row.original === 1 && item.op === "upsert", "invalid original");
      original = raw;
    } else {
      requireThat(item.op === "upsert" && row.original === 0 && row.position === item.blocks.length,
        "invalid block ordering");
      item.blocks.push({ type: row.kind as "text" | "code" | "tool", text: JSON.parse(raw.toString("utf8")) });
    }
  }
  requireThat(itemDigest(item, original).equals(v.digest), "revision integrity failure");
  return original ? { item, original } : { item };
}
