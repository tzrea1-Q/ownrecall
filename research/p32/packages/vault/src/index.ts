import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type Batch, type Binding, type Plan, origin, type Loss, type Receipt } from "@ownrecall/contract";
import { Db, type Profile, type Source, createDirectory, filename, requireThat } from "./database.ts";
import { bindingKey, ingest, mark, source, stageBatch, type Options } from "./writer.ts";
import { grant, keyBytes, type Grant } from "./reader.ts";
import { materialize, rebuild, type Version } from "./blocks.ts";
import { exportEvidence, seal, unseal } from "./files.ts";

export { matches, normalize } from "./blocks.ts";
export { preview } from "./writer.ts";
export type { Options } from "./writer.ts";
export type { Reference, Evidence, Grant } from "./reader.ts";
export type { Profile } from "./database.ts";

type Scope = { binding: Binding; key: string };
type Target = { id: number; origin: Uint8Array };
type Summary = { resources: number; revisions: number; chunks: number; logicalBytes: number;
  uniqueBytes: number; storedBytes: number; originalBytes: number; indexBytes: number };

function affected(db: Db, scope: Scope) {
  const src = db.one<Source>("SELECT * FROM sources WHERE binding=?", bindingKey(db.meta(), scope.binding));
  requireThat(src, "unknown binding");
  const rows = db.all<Target>(`WITH RECURSIVE affected(id) AS (
    SELECT id FROM resources WHERE source=? AND origin=?
    UNION SELECT r.id FROM resources r JOIN affected a ON r.parent=a.id
  ) SELECT id,origin FROM resources WHERE id IN affected ORDER BY id`, src.id, keyBytes(scope.key));
  requireThat(rows.length, "unknown resource");
  return { rows, src };
}

function size(path: string) {
  try { return statSync(path).size; }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw err;
  }
}

function openChecked(path: string, id: string) {
  const db = new Db(path, undefined, false, id);
  try {
    const meta = db.meta();
    requireThat(meta.vault === id, "wrong vault");
    if (meta.dirty) db.transaction(() => {
      rebuild(db, meta.profile);
      db.run("UPDATE meta SET dirty=0");
    });
    return db;
  } catch (err) {
    db.sql.close();
    throw err;
  }
}

export class Vault {
  readonly #root: string;
  readonly #db: Db;

  private constructor(root: string, db: Db) {
    this.#root = root;
    this.#db = db;
  }

  static create(directory: string, id: string, profile: Profile = "balanced") {
    const root = resolve(directory);
    requireThat(typeof id === "string" && !/\p{Surrogate}/u.test(id) && /^[^\s\u0000-\u001f\u007f]{1,256}$/u.test(id), "invalid vault");
    requireThat(["balanced", "archive", "plain", "dedup"].includes(profile), "invalid profile");
    createDirectory(root);
    const db = new Db(root, { vault: id, profile });
    db.run("UPDATE meta SET dirty=0");
    return new Vault(root, db);
  }

  static open(directory: string, id: string) {
    const root = resolve(directory);
    return new Vault(root, openChecked(root, id));
  }

  // The stdio host never runs a migration or acquires a writable connection.
  static readOnly(directory: string, id: string) {
    const root = resolve(directory);
    const db = new Db(root, undefined, true);
    if (db.meta().vault !== id) {
      db.sql.close();
      throw new Error("wrong vault");
    }
    const vault = new Vault(root, db);
    return Object.freeze({ reader: vault.reader.bind(vault), close: vault.close.bind(vault) });
  }

