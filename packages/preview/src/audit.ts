import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { origin } from "@ownrecall/contract";
import { Vault } from "@ownrecall/vault";
import { sample } from "./samples.ts";
import { binding, parse, review } from "./import.ts";
import { check, snapshot, type Format } from "./records.ts";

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
      const { items, losses } = parse(format, bytes);
      const counts = { users:0, assistants:0, tools:0, unknownRoles:0, roots:0, toolBlocks:0,
        branches:0, brokenLinks:0, missingContent:0, omittedAttachments:0 };
      const parents = new Set<string>();
      const branches = new Set<string>();
      for (const loss of losses) {
        if (loss.code === "broken-link") counts.brokenLinks++;
        if (loss.field === "content") counts.missingContent++;
        if (loss.field === "attachments") counts.omittedAttachments++;
      }
      for (const item of items) {
        if (item.kind === "root") counts.roots++;
        else if (item.role === "user") counts.users++;
        else if (item.role === "assistant") counts.assistants++;
        else if (item.role === "tool") counts.tools++;
        else if (item.role === "unknown") counts.unknownRoles++;
        counts.toolBlocks += item.blocks.filter(b => b.type === "tool").length;
        if (item.parentId !== null) {
          const parent = JSON.stringify([item.stream, item.parentId]);
          if (parents.has(parent)) branches.add(parent);
          parents.add(parent);
        }
        const key = origin(src, item);
        const entry = r.read(key);
        check(entry && isDeepStrictEqual(entry.item, { ...item, revision: entry.revision }), "round trip failed");
      }
      counts.branches = branches.size;
      const before = db.stats();
      const retry = review(db, "trial", s, bytes);
      review(db, "trial", s, bytes, retry.token);
      check(retry.duplicate && db.stamp() === stamp && db.verify() === items.length, "replay failed");
      db.compact();
      const stats = db.stats();
      return { format, counts, inputBytes: bytes.length, records: items.length, skipped: retry.skipped,
        omitted: retry.omitted, missingTimes: retry.missingTimes, verified: items.length,
        logicalBytes: stats.logicalBytes, uniqueBytes: stats.uniqueBytes, storedBytes: stats.storedBytes,
        indexBytes: stats.indexBytes, databaseBytes: stats.databaseBytes, walBytes: stats.walBytes,
        shmBytes: stats.shmBytes, repeatGrowthBytes: stats.databaseBytes - before.databaseBytes };
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// No free-form input fields. A report is local evidence for later review,
// never an automatic promotion from synthetic support to real-world support.
const supported = ["chatgpt", "dsh", "codex", "claude-code", "opencode"] as const;
export function validate(format: string, release: string): asserts format is typeof supported[number] {
  check(supported.some(f => f === format), "unsupported report format");
  check(/^(?:unknown|[0-9]{1,4}\.[0-9]{1,3}(?:\.[0-9]{1,4})?)$/.test(release), "numeric release required");
}

export function report(format: Format, bytes: Buffer, release: string) {
  validate(format,release);
  return aggregate(audit(format,bytes),release);
}

export function aggregate(summary: ReturnType<typeof audit>, release: string) {
  const { format } = summary;
  const kib = (n: number) => Math.ceil(n / 1024);
  return {
    schema: "ownrecall.local-check/1", format, release, platform: process.platform, runtime: process.versions.node,
    records: summary.records, verified: summary.verified, missingTimes: summary.missingTimes,
    skipped: summary.skipped, omitted: summary.omitted, inputKiB: kib(summary.inputBytes),
    databaseKiB: kib(summary.databaseBytes), indexKiB: kib(summary.indexBytes),
    repeatGrowthBytes: summary.repeatGrowthBytes, requiresHumanReview: true,
  };
}

// Validate the entire argument list before opening any file. No directories,
// discovery, writable output paths or input-controlled error messages.
export function localChecks(args: string[], synthetic: boolean) {
  const inputs: {format: Format; release: string; file?: string}[] = [];
  if (synthetic) {
    check(!args.length);
    for (const format of supported) inputs.push({format,release:"unknown"});
  } else {
    check(args.length >= 3 && args.length <= 15 && args.length % 3 === 0);
    for (let n = 0; n < args.length; n += 3) {
      const format = args[n]!;
      const release = args[n+1]!;
      const file = args[n+2]!;
      validate(format,release);
      check(file && !inputs.some(x => x.format === format), "one file per format");
      inputs.push({format,release,file});
    }
  }
  const results = inputs.map(({format,release,file}) => {
    let step = file === undefined ? "fixture" : "snapshot";
    try {
      const bytes = file === undefined ? sample(format) : snapshot(file);
      step = "replay";
      const summary = audit(format,bytes);
      return { ok:true, ...aggregate(summary,release), counts:summary.counts };
    } catch {
      return {ok:false,format,step};
    }
  });
  return { schema:"ownrecall.local-batch/1", synthetic, ok:results.every(x=>x.ok),
    requiresHumanReview:true, results };
}
