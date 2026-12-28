import type { Item } from "@ownrecall/contract";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import { hash, randomBytes } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";

export type Profile = "balanced" | "archive" | "dedup" | "plain";
export type Meta = { vault: string; profile: Profile; stamp: string; secret: Uint8Array; dirty: number };
export type Source = { id: number; binding: string; epoch: number; enabled: number; generation: number };

export function requireThat(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
export function sha(bytes: Uint8Array | string): Buffer {
  return hash("sha256", bytes, "buffer");
}
export function freshStamp() { return randomBytes(32).toString("hex"); }

const migrations = [
  `CREATE TABLE meta(
    id INTEGER PRIMARY KEY CHECK(id=1), vault TEXT NOT NULL, profile TEXT NOT NULL,
    stamp TEXT NOT NULL, secret BLOB NOT NULL
  ) STRICT;
  CREATE TABLE sources(
    id INTEGER PRIMARY KEY, binding TEXT UNIQUE NOT NULL,
    epoch INTEGER NOT NULL DEFAULT 1, enabled INTEGER NOT NULL DEFAULT 1,
    generation INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE scans(
    id INTEGER PRIMARY KEY, source INTEGER NOT NULL REFERENCES sources,
    name TEXT NOT NULL, generation INTEGER NOT NULL, plan TEXT NOT NULL,
    cursor INTEGER NOT NULL DEFAULT 0, prefix TEXT, state TEXT NOT NULL DEFAULT 'more',
    UNIQUE(source,name), UNIQUE(source,generation)
  ) STRICT;
  CREATE TABLE receipts(
    scan INTEGER NOT NULL REFERENCES scans, start INTEGER NOT NULL,
    receipt TEXT NOT NULL, extra BLOB NOT NULL, losses TEXT NOT NULL, PRIMARY KEY(scan,start)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE pending(
    scan INTEGER NOT NULL REFERENCES scans, mark BLOB NOT NULL, PRIMARY KEY(scan,mark)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE resources(
    id INTEGER PRIMARY KEY, source INTEGER NOT NULL REFERENCES sources,
    origin BLOB NOT NULL UNIQUE, stream TEXT NOT NULL, native TEXT NOT NULL,
    parent INTEGER REFERENCES resources DEFERRABLE INITIALLY DEFERRED,
    head INTEGER REFERENCES versions DEFERRABLE INITIALLY DEFERRED
  ) STRICT;
  CREATE INDEX children ON resources(parent);
  CREATE INDEX by_source ON resources(source);
  CREATE TABLE versions(
    id INTEGER PRIMARY KEY, resource INTEGER NOT NULL REFERENCES resources ON DELETE CASCADE,
    revision TEXT NOT NULL, header TEXT NOT NULL, digest BLOB NOT NULL,
    deleted INTEGER NOT NULL, scan INTEGER NOT NULL REFERENCES scans, start INTEGER NOT NULL,
    UNIQUE(resource,revision)
  ) STRICT;
  CREATE TABLE chunks(
    id INTEGER PRIMARY KEY, digest BLOB NOT NULL, original INTEGER NOT NULL,
    bytes INTEGER NOT NULL, codec INTEGER NOT NULL, data BLOB NOT NULL
  ) STRICT;
  CREATE INDEX by_hash ON chunks(original,digest);
  CREATE TABLE parts(
    version INTEGER NOT NULL REFERENCES versions ON DELETE CASCADE,
    position INTEGER NOT NULL, kind TEXT NOT NULL, chunk INTEGER NOT NULL REFERENCES chunks,
    PRIMARY KEY(version,position)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX chunk_refs ON parts(chunk,version);
  CREATE TABLE suppressed(mark BLOB PRIMARY KEY) STRICT, WITHOUT ROWID;`,
  `ALTER TABLE meta ADD COLUMN dirty INTEGER NOT NULL DEFAULT 1;
  CREATE VIRTUAL TABLE terms USING fts5(tokens, content='', detail=none, columnsize=0);
  INSERT INTO terms(terms,rank) VALUES('secure-delete',1);`,
  // Preserve the public revision exactly. A hexadecimal SHA-256 occupies 32
  // bytes once. Other strings retain their original bytes and case.
  `CREATE TABLE IF NOT EXISTS log_tails(
    source INTEGER PRIMARY KEY REFERENCES sources, epoch INTEGER NOT NULL,
    generation INTEGER NOT NULL, metadata TEXT NOT NULL
  ) STRICT;
  CREATE TABLE packed_versions(
    id INTEGER PRIMARY KEY, resource INTEGER NOT NULL REFERENCES resources ON DELETE CASCADE,
    packed ANY NOT NULL CHECK(typeof(packed)='text' OR (typeof(packed)='blob' AND length(packed)=32)),
    revision TEXT GENERATED ALWAYS AS
      (CASE typeof(packed) WHEN 'blob' THEN lower(hex(packed)) ELSE packed END) VIRTUAL,
    header TEXT NOT NULL, digest BLOB NOT NULL, deleted INTEGER NOT NULL,
    scan INTEGER NOT NULL REFERENCES scans, start INTEGER NOT NULL
  ) STRICT;
  INSERT INTO packed_versions(id,resource,packed,header,digest,deleted,scan,start)
    SELECT id,resource,CASE WHEN length(revision)=64 AND revision NOT GLOB '*[^0-9a-f]*'
      THEN unhex(revision) ELSE revision END,header,digest,deleted,scan,start FROM versions;
  DROP TABLE versions;
  ALTER TABLE packed_versions RENAME TO versions;
  CREATE INDEX version_history ON versions(resource);
  CREATE TRIGGER distinct_revision BEFORE INSERT ON versions
    WHEN EXISTS(SELECT 1 FROM versions WHERE resource=NEW.resource AND revision=NEW.revision)
    BEGIN SELECT RAISE(ABORT,'duplicate revision'); END;
  CREATE TRIGGER stable_revision BEFORE UPDATE OF resource,packed ON versions
    BEGIN SELECT RAISE(ABORT,'immutable revision'); END;`,
  // Use a small discriminator in the existing resource index. Always compare
  // the full public revision, including when text and packed bytes coincide.
  `DROP TRIGGER distinct_revision;
  DROP INDEX version_history;
  CREATE INDEX version_history ON versions(resource, substr(revision,-4));
  CREATE TRIGGER distinct_revision BEFORE INSERT ON versions
    WHEN EXISTS(SELECT 1 FROM versions WHERE resource=NEW.resource
      AND substr(revision,-4)=substr(NEW.revision,-4) AND revision=NEW.revision)
    BEGIN SELECT RAISE(ABORT,'duplicate revision'); END;`,
];

export const filename = "vault.sqlite";
export const application = 0x4f524331;
export const schemaVersion = migrations.length;
// A separate application identifier prevents ordinary opens from silently
// upgrading existing vaults or treating a version-only edit as a valid copy.
export const segmentedApplication = 0x4f524332;
export const segmentedVersion = 5;

export function createDirectory(root: string) {
  mkdirSync(root, { mode: 0o700 });
  closeSync(openSync(join(root, filename), "wx", 0o600));
}

export class Db {
  readonly sql: DatabaseSync;
  readonly segmented: boolean;
  readonly openingSource?: Source;
  readonly #cache = new Map<string, StatementSync>();

  constructor(root: string, create?: { vault: string; profile: Profile }, readOnly = false, expectedVault?: string,
    observeBinding?: string) {
    const path = join(root, filename);
    const dir = lstatSync(root);
    const file = lstatSync(path);
    requireThat(dir.isDirectory() && file.isFile() && file.nlink === 1, "unsafe path");
    if (process.platform !== "win32") {
      requireThat(((dir.mode | file.mode) & 0o077) === 0, "private directory and file required");
    }
    this.sql = new DatabaseSync(path, { allowExtension: false, readOnly });
    try {
      this.sql.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF");
      const app = this.one<{ application_id: number }>("PRAGMA application_id")!.application_id;
      const version = this.one<{ user_version: number }>("PRAGMA user_version")!.user_version;
      this.segmented = app === segmentedApplication && version === segmentedVersion;
      requireThat(create ? app === 0 && version === 0 : this.segmented ||
        app === application && version >= 1 && version <= schemaVersion, "unsupported vault");
      if (this.segmented) requireThat(this.one("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='memory_segments'"),
        "unsupported vault");
      if (observeBinding !== undefined) {
        // These columns exist since v1. Observe the source with the first
        // identity check, before any migration or index rebuild can wait.
        const observed = this.one<Source & { vault: string }>(`SELECT m.vault,s.* FROM meta m
          LEFT JOIN sources s ON s.binding=? WHERE m.id=1`, observeBinding);
        requireThat(observed && observed.vault === expectedVault, "wrong vault");
        requireThat(observed.binding === observeBinding, "unknown binding");
        this.openingSource = observed;
      } else if (expectedVault !== undefined) requireThat(this.meta()?.vault === expectedVault, "wrong vault");
      if (readOnly) {
        this.sql.exec("PRAGMA query_only=ON; PRAGMA temp_store=MEMORY");
        requireThat((this.segmented || version === schemaVersion) && this.meta().dirty === 0, "owner maintenance required");
        return;
      }
      this.sql.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY");
      if (!this.segmented && version < schemaVersion) {
        // Replacing versions must never cascade into parts. Disable enforcement
        // only on this private connection and validate all edges before COMMIT.
        this.sql.exec("PRAGMA foreign_keys=OFF");
        try {
          this.transaction(() => {
            const latest = this.one<{ user_version: number }>("PRAGMA user_version")!.user_version;
            requireThat(latest >= version && latest <= schemaVersion, "concurrent migration");
            for (let i = latest; i < migrations.length; i++) {
              this.sql.exec(migrations[i]!);
              if (i === 0 && create) {
                this.run("INSERT INTO meta VALUES(1,?,?,?,?)", create.vault, create.profile, freshStamp(), randomBytes(32));
                this.sql.exec("PRAGMA application_id=" + application);
              }
              this.sql.exec("PRAGMA user_version=" + (i + 1));
            }
            requireThat(!this.one("PRAGMA foreign_key_check"), "migration integrity failure");
          });
        } finally { this.sql.exec("PRAGMA foreign_keys=ON"); }
        requireThat(this.one<{ foreign_keys: number }>("PRAGMA foreign_keys")?.foreign_keys, "foreign keys required");
      }
      requireThat(this.meta()?.vault, "missing vault metadata");
    } catch (err) {
      this.sql.close();
      throw err;
    }
  }

  stmt(text: string): StatementSync {
    let statement = this.#cache.get(text);
    if (!statement) {
      statement = this.sql.prepare(text);
      this.#cache.set(text, statement);
    }
    return statement;
  }
  one<T>(text: string, ...args: SQLInputValue[]): T | undefined {
    return this.stmt(text).get(...args) as T | undefined;
  }
  all<T>(text: string, ...args: SQLInputValue[]): T[] {
    return this.stmt(text).all(...args) as T[];
  }
  run(text: string, ...args: SQLInputValue[]) {
    return this.stmt(text).run(...args);
  }
  meta(): Meta { return this.one<Meta>("SELECT * FROM meta")!; }
  stamp() {
    const stamp = freshStamp();
    this.run("UPDATE meta SET stamp=?", stamp);
    return stamp;
  }
  // Only grant reads may join this explicit scope. A write or another outer
  // transaction must still open its own transaction and cannot nest here.
  #snapshot: { items?: Map<number, Item>; text?: { values: Map<number, string>; remaining: number } } | undefined;
  // Bound decoded strings by both UTF-16 length and entry count (in blocks.ts).
  // The snapshot, including all text references, is dropped in finally.
  snapshotText() {
    if (this.#snapshot) return this.#snapshot.text ??= { values: new Map<number, string>(), remaining: 4 * 1024 * 1024 };
  }
  snapshotItems() {
    if (this.#snapshot) return this.#snapshot.items ??= new Map<number, Item>();
  }
  withReadSnapshot<T>(action: () => T): T {
    return this.transaction(() => {
      this.#snapshot = {};
      try {
        const result = action();
        requireThat(typeof (result as { then?: unknown } | null)?.then !== "function", "synchronous snapshot required");
        return result;
      } finally { this.#snapshot = undefined; }
    }, false);
  }
  readGrant<T>(action: () => T): T {
    if (!this.#snapshot) return this.transaction(action, false);
    requireThat(this.sql.isTransaction, "snapshot lost");
    return action();
  }
  transaction<T>(action: () => T, write = true): T {
    this.sql.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
    try {
      const result = action();
      this.sql.exec("COMMIT");
      return result;
    } catch (err) {
      if (this.sql.isTransaction) this.sql.exec("ROLLBACK");
      throw err;
    }
  }
}
