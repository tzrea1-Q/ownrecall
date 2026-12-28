import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import {
  closeSync, fstatSync, fsyncSync, linkSync, mkdtempSync, openSync, readSync, rmSync, statSync, unlinkSync, writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Db, filename, requireThat } from "./database.ts";
import { materialize, type Version } from "./blocks.ts";
import { checkHistory, ownerMemory } from "./segments.ts";
import { defaultLifetime, lookUp, type Reference } from "./reader.ts";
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

// Only the running publisher can report whether link() returned. Never
// reconstruct the outcome later from a matching filename or link count.
export class PublicationError extends Error {
  readonly linked: boolean;
  readonly cleanupFailed: boolean;
  readonly outputCleanupFailed: boolean;
  readonly snapshotCleanupFailed: boolean;
  readonly code: string | undefined;

  constructor(linked: boolean, outputCleanupFailed: boolean, cause: unknown, snapshotCleanupFailed = false) {
    super(linked ? "output linked before failure" : "output not linked, staging cleanup failed", { cause });
    this.name = "PublicationError";
    this.linked = linked;
    this.outputCleanupFailed = outputCleanupFailed;
    this.snapshotCleanupFailed = snapshotCleanupFailed;
    this.cleanupFailed = outputCleanupFailed || snapshotCleanupFailed;
    const code = (cause as NodeJS.ErrnoException | null)?.code;
    this.code = typeof code === "string" ? code : undefined;
  }
}

// Stage in the destination filesystem. link() refuses to overwrite an existing path.
function publish<T>(path: string, emit: (fd: number) => T,
    finalize: (link: () => void, staged: T) => void = link => link()) {
  const scratch = privateTemp(dirname(path));
  const file = join(scratch, "pending");
  let linked = false;
  let failure: { cause: unknown } | undefined;
  try {
    const fd = openSync(file, "wx", 0o600);
    let staged: T;
    try {
      staged = emit(fd);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    finalize(() => {
      linkSync(file, path);
      linked = true;
    }, staged);
  } catch (cause) { failure = { cause }; }

  try { rmSync(scratch, { recursive: true, force: true }); }
  catch (cleanup) {
    // A secondary cleanup error must not hide ENOSPC, EEXIST, etc.
    throw new PublicationError(linked, true, failure ? failure.cause : cleanup);
  }
  if (failure) {
    if (linked) throw new PublicationError(true, false, failure.cause);
    throw failure.cause;
  }
}

// Owner only. Bind delivery before the first search. Check actual page
// revisions so a missing hit can still be omitted from an incomplete page.
export function reviewOutput(db: Db, input: Binding) {
  const binding = structuredClone(input);
  const epoch = source(db, binding).epoch;
  const until = performance.now() + defaultLifetime;
  function verify(refs: readonly Reference[]) {
    const src = source(db, binding, epoch);
    for (const { key, revision } of refs) {
      requireThat(lookUp(db, src.id, key)?.revision === revision, "review results changed");
    }
    requireThat(performance.now() < until, "grant expired");
  }
  function check(refs: readonly Reference[]) {
    db.transaction(() => verify(refs), false);
  }
  return {
    check,
    publish(path: string, html: string, refs: readonly Reference[]) {
      check(refs);
      // Do not block revocation during staging or fsync. Only serialize
      // the final checks and the no-replace link with other writers.
      publish(path, fd => write(fd, Buffer.from(html)), link => db.transaction(() => {
        verify(refs);
        link();
      }));
    },
  };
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

function transform(fd: number, bytes: number, consume: (data: Buffer) => void) {
  requireThat(Number.isSafeInteger(bytes) && bytes >= 0 && bytes < 2 ** 36 - 32, "invalid snapshot size");
  while (bytes > 0) {
    const block = readBytes(fd, Math.min(bytes, 1024 * 1024));
    consume(block);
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
  let result: { stamp: string } | { cause: unknown };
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
      try { transform(src, statSync(snapshot).size, b => write(fd, cipher.update(b))); }
      finally { closeSync(src); }
      write(fd, cipher.final());
      write(fd, cipher.getAuthTag());
    });
    result = { stamp };
  } catch (cause) { result = { cause }; }

  // The plaintext snapshot and the output staging file are independent.
  // Keep the first failure and never turn a lost acknowledgement into a
  // replacement freshness credential.
  try { rmSync(scratch, { recursive: true, force: true }); }
  catch (cleanup) {
    if ("stamp" in result) throw new PublicationError(true, false, cleanup, true);
    const { cause } = result;
    if (cause instanceof PublicationError) {
      throw new PublicationError(cause.linked, cause.outputCleanupFailed, cause.cause, true);
    }
    throw new PublicationError(false, false, cause, true);
  }
  if ("cause" in result) throw result.cause;
  return result.stamp;
}

