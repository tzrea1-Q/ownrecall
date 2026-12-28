import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { zstdCompressSync } from "node:zlib";
import { Vault } from "@ownrecall/vault";
import { binding, parse, review } from "../packages/preview/src/import.ts";
import type { Scope } from "../packages/preview/src/records.ts";
import { lines, sample } from "../packages/preview/src/samples.ts";
import { report } from "../packages/preview/src/audit.ts";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "ownrecall-retention-"));
  const root = join(dir, "db");
  const v = Vault.create(root, "test");
  t.after(() => {
    try { v.close(); } catch { /* closed for migration */ }
    rmSync(dir, { recursive: true, force: true });
  });
  return { v, root, path: join(root, "vault.sqlite") };
}
function apply(v: Vault, s: Scope, b: Buffer) {
  return review(v, "test", s, b, review(v, "test", s, b).token);
}
const dsh = { format: "dsh", source: "chat" } as const;

for (const format of ["dsh", "codex"] as const) {
  test("resumed input equals a full parse, including absolute offsets and stream / " + format, t => {
    const { root, v } = setup(t);
    const s = { ...dsh, format };
    const src = binding("test", s);
    const bytes = sample(format);
    const suffix = format === "dsh" ? lines({ type: "user/message", seq: 3,
      data: { source: { kind: "user" }, content: "suffix" } }) :
      lines({ type: "response_item", payload: { type: "message", role: "user", content: "suffix" } });
    const next = Buffer.concat([bytes, suffix]);
    const first = apply(v, s, bytes);
    assert.equal(first.parsedBytes, bytes.length);
    v.close();
    const db = Vault.open(root, "test");
    try {
      assert.equal(apply(db, s, bytes).parsedBytes, 0);
      const status = db.stamp();
      assert.throws(() => review(db, "test", s, next.subarray(0, -1)), /incomplete/);
      assert.throws(() => review(db, "test", s, Buffer.concat([bytes,
        Buffer.from(bytes.toString().replace("thread", "other"))])), /mixed sessions/);
      assert.equal(status, db.stamp());
      const more = apply(db, s, next);
      assert.deepEqual([more.added, more.unchanged, more.records, more.parsedBytes], [1, 2, 3, suffix.length]);
      const r = db.reader(src);
      const hit = r.read(r.search("suffix")[0]!.key)!;
      const row = parse(format, next).items.at(-1)!;
      assert.deepEqual(hit.item, { ...row, revision: hit.revision });
      assert.equal(row.stream, "thread");
      assert.equal(row.locator, "byte:" + bytes.length);
      assert.throws(() => r.revisions(hit.key), /denied/);
      assert.throws(() => review(db, "test", s, bytes), /superseded/);
      const copy = Buffer.from(next.toString().replace("640", "800"));
      const changed = review(db, "test", s, copy);
      assert.equal(changed.parsedBytes, copy.length);
      assert.equal(changed.updated, 1);
      const gap = Buffer.concat([next, Buffer.from("\n")]);
      assert.equal(apply(db, s, gap).skipped, more.skipped + 1);
      assert.throws(() => review(db, "test", s, copy, changed.token), /stale/);
      assert.equal(db.verify(), 3);
      db.setAccess(src, false);
      db.setAccess(src, true);
      assert.equal(review(db, "test", s, gap).parsedBytes, gap.length);
      const zip = zstdCompressSync(gap);
      assert.equal(apply(db, s, zip).parsedBytes, zip.length);
      assert.equal(apply(db, s, zip).parsedBytes, zip.length);
    } finally { db.close(); }
  });
}

test("append rejects reused identities and forgetting invalidates the cursor", t => {
  const { v } = setup(t);
  const bytes = sample("dsh");
  const src = binding("test", dsh);
  apply(v, dsh, bytes);
  assert.throws(() => review(v, "test", dsh, Buffer.concat([bytes, bytes])), /duplicate appended/);
  const target = { binding: src, key: v.reader(src).search("640")[0]!.key };
  v.forget(target, v.previewForget(target));
  assert.equal(v.logTail(src), undefined);
  assert.throws(() => apply(v, dsh, bytes), /forgotten/);
});

test("owner report returns only fixed labels and aggregates on the five supported formats", () => {
  for (const f of ["codex", "chatgpt", "dsh", "claude-code", "opencode"] as const) {
    const data = sample(f);
    const r = report(f, data, "1.2.3");
    assert.equal(r.verified, r.records);
    assert.equal(r.repeatGrowthBytes, 0);
    assert.equal(r.requiresHumanReview, true);
    assert.deepEqual(Object.entries(r).filter(([,v])=>typeof v === "string").map(([k])=>k),
      ["schema", "format", "release", "platform", "runtime"]);
    assert.throws(() => report(f, data, "private-label"), /numeric/);
  }
  assert.throws(() => report("markdown", sample("markdown"), "unknown"), /unsupported/);
});

