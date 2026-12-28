import { stateDirectory, watchStateDirectory } from "./state-directory.ts";
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type Batch, type Binding, type Plan, origin, type Loss, type Receipt } from "@ownrecall/contract";
import { Db, type Profile, type Source, createDirectory, filename, requireThat } from "./database.ts";
import { bindingKey, ingest, mark, source, stageSnapshot, updateAccess, type Options } from "./writer.ts";
import { grant, keyBytes, type Grant } from "./reader.ts";
import { rebuild, verifyIndex, versionVerifier, type Version } from "./blocks.ts";
import { checkReadHistory, ownerMemory, checkForgetHistory, checkRestoreHistory, copyLimit, historyLimit,
  memoryCopyIssue, segmentCopy, verifySegments } from "./segments.ts";
import { exportEvidence, reviewOutput, seal, unsealForRestore } from "./files.ts";

export { filename as vaultFilename } from "./database.ts";
export { PublicationError } from "./files.ts";
export { matches, normalize, normalizedMatchIndex } from "./blocks.ts";
export { preview } from "./writer.ts";
export type { Options } from "./writer.ts";
export { searchReaders } from "./reader.ts";
export { copyLimit, historyLimit } from "./segments.ts";
export type { Reference, Evidence, Grant } from "./reader.ts";
export type { Profile } from "./database.ts";

// Optional local approval window. Both timestamps are in milliseconds.
// The monotonic deadline belongs to this process and must not be persisted.
type ReviewWindow = Readonly<{ issuedAt: number; expiresAt: number; monotonicEnd: number }>;

function reviewGuard(window: ReviewWindow | undefined) {
  if (window === undefined) return;
  const { issuedAt, expiresAt, monotonicEnd } = window;
  requireThat(Number.isSafeInteger(issuedAt) && Number.isSafeInteger(expiresAt) &&
    expiresAt > issuedAt && Number.isFinite(monotonicEnd), "invalid review window");
  return () => {
    const now = Date.now();
    requireThat(now >= issuedAt && now < expiresAt && performance.now() < monotonicEnd, "expired review");
  };
}

type Scope = { binding: Binding; key: string };
type Target = { id: number; origin: Uint8Array };
type Summary = { resources: number; revisions: number; chunks: number; logicalBytes: number;
  uniqueBytes: number; storedBytes: number; originalBytes: number; indexBytes: number };

// Owner-only optimistic check. Capture the actual dependencies while the
// report snapshot is pinned. Compare them together in a new read transaction.
// An unrelated import can change generation, even within the same binding.
// Conversely, a continuing scan can change a head without changing generation.
function watchHeads(db: Db, groups: Iterable<{ binding: Binding; keys: Iterable<string> }>) {
  requireThat(db.sql.isTransaction, "snapshot required");
  const meta = db.meta();
  const targets = Array.from(groups, ({ binding, keys }) => ({
    name: bindingKey(meta, binding), memory: ownerMemory(binding), keys: Array.from(keys, keyBytes),
  }));
  function observe() {
    requireThat(!db.meta().dirty, "owner maintenance required");
    return targets.map(({ name, keys, memory }) => {
      const src = db.one<Source>("SELECT * FROM sources WHERE binding=?", name);
      if (!src?.enabled) return null;
      if (memory) checkReadHistory(db, src);
      // Immutable version IDs are local to this open database. Forgetting
      // records and re-enabling sources also rotate the authorization epoch.
      return [src.id, src.epoch, ...keys.map(key => db.one<{ head: number }>(
        "SELECT head FROM resources WHERE source=? AND origin=?", src.id, key)?.head ?? null)];
    });
  }
  const expected = JSON.stringify(observe());
  return () => db.withReadSnapshot(() => JSON.stringify(observe()) === expected);
}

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

function openChecked(path: string, id: string, observeBinding?: string) {
  const db = new Db(path, undefined, false, id, observeBinding);
  try {
    const meta = db.meta();
    requireThat(meta.vault === id, "wrong vault");
    if (meta.dirty) db.transaction(() => {
      // A different opener may have finished rebuilding or changed the
      // profile while we waited for the writer lock.
      const current = db.meta();
      if (!current.dirty) return;
      rebuild(db, current.profile);
      db.run("UPDATE meta SET dirty=0");
    });
    return db;
  } catch (err) {
    db.sql.close();
    throw err;
  }
}

// A published database is already locked down even when no handle can be
// returned. This error never authorizes a retry or supplies a new stamp.
export class RestoreError extends Error {
  readonly published: boolean;
  readonly cleanupFailed: boolean;

  constructor(published: boolean, cleanupFailed: boolean, cause: unknown) {
    super(published ? "restore published before failure" : "restore staging cleanup failed", { cause });
    this.name = "RestoreError";
    this.published = published;
    this.cleanupFailed = cleanupFailed;
  }
}

