import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import {
  closeSync, fsyncSync, linkSync, mkdtempSync, openSync, readSync, rmSync, statSync, unlinkSync, writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Db, filename, requireThat } from "./database.ts";
import { materialize, type Version } from "./blocks.ts";
import { source } from "./writer.ts";
import type { Binding } from "@ownrecall/contract";

const header = Buffer.from("ORC1");
const tagBytes = 16;

function privateTemp(parent: string) {
  return mkdtempSync(join(parent, ".ownrecall-"));
}

function write(fd: number, bytes: Buffer) {
  let start = 0;
  while (start < bytes.length) {
    const size = writeSync(fd, bytes, start, bytes.length - start);
    requireThat(size !== 0, "short write");
    start += size;
  }
}

// Stage in the destination filesystem. link() refuses to overwrite an existing path.
function publish(path: string, emit: (fd: number) => void) {
  const scratch = privateTemp(dirname(path));
  const file = join(scratch, "pending");
  try {
    const fd = openSync(file, "wx", 0o600);
    try {
      emit(fd);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    linkSync(file, path);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

function readBytes(fd: number, size: number) {
  const data = Buffer.alloc(size);
  let at = 0;
  while (at < size) {
    const n = readSync(fd, data, at, size - at, null);
    requireThat(n > 0, "truncated file");
    at += n;
  }
  return data;
}

function transform(fd: number, bytes: number, to: number, update: (data: Buffer) => Buffer) {
  requireThat(Number.isSafeInteger(bytes) && bytes >= 0 && bytes < 2 ** 36 - 32, "invalid snapshot size");
  while (bytes > 0) {
    const block = readBytes(fd, Math.min(bytes, 1024 * 1024));
    write(to, update(block));
    bytes -= block.length;
  }
}

function keyCheck(key: Uint8Array) {
  requireThat(key instanceof Uint8Array && key.length === 32, "expected a 32-byte key");
}

// The caller owns the backup key and a separate, trusted latest-state stamp.
export function seal(db: Db, root: string, path: string, key: Uint8Array) {
  keyCheck(key);
  const scratch = privateTemp(root);
  const snapshot = join(scratch, "backup");
  try {
    db.run("VACUUM INTO ?", snapshot);
    const copy = new DatabaseSync(snapshot);
    let stamp: string;
    try {
      stamp = String(copy.prepare("SELECT stamp FROM meta").get()!.stamp);
      copy.exec(`PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON;
        INSERT INTO terms(terms) VALUES('delete-all'); UPDATE meta SET dirty=1; VACUUM`);
    } finally { copy.close(); }
    publish(path, fd => {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(header);
      write(fd, Buffer.concat([header, iv]));
      const src = openSync(snapshot, "r");
      try { transform(src, statSync(snapshot).size, fd, b => cipher.update(b)); }
      finally { closeSync(src); }
      write(fd, cipher.final());
      write(fd, cipher.getAuthTag());
    });
    return stamp;
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

// root is newly created by the caller. Never open unauthenticated bytes in SQLite.
export function unseal(root: string, path: string, key: Uint8Array) {
  keyCheck(key);
  const src = openSync(path, "r");
  const pending = join(root, "unauthenticated");
  try {
    const size = statSync(path).size;
    requireThat(readBytes(src, header.length).equals(header), "unknown snapshot");
    const iv = readBytes(src, 12);
    const decoder = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: tagBytes });
    decoder.setAAD(header);
    const dst = openSync(pending, "wx", 0o600);
    try {
      transform(src, size - header.length - iv.length - tagBytes, dst, b => decoder.update(b));
      decoder.setAuthTag(readBytes(src, tagBytes));
      write(dst, decoder.final());
      fsyncSync(dst);
    } finally { closeSync(dst); }
    linkSync(pending, join(root, filename));
    unlinkSync(pending);
  } finally { closeSync(src); }
}

// Portable, explicitly scoped, plaintext evidence. The encrypted database backup
// is the recovery artifact. Export never serializes credentials or suppression keys.
export function exportEvidence(db: Db, binding: Binding, path: string, originals: boolean) {
  publish(path, fd => db.transaction(() => {
    const src = source(db, binding);
    const hash = createHash("sha256");
    const append = (record: unknown) => {
      const bytes = Buffer.from(JSON.stringify(record) + "\n");
      hash.update(bytes);
      write(fd, bytes);
    };
    append({ schema: "ownrecall.evidence/1", binding: JSON.parse(src.binding), originals });
    let count = 0;
    const rows = db.stmt(`SELECT v.*,r.origin,s.name,s.plan FROM resources r
      JOIN versions h ON h.id=r.head JOIN versions v ON v.resource=r.id
      JOIN scans s ON s.id=v.scan WHERE r.source=? AND h.deleted=0 ORDER BY v.id`);
    for (const record of rows.iterate(src.id)) {
      const row = record as Version & { origin: Uint8Array; name: string; plan: string };
      const { item, original } = materialize(db, row);
      append({ origin: Buffer.from(row.origin).toString("hex"), scan: row.name,
        manifest: JSON.parse(row.plan).manifest, item,
        hasOriginal: !!original, ...(originals && original ? { original: original.toString("base64") } : {}) });
      count++;
    }
    write(fd, Buffer.from(JSON.stringify({ count, sha256: hash.digest("hex") }) + "\n"));
  }));
}