// Rebuild the exact schema-2 revision table with populated child foreign keys.
function legacy(t: TestContext, corrupt = false) {
  const env = setup(t);
  const { v, path } = env;
  apply(v, dsh, sample("dsh"));
  apply(v, dsh, Buffer.from(sample("dsh").toString().replace("640", "720")));
  const r = v.reader(binding("test", dsh), { history: true });
  const key = r.search("720")[0]!.key;
  const expected = r.revisions(key);
  v.close();
  const sql = new DatabaseSync(path);
  sql.exec(`PRAGMA foreign_keys=OFF;
    CREATE TABLE prior(id INTEGER PRIMARY KEY,resource INTEGER NOT NULL REFERENCES resources ON DELETE CASCADE,
    revision TEXT NOT NULL,header TEXT NOT NULL,digest BLOB NOT NULL,deleted INTEGER NOT NULL,
    scan INTEGER NOT NULL REFERENCES scans,start INTEGER NOT NULL,UNIQUE(resource,revision)) STRICT;
    INSERT INTO prior SELECT id,resource,revision,header,digest,deleted,scan,start FROM versions;
    DROP TABLE versions;
    ALTER TABLE prior RENAME TO versions;
    DROP TABLE log_tails;
    PRAGMA user_version=2;`);
  if (corrupt) sql.exec("UPDATE parts SET chunk=999999");
  sql.close();
  return { ...env, key, expected };
}

test("schema 2 migration preserves history, foreign keys, uniqueness and exact public SHA strings", t => {
  const { root, path, key, expected } = legacy(t);
  assert.throws(() => Vault.open(root, "other"), /wrong vault/);
  assert.throws(() => Vault.readOnly(root, "test"), /maintenance/);
  const v = Vault.open(root, "test");
  try {
    const r = v.reader(binding("test", dsh), { history: true });
    assert.deepEqual(r.revisions(key), expected);
    assert.equal(v.verify(), 3);
  } finally { v.close(); }
  const sql = new DatabaseSync(path);
  try {
    assert.equal(sql.prepare("PRAGMA user_version").get()!.user_version, 4);
    assert.equal(sql.prepare("PRAGMA foreign_key_check").get(), undefined);
    assert.equal(sql.prepare("SELECT count(*) n FROM versions WHERE length(packed)=32").get()!.n, 3);
    assert.throws(() => sql.exec("UPDATE versions SET packed='x'"), /immutable/);
    for (const column of ["packed","revision"]) {
      assert.throws(() => sql.exec(`INSERT INTO versions(resource,packed,header,digest,deleted,scan,start)
        SELECT resource,${column},header,digest,deleted,scan,start FROM versions LIMIT 1`), /duplicate revision/);
    }
  } finally { sql.close(); }
});

test("an invalid legacy foreign key rolls back the complete table swap", t => {
  const { root, path } = legacy(t, true);
  assert.throws(() => Vault.open(root, "test"), /migration integrity/);
  const sql = new DatabaseSync(path);
  try {
    assert.equal(sql.prepare("PRAGMA user_version").get()!.user_version, 2);
    assert.equal(sql.prepare("SELECT count(*) n FROM versions").get()!.n, 3);
    assert.throws(() => sql.prepare("SELECT packed FROM versions"), /no such column/);
  } finally { sql.close(); }
});

for (const corrupt of [false, true]) {
  test("v3 index upgrade with retained versions " + (corrupt ? "rolls back" : "preserves evidence"), t => {
    const { v, root, path } = setup(t);
    apply(v, dsh, sample("dsh"));
    apply(v, dsh, Buffer.from(sample("dsh").toString().replace("640", "720")));
    const src = binding("test", dsh);
    const r = v.reader(src, { history: true });
    const key = r.search("720")[0]!.key;
    const expected = r.revisions(key);
    const stamp = v.stamp();
    v.close();
    const sql = new DatabaseSync(path);
    try {
      sql.exec(`PRAGMA foreign_keys=OFF;
        DROP INDEX version_history;
        DROP TRIGGER distinct_revision;
        CREATE INDEX version_history ON versions(resource);
        CREATE TRIGGER distinct_revision BEFORE INSERT ON versions
          WHEN EXISTS(SELECT 1 FROM versions WHERE resource=NEW.resource AND revision=NEW.revision)
          BEGIN SELECT RAISE(ABORT,'duplicate revision'); END;
        PRAGMA user_version=3;`);
      if (corrupt) sql.exec("UPDATE parts SET chunk=999999");
      assert.throws(() => Vault.readOnly(root, "test"), /maintenance/);
      if (corrupt) {
        assert.throws(() => Vault.open(root, "test"), /migration integrity/);
        assert.equal(sql.prepare("PRAGMA user_version").get()!.user_version, 3);
        const def = sql.prepare("SELECT sql FROM sqlite_schema WHERE name='version_history'").get()!;
        assert.doesNotMatch(String(def.sql), /substr/);
      } else {
        const db = Vault.open(root, "test");
        try {
          assert.equal(db.stamp(), stamp);
          assert.deepEqual(db.reader(src, { history: true }).revisions(key), expected);
          assert.equal(db.verify(), 3);
          assert.equal(sql.prepare("PRAGMA user_version").get()!.user_version, 4);
        } finally { db.close(); }
      }
    } finally { sql.close(); }
  });
}