// Both paths authenticate the whole archive before allowing SQLite access.
function snapshotDecoder(src: number, size: number, key: Uint8Array) {
  requireThat(readBytes(src, header.length).equals(header), "unknown snapshot");
  const iv = readBytes(src, 12);
  const decoder = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: tagBytes });
  decoder.setAAD(header);
  return (emit: (bytes: Buffer) => void) => {
    transform(src, size - header.length - iv.length - tagBytes, block => emit(decoder.update(block)));
    decoder.setAuthTag(readBytes(src, tagBytes));
    emit(decoder.final());
  };
}

// Internal research helper only. A match cannot authorize publication.
export function checkSnapshot(path: string, key: Uint8Array, id: string, stamp: string) {
  keyCheck(key);
  requireThat(typeof Reflect.get(DatabaseSync.prototype, "deserialize") === "function",
    "in-memory preflight unavailable");
  const src = openSync(path, "r");
  let raw: Buffer | undefined;
  try {
    const info = fstatSync(src);
    requireThat(info.isFile() && info.size <= 16 * 1024 * 1024, "preflight size limit");
    const decode = snapshotDecoder(src, info.size, key);
    const data = Buffer.alloc(info.size);
    raw = data;
    let offset = 0;
    decode(part => {
      offset += part.copy(data, offset);
      part.fill(0);
    });
    const db = new DatabaseSync(":memory:");
    try {
      // The pinned type definitions predate this optional runtime method.
      (db as DatabaseSync & { deserialize(bytes: Uint8Array): void }).deserialize(data.subarray(0, offset));
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA query_only=ON");
      const meta = db.prepare("SELECT vault, stamp FROM meta WHERE id=1").get();
      requireThat(meta?.vault === id, "wrong vault");
      requireThat(meta.stamp === stamp, "stale snapshot");
    } finally { db.close(); }
  } finally {
    raw?.fill(0);
    closeSync(src);
  }
}

// root is newly created by the caller. Never open unauthenticated bytes in SQLite.
function decrypt(root: string, path: string, key: Uint8Array) {
  keyCheck(key);
  const src = openSync(path, "r");
  const pending = join(root, "unauthenticated");
  try {
    const decode = snapshotDecoder(src, fstatSync(src).size, key);
    const dst = openSync(pending, "wx", 0o600);
    try {
      decode(part => write(dst, part));
      fsyncSync(dst);
    } finally { closeSync(dst); }
    return pending;
  } finally { closeSync(src); }
}

function expose(root: string, pending: string) {
  linkSync(pending, join(root, filename));
  unlinkSync(pending);
}

// Internal historical research only. Verification of original grant proofs
// requires the unchanged snapshot. The owner recovery path must lock it first.
export function unseal(root: string, path: string, key: Uint8Array) {
  expose(root, decrypt(root, path, key));
}

export function unsealForRestore(root: string, path: string, key: Uint8Array) {
  const pending = decrypt(root, path, key);
  // A killed verifier can strand the scratch directory. Until this commit
  // the file must have a name that no supported client opens as a vault.
  // Leave the stamp and epochs intact for freshness and history checks.
  const copy = new DatabaseSync(pending, { allowExtension: false });
  try {
    copy.exec("PRAGMA trusted_schema=OFF; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
    copy.exec("BEGIN IMMEDIATE");
    copy.exec("UPDATE sources SET enabled=0");
    requireThat(!copy.prepare("SELECT 1 FROM sources WHERE enabled IS NOT 0").get(), "source lockout");
    copy.exec("COMMIT");
  } finally { copy.close(); }
  expose(root, pending);
}

// Portable, explicitly scoped, plaintext evidence. The encrypted database backup
// is the recovery artifact. Export never serializes credentials or suppression keys.
export function exportEvidence(db: Db, input: Binding, path: string, originals: boolean) {
  const binding = structuredClone(input);
  function state() {
    const src = source(db, binding);
    if (ownerMemory(JSON.parse(src.binding))) checkHistory(db, src);
    // A scan can advance through multiple batches within one generation.
    const scan = db.one<{ cursor: number; state: string }>(
      "SELECT cursor,state FROM scans WHERE source=? AND generation=?", src.id, src.generation);
    return { ...src, cursor: scan?.cursor, state: scan?.state };
  }
  publish(path, fd => db.transaction(() => {
    const src = state();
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
    return src;
  }, false), (link, staged) => db.transaction(() => {
    const current = state();
    requireThat(current.id === staged.id && current.epoch === staged.epoch &&
      current.generation === staged.generation && current.cursor === staged.cursor &&
      current.state === staged.state, "export changed");
    link();
  }));
}
