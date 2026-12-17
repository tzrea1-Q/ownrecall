import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { origin } from "@ownrecall/contract";
import { Vault } from "@ownrecall/vault";
import { binding, parse, review } from "./import.ts";
import { check, type Format } from "./records.ts";

// Owner-run verification for one local input. No persistent vault, examples,
// source paths, record hashes, strings or per-record timestamps in the report.
export function audit(format: Format, bytes: Buffer) {
  const dir = mkdtempSync(join(tmpdir(), "ownrecall-audit-"));
  const path = join(dir, "trial");
  const s = { format, source: "trial" };
  const src = binding("trial", s);
  try {
    const v = Vault.create(path, "trial");
    try {
      const preview = review(v, "trial", s, bytes);
      review(v, "trial", s, bytes, preview.token);
      v.compact();
    } finally { v.close(); }
    const db = Vault.open(path, "trial");
    try {
      const stamp = db.stamp();
      const r = db.reader(src, { ttlMs: 3_600_000 });
      const { items } = parse(format, bytes);
      for (const item of items) {
        const key = origin(src, item);
        const entry = r.read(key);
        check(entry && isDeepStrictEqual(entry.item, { ...item, revision: entry.revision }), "round trip failed");
      }
      const before = db.stats();
      const retry = review(db, "trial", s, bytes);
      review(db, "trial", s, bytes, retry.token);
      check(retry.duplicate && db.stamp() === stamp && db.verify() === items.length, "replay failed");
      db.compact();
      const stats = db.stats();
      return { format, inputBytes: bytes.length, records: items.length, skipped: retry.skipped,
        omitted: retry.omitted, missingTimes: retry.missingTimes, verified: items.length,
        logicalBytes: stats.logicalBytes, uniqueBytes: stats.uniqueBytes, storedBytes: stats.storedBytes,
        indexBytes: stats.indexBytes, databaseBytes: stats.databaseBytes, walBytes: stats.walBytes,
        shmBytes: stats.shmBytes, repeatGrowthBytes: stats.databaseBytes - before.databaseBytes };
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// No free-form input fields. A report is local evidence for later review,
// never an automatic promotion from synthetic support to real-world support.
export function report(format: Format, bytes: Buffer, release: string) {
  check(["chatgpt", "dsh", "codex", "claude-code", "opencode"].includes(format),
    "unsupported report format");
  check(/^(?:unknown|[0-9]{1,4}\.[0-9]{1,3}(?:\.[0-9]{1,4})?)$/.test(release), "numeric release required");
  const summary = audit(format, bytes);
  const kib = (n: number) => Math.ceil(n / 1024);
  return {
    schema: "ownrecall.local-check/1", format, release, platform: process.platform, runtime: process.versions.node,
    records: summary.records, verified: summary.verified, missingTimes: summary.missingTimes,
    skipped: summary.skipped, omitted: summary.omitted, inputKiB: kib(summary.inputBytes),
    databaseKiB: kib(summary.databaseBytes), indexKiB: kib(summary.indexBytes),
    repeatGrowthBytes: summary.repeatGrowthBytes, requiresHumanReview: true,
  };
}