  close() { this.#db.sql.close(); }

  snapshotStatus(binding: Binding) {
    const db = this.#db;
    const row = db.one<Source>("SELECT * FROM sources WHERE binding=?", bindingKey(db.meta(), binding));
    if (!row) return undefined;
    requireThat(row.enabled, "source denied");
    return { epoch: row.epoch, generation: row.generation };
  }

  logTail(binding: Binding): unknown {
    const db = this.#db;
    const src = source(db, binding);
    const row = db.one<{ metadata: string }>(
      "SELECT metadata FROM log_tails WHERE source=? AND epoch=? AND generation=?",
      src.id, src.epoch, src.generation);
    return row && JSON.parse(row.metadata);
  }

  // A reviewed offline snapshot is all-or-nothing, including registration.
  commitSnapshot(plan: Plan, batches: readonly Batch[], options: Options, expectedStamp: string, tail?: object) {
    const db = this.#db;
    const staged = batches.map(b => stageBatch(db, plan, b, options));
    return db.transaction(() => {
      const meta = db.meta();
      requireThat(meta.stamp === expectedStamp, "stale preview");
      requireThat(batches.length && batches[0]!.from === 0 && batches.every((b, i) =>
        b.state === (i === batches.length - 1 ? "complete" : "more")), "incomplete snapshot");
      db.run("INSERT OR IGNORE INTO sources(binding) VALUES(?)", bindingKey(meta, plan.binding));
      const src = source(db, plan.binding, plan.policyEpoch);
      requireThat(options.generation === src.generation + 1, "stale snapshot generation");
      const receipts = staged.map(apply => apply());
      db.run("DELETE FROM log_tails WHERE source=?", src.id);
      if (tail) db.run("INSERT INTO log_tails VALUES(?,?,?,?)", src.id, src.epoch, options.generation,
        JSON.stringify(tail));
      return receipts;
    });
  }

  register(binding: Binding): number {
    const db = this.#db;
    return db.transaction(() => {
      const key = bindingKey(db.meta(), binding);
      const result = db.run("INSERT OR IGNORE INTO sources(binding) VALUES(?)", key);
      if (result.changes) db.stamp();
      return source(db, binding).epoch;
    });
  }

  // Changes invalidate all capabilities for this source, including after re-enable.
  setAccess(binding: Binding, enabled: boolean): number {
    const db = this.#db;
    requireThat(typeof enabled === "boolean", "invalid access");
    return db.transaction(() => {
      const result = db.one<{ epoch: number }>(
        "UPDATE sources SET epoch=epoch+1,enabled=? WHERE binding=? RETURNING epoch",
        +enabled, bindingKey(db.meta(), binding));
      requireThat(result, "unknown binding");
      db.stamp();
      return result.epoch;
    });
  }

  reader(binding: Binding, options?: Grant) { return grant(this.#db, binding, options); }
  commit(plan: unknown, batch: unknown, options: Options): Receipt {
    return ingest(this.#db, plan, batch, options);
  }

  checkpoint(binding: Binding, scan: string) {
    const db = this.#db;
    return db.transaction(() => {
      const src = source(db, binding);
      return db.one<{ cursor: number; state: string; generation: number; prefix: string | null }>(
        "SELECT cursor,state,generation,prefix FROM scans WHERE source=? AND name=?", src.id, scan);
    }, false);
  }

  losses(binding: Binding, scan: string, start: number): Loss[] | undefined {
    const db = this.#db;
    return db.transaction(() => {
      const src = source(db, binding);
      const row = db.one<{ losses: string }>(`SELECT losses FROM receipts b JOIN scans s ON s.id=b.scan
        WHERE s.source=? AND s.name=? AND b.start=?`, src.id, scan, start);
      return row && JSON.parse(row.losses);
    }, false);
  }

  previewForget(scope: Scope) {
    const db = this.#db;
    return db.transaction(() => {
      const { rows } = affected(db, scope);
      return { key: scope.key, count: rows.length, stamp: db.meta().stamp };
    }, false);
  }

  forget(scope: Scope, confirmation: { key: string; count: number; stamp: string }) {
    const db = this.#db;
    return db.transaction(() => {
      const meta = db.meta();
      const { rows, src } = affected(db, scope);
      requireThat(confirmation.stamp === meta.stamp && scope.key === confirmation.key &&
        confirmation.count === rows.length, "stale forget preview");
      for (const row of rows) {
        db.run("INSERT INTO suppressed VALUES(?)", mark(meta.secret, Buffer.from(row.origin)));
        db.run("DELETE FROM resources WHERE id=?", row.id);
      }
      // Locator strings can carry identifying information. Retain only aggregate
      // loss categories on this source once an object has been forgotten.
      db.run(`UPDATE receipts SET losses=(SELECT json_group_array(json_set(value,'$.locator','removed'))
        FROM json_each(receipts.losses)) WHERE scan IN (SELECT id FROM scans WHERE source=?)`, src.id);
      db.run("DELETE FROM log_tails WHERE source=?", src.id);
      db.run("DELETE FROM pending WHERE scan IN (SELECT id FROM scans WHERE source=?)", src.id);
      db.run("DELETE FROM chunks WHERE NOT EXISTS(SELECT 1 FROM parts WHERE chunk=chunks.id)");
      db.run("UPDATE sources SET epoch=epoch+1 WHERE id=?", src.id);
      rebuild(db, meta.profile);
      db.stamp();
      return { removed: rows.length, epoch: src.epoch + 1 };
    });
  }

  reindex(indexed = true) {
    const db = this.#db;
    db.transaction(() => {
      const current = db.meta().profile;
      const profile = indexed ? (current === "archive" ? "balanced" : current) : "archive";
      requireThat(indexed || current === "balanced" || current === "archive", "benchmark profile");
      rebuild(db, profile);
      db.run("UPDATE meta SET profile=?,dirty=0", profile);
    });
  }

  compact() {
    const db = this.#db;
    db.sql.exec("INSERT INTO terms(terms) VALUES('optimize'); VACUUM");
    this.checkpointWal();
  }

  checkpointWal() {
    const result = this.#db.one<{ busy: number }>("PRAGMA wal_checkpoint(TRUNCATE)");
    requireThat(result?.busy === 0, "checkpoint busy");
  }

  stats() {
    const db = this.#db;
    const row = db.one<Summary>(`SELECT
      (SELECT count(*) FROM resources) resources, (SELECT count(*) FROM versions) revisions,
      (SELECT count(*) FROM chunks) chunks,
      (SELECT coalesce(sum(bytes),0) FROM parts JOIN chunks c ON c.id=parts.chunk) logicalBytes,
      (SELECT coalesce(sum(bytes),0) FROM chunks) uniqueBytes,
      (SELECT coalesce(sum(length(data)),0) FROM chunks) storedBytes,
      (SELECT coalesce(sum(bytes),0) FROM chunks WHERE original=1) originalBytes,
      (SELECT coalesce(sum(pgsize),0) FROM dbstat WHERE name GLOB 'terms_*') indexBytes`)!;
    const path = join(this.#root, filename);
    return { ...row, profile: db.meta().profile, databaseBytes: size(path),
      walBytes: size(path + "-wal"), shmBytes: size(path + "-shm") };
  }

  verify() {
    const db = this.#db;
    return db.transaction(() => {
      requireThat(db.one<{ integrity_check: string }>("PRAGMA integrity_check")?.integrity_check === "ok" &&
        !db.one("PRAGMA foreign_key_check"), "database integrity failure");
      requireThat(!db.one(`SELECT 1 FROM resources r LEFT JOIN versions v ON v.id=r.head
        WHERE v.resource IS NOT r.id OR r.head != (SELECT max(id) FROM versions WHERE resource=r.id)`),
        "invalid head");
      requireThat(!db.one(`SELECT 1 FROM resources r JOIN resources p ON p.id=r.parent
        WHERE p.source != r.source OR p.stream != r.stream`), "invalid parent");
      requireThat(!db.one(`SELECT 1 FROM versions v JOIN resources r ON r.id=v.resource
        JOIN scans s ON s.id=v.scan LEFT JOIN receipts b ON b.scan=v.scan AND b.start=v.start
        WHERE s.source != r.source OR b.scan IS NULL`), "invalid provenance");
      requireThat(!db.one(`SELECT 1 FROM scans s JOIN sources a ON s.source=a.id
        LEFT JOIN receipts b ON b.scan=s.id AND b.start=(SELECT max(start) FROM receipts WHERE scan=s.id)
        WHERE b.scan IS NULL OR json_extract(b.receipt,'$.next') IS NOT s.cursor
          OR json_extract(b.receipt,'$.state') IS NOT s.state
          OR json_extract(s.plan,'$.binding') IS NOT a.binding
          OR json_extract(s.plan,'$.scan') IS NOT s.name`), "invalid checkpoint");
      db.sql.exec("INSERT INTO terms(terms) VALUES('integrity-check')");
      let count = 0;
      for (const record of db.stmt(`SELECT v.*,r.origin,r.native,r.stream,s.binding,p.native parentNative
          FROM versions v JOIN resources r ON v.resource=r.id JOIN sources s ON r.source=s.id
          LEFT JOIN resources p ON p.id=r.parent`).iterate()) {
        const row = record as Version & { binding: string; origin: Uint8Array;
          native: string; stream: string; parentNative: string | null };
        const { item } = materialize(db, row);
        requireThat(origin(JSON.parse(row.binding), item) === Buffer.from(row.origin).toString("hex") &&
          item.nativeId === row.native && item.stream === row.stream && item.revision === row.revision &&
          (item.op === "delete" || item.parentId === row.parentNative) &&
          row.deleted === +(item.op === "delete"), "invalid reference");
        count++;
      }
      return count;
    });
  }

  export(binding: Binding, path: string, includeOriginals = false) {
    requireThat(typeof includeOriginals === "boolean", "invalid export");
    exportEvidence(this.#db, binding, path, includeOriginals);
  }

  stamp(): string { return this.#db.meta().stamp; }
  backup(path: string, key: Uint8Array) { return seal(this.#db, this.#root, path, key); }
  static newBackupKey() { return randomBytes(32); }

  static restore(directory: string, id: string, path: string, key: Uint8Array, currentStamp: string) {
    const root = resolve(directory);
    // Stage privately. Nothing is published until authentication, freshness,
    // source lockout, full verification and search reconstruction all succeed.
    const scratch = mkdtempSync(join(dirname(root), ".restore-"));
    try {
      unseal(scratch, path, key);
      const recovered = Vault.open(scratch, id);
      try {
        requireThat(currentStamp && recovered.stamp() === currentStamp, "stale snapshot");
        recovered.verify();
        recovered.#db.transaction(() => {
          recovered.#db.run("UPDATE sources SET enabled=0, epoch=epoch+1");
          recovered.#db.stamp();
        });
        recovered.checkpointWal();
      } finally { recovered.close(); }
      requireThat(!lstatSync(root, { throwIfNoEntry: false }), "target exists");
      mkdirSync(root, { mode: 0o700 });
      renameSync(join(scratch, filename), join(root, filename));
      return Vault.open(root, id);
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }
}