// Only raised before the first UPDATE. An ordinary SQLite failure during
// COMMIT cannot be treated as a reliable rejection.
export class StaleBatchError extends Error {}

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

  // Single owner command. Even an initially disabled source can be
  // revoked again while this process is waiting for the writer lock.
  static enable(directory: string, id: string, binding: Binding): number {
    const root = resolve(directory);
    const db = openChecked(root, id, bindingKey({ vault: id }, binding));
    try {
      requireThat(db.openingSource, "unknown binding");
      return new Vault(root, db).#changeAccess(binding, true, undefined, db.openingSource).epoch;
    } finally { db.sql.close(); }
  }

  // Owner only. Keep the observation immutable across the host's credential
  // claim. Opening the writer first lets setup fail without consuming a claim.
  static previewEnableBatch(directory: string, id: string, bindings: readonly Binding[]) {
    requireThat(Array.isArray(bindings) && bindings.length > 0, "empty selection");
    const root = resolve(directory);
    const keys = Array.from(bindings, scope => bindingKey({ vault: id }, scope));
    requireThat(new Set(keys).size === keys.length, "duplicate binding");
    const view = new Db(root, undefined, true, id);
    function observe() {
      try {
        return view.withReadSnapshot(() => {
          const stamp = view.meta().stamp;
          requireThat(typeof stamp === "string" && /^[0-9a-f]{64}$/.test(stamp), "invalid stamp");
          const rows = keys.map(key => {
            const row = view.one<Source>("SELECT * FROM sources WHERE binding=?", key);
            requireThat(row && row.enabled === 0 && Number.isSafeInteger(row.epoch) &&
              row.epoch > 0 && Number.isSafeInteger(row.epoch + 1), "invalid selection");
            return Object.freeze(row);
          });
          return { stamp, rows: Object.freeze(rows) };
        });
      } finally { view.sql.close(); }
    }
    const { stamp, rows } = observe();
    function openWriter() {
      const db = new Db(root, undefined, false, id);
      function commit() {
        return db.transaction(() => {
          const meta = db.meta();
          if (meta.stamp !== stamp || meta.dirty) throw new StaleBatchError();
          for (const row of rows) {
            const current = db.one<Source>("SELECT * FROM sources WHERE binding=?", row.binding);
            if (!current || current.id !== row.id || current.epoch !== row.epoch ||
                current.enabled !== 0 || current.generation !== row.generation) throw new StaleBatchError();
          }
          for (const row of rows) updateAccess(db, row, true);
          return db.stamp();
        });
      }
      return Object.freeze({ commit, close: () => db.sql.close() });
    }
    return Object.freeze({ root, id, stamp, rows, openWriter });
  }

  static #openReader(directory: string, id: string) {
    const root = resolve(directory);
    const db = new Db(root, undefined, true);
    if (db.meta().vault !== id) {
      db.sql.close();
      throw new Error("wrong vault");
    }
    return new Vault(root, db);
  }

  // The stdio host never runs a migration or acquires a writable connection.
  static readOnly(directory: string, id: string) {
    const vault = Vault.#openReader(directory, id);
    return Object.freeze({ reader: vault.reader.bind(vault),
      withReadSnapshot: vault.withReadSnapshot.bind(vault), close: vault.close.bind(vault) });
  }

  // Local owner only. Rechecking a preview also needs receipts and import state.
  static inspectOwner(directory: string, id: string) {
    const vault = Vault.#openReader(directory, id);
    return Object.freeze({
      reader: vault.reader.bind(vault), withReadSnapshot: vault.withReadSnapshot.bind(vault),
      stateReader: (binding: Binding, options: Grant, mode: "joined" | "snapshot" | "fifo") => {
        requireThat(mode === "joined" || mode === "snapshot" || mode === "fifo", "invalid study mode");
        return grant(vault.#db, binding, options, mode);
      },
      ownerInventory: vault.ownerInventory.bind(vault),
      stateDirectory: (approved: readonly Binding[]) => stateDirectory(vault.#db, approved),
      watchStateDirectory: (approved: readonly Binding[]) => watchStateDirectory(vault.#db, approved),
      watchHeads: (groups: Parameters<typeof watchHeads>[1]) => watchHeads(vault.#db, groups),
      // Owner observation only. No grant, content or pending transaction is exposed.
      accessStatus: (binding: Binding) => vault.#db.readGrant(() => {
        const row = vault.#db.one<Pick<Source, "enabled" | "epoch">>(
          "SELECT enabled,epoch FROM sources WHERE binding=?", bindingKey(vault.#db.meta(), binding));
        requireThat(row, "unknown binding");
        requireThat((row.enabled === 0 || row.enabled === 1) && Number.isSafeInteger(row.epoch) && row.epoch > 0,
          "invalid source state");
        return { enabled: row.enabled === 1, epoch: row.epoch };
      }),
      memoryCopyIssue: (binding?: Binding) => vault.#db.readGrant(() =>
        memoryCopyIssue(vault.#db, binding === undefined ? undefined : bindingKey(vault.#db.meta(), binding))),
      snapshotStatus: vault.snapshotStatus.bind(vault), checkpoint: vault.checkpoint.bind(vault),
      logTail: vault.logTail.bind(vault), stamp: vault.stamp.bind(vault), close: vault.close.bind(vault),
    });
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
  commitSnapshot(inputPlan: Plan, batches: readonly Batch[], inputOptions: Options & { reviewWindow?: ReviewWindow },
    expectedStamp: string, tail?: object) {
    const validate = reviewGuard(inputOptions.reviewWindow);
    const db = this.#db;
    const { plan, options, staged } = stageSnapshot(db, inputPlan, batches, inputOptions);
    return db.transaction(() => {
      // BEGIN IMMEDIATE may have waited for another process. A late failure
      // after applying the batches must roll back registration and receipts too.
      validate?.();
      const meta = db.meta();
      requireThat(meta.stamp === expectedStamp, "stale preview");
      db.run("INSERT OR IGNORE INTO sources(binding) VALUES(?)", bindingKey(meta, plan.binding));
      const src = source(db, plan.binding, plan.policyEpoch);
      requireThat(options.generation === src.generation + 1, "stale snapshot generation");
      const receipts = staged.map(apply => apply());
      db.run("DELETE FROM log_tails WHERE source=?", src.id);
      if (tail) db.run("INSERT INTO log_tails VALUES(?,?,?,?)", src.id, src.epoch, options.generation,
        JSON.stringify(tail));
      validate?.();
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
  setAccess(binding: Binding, enabled: boolean, expectedStamp?: string): number {
    return this.#changeAccess(binding, enabled, expectedStamp).epoch;
  }

  // The owner must bind verification to this exact transaction. Reading
  // stamp() after setAccess() could instead pick up another writer's commit.
  setAccessStamped(binding: Binding, enabled: boolean, expectedStamp: string) {
    requireThat(typeof expectedStamp === "string" && /^[0-9a-f]{64}$/.test(expectedStamp), "invalid stamp");
    return this.#changeAccess(binding, enabled, expectedStamp);
  }

  #changeAccess(binding: Binding, enabled: boolean, expectedStamp?: string, expected?: Source) {
    const db = this.#db;
    requireThat(typeof enabled === "boolean", "invalid access");
    return db.transaction(() => {
      // A grant based on an earlier observation must not undo a revocation
      // committed between preview and acquisition of the writer lock.
      const meta = db.meta();
      requireThat(expectedStamp === undefined || meta.stamp === expectedStamp, "outdated live vault");
      const key = bindingKey(meta, binding);
      const row = db.one<Source>("SELECT * FROM sources WHERE binding=?", key);
      requireThat(row, "unknown binding");
      if (expected) {
        requireThat(row.id === expected.id && row.binding === expected.binding && row.epoch === expected.epoch &&
          row.enabled === expected.enabled && row.generation === expected.generation, "stale enable");
      }
      return { epoch: updateAccess(db, row, enabled), stamp: db.stamp() };
    });
  }

  withReadSnapshot<T>(action: () => T): T { return this.#db.withReadSnapshot(action); }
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
      checkForgetHistory(db, src.id);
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
    requireThat(!db.sql.isTransaction, "cannot compact during a transaction");
    db.sql.exec("INSERT INTO terms(terms) VALUES('optimize'); VACUUM");
    this.checkpointWal();
  }

  checkpointWal() {
    const result = this.#db.one<{ busy: number }>("PRAGMA wal_checkpoint(TRUNCATE)");
    requireThat(result?.busy === 0, "checkpoint busy");
  }

  // Owner inventory for local setup. Do not expose aliases or topic names on
  // readOnly(). No source payloads, disabled ledger contents or raw keys.
  ownerInventory(memory: Binding) {
    const db = this.#db;
    return db.readGrant(() => {
      const key = bindingKey(db.meta(), memory);
      requireThat(ownerMemory(memory), "invalid ledger");
      const sources = db.all<Source>("SELECT id,binding,enabled,epoch,generation FROM sources ORDER BY id");
      const topics = db.all<{ topic: string; events: number }>(
        `SELECT r.native AS topic,count(*) AS events FROM sources s
          JOIN resources r ON r.source=s.id JOIN versions v ON v.resource=r.id
          WHERE s.binding=? AND s.enabled=1 AND r.stream='topics'
          GROUP BY r.id ORDER BY r.native`, key);
      return { sources: sources.map(s => ({ binding: JSON.parse(s.binding) as Binding,
        enabled: s.enabled === 1, epoch: s.epoch, generation: s.generation })), topics };
    });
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

  verify() { return this.#verify(false); }

  // The owner CLI promises a recoverable ledger before creating any files.
  // Keep forensic snapshots via the lower-level backup method available.
  verifyForBackup() { return this.#verify(true); }

  #verify(forBackup: boolean) {
    const db = this.#db;
    return db.transaction(() => {
      // FTS5 may retain pre-rebuild segments and configuration across
      // commits from another connection. Check the stored configuration,
      // then run the FTS command before SQLite walks virtual tables.
      requireThat(db.one("SELECT 1 FROM terms_config WHERE k='version' AND v IN (4,5)") &&
        db.one("SELECT 1 FROM terms_config WHERE k='secure-delete' AND v=1"), "invalid search configuration");
      db.sql.exec("INSERT INTO terms(terms) VALUES('integrity-check')");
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
      let count = 0;
      const verifyVersion = versionVerifier(db);
      for (const record of db.stmt(`SELECT v.*,r.origin,r.native,r.stream,s.binding,p.native parentNative
          FROM versions v JOIN resources r ON v.resource=r.id JOIN sources s ON r.source=s.id
          LEFT JOIN resources p ON p.id=r.parent`).iterate()) {
        const row = record as Version & { binding: string; origin: Uint8Array;
          native: string; stream: string; parentNative: string | null };
        const item = verifyVersion(row);
        requireThat(origin(JSON.parse(row.binding), item) === Buffer.from(row.origin).toString("hex") &&
          item.nativeId === row.native && item.stream === row.stream && item.revision === row.revision &&
          (item.op === "delete" || item.parentId === row.parentNative) &&
          row.deleted === +(item.op === "delete"), "invalid reference");
        count++;
      }
      if (db.segmented) verifySegments(db);
      verifyIndex(db);
      if (forBackup) checkRestoreHistory(db);
      return count;
    });
  }

  reviewOutput(binding: Binding) { return reviewOutput(this.#db, binding); }

  export(binding: Binding, path: string, includeOriginals = false) {
    requireThat(typeof includeOriginals === "boolean", "invalid export");
    exportEvidence(this.#db, binding, path, includeOriginals);
  }

  get memoryHistoryLimit() { return this.#db.segmented ? copyLimit : historyLimit; }

  stamp(): string { return this.#db.meta().stamp; }
  backup(path: string, key: Uint8Array) { return seal(this.#db, this.#root, path, key); }
  static newBackupKey() { return randomBytes(32); }

  static restore(directory: string, id: string, path: string, key: Uint8Array, currentStamp: string) {
    return Vault.#restore(directory, id, path, key, currentStamp, false);
  }

  // Research-only, explicit copy. Never change an existing vault in place.
  static restoreSegmented(directory: string, id: string, path: string, key: Uint8Array, currentStamp: string) {
    return Vault.#restore(directory, id, path, key, currentStamp, true);
  }

  static #restore(directory: string, id: string, path: string, key: Uint8Array, currentStamp: string, segment: boolean) {
    requireThat(typeof currentStamp === "string" && /^[0-9a-f]{64}$/.test(currentStamp), "stale snapshot");
    const root = resolve(directory);
    // Stage privately. Nothing is published until authentication, freshness,
    // source lockout, full verification and search reconstruction all succeed.
    const scratch = mkdtempSync(join(dirname(root), ".restore-"));
    let failure: { cause: unknown } | undefined;
    try {
      unsealForRestore(scratch, path, key);
      const recovered = Vault.open(scratch, id);
      try {
        requireThat(recovered.stamp() === currentStamp, "stale snapshot");
        recovered.verify();
        recovered.#db.transaction(() => {
          if (segment) {
            segmentCopy(recovered.#db);
            verifySegments(recovered.#db);
          } else checkRestoreHistory(recovered.#db);
          recovered.#db.run("UPDATE sources SET enabled=0, epoch=epoch+1");
          recovered.#db.stamp();
        });
        recovered.checkpointWal();
      } finally { recovered.close(); }
      requireThat(!lstatSync(root, { throwIfNoEntry: false }), "target exists");
      mkdirSync(root, { mode: 0o700 });
      renameSync(join(scratch, filename), join(root, filename));
    } catch (cause) { failure = { cause }; }

    // Open the final handle only after cleanup. A failing finally block
    // would otherwise lose that handle or mask a failed freshness check.
    try { rmSync(scratch, { recursive: true, force: true }); }
    catch (cleanup) { throw new RestoreError(!failure, true, failure ? failure.cause : cleanup); }
    if (failure) throw failure.cause;
    try { return Vault.open(root, id); }
    catch (cause) { throw new RestoreError(true, false, cause); }
  }
}
