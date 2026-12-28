import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vault } from "@ownrecall/vault";
import { origin } from "@ownrecall/contract";
import { binding, parse, review } from "./import.ts";
import { formats, type Format } from "./records.ts";
import { lines, sample } from "./samples.ts";

function measure(label: string, format: Format, bytes: Buffer, append?: Buffer) {
  const dir = mkdtempSync(join(tmpdir(), "ownrecall-measure-"));
  const v = Vault.create(join(dir, "db"), "measure");
  const s = { format, source: "fixture" };
  const src = binding("measure", s);
  const load = (data: Buffer) => {
    const dry = review(v, "measure", s, data);
    const start = performance.now();
    const result = review(v, "measure", s, data, dry.token);
    return { result, ms: (performance.now() - start).toFixed(2) };
  };
  try {
    v.compact();
    const baseline = v.stats().databaseBytes;
    const first = load(bytes);
    v.compact();
    const stats = v.stats();
    const stamp = v.stamp();
    const second = load(bytes);
    assert(second.result.duplicate);
    assert.equal(v.stamp(), stamp);
    const repeated = v.stats();
    assert.deepEqual(repeated, stats);
    const r = v.reader(src);
    for (const row of parse(format, bytes).items) {
      const e = r.read(origin(src, row))!;
      assert.deepEqual(e.item, { ...row, revision: e.revision });
    }
    const times: number[] = [];
    for (let n = 0; n < 20; n++) {
      const start = performance.now();
      assert(r.search("approved 640 px").length);
      times.push(performance.now() - start);
    }
    const extra = append && load(Buffer.concat([bytes, append]));
    if (extra) {
      assert.equal(extra.result.unchanged, stats.resources);
      assert.equal(extra.result.added, 1);
    }
    assert.equal(v.verify(), stats.revisions + (extra ? 1 : 0));
    v.compact();
    console.log([label, bytes.length, stats.resources, first.result.skipped, first.result.omitted,
      stats.logicalBytes, stats.uniqueBytes, stats.storedBytes, baseline, stats.databaseBytes,
      stats.walBytes, stats.shmBytes, repeated.databaseBytes - stats.databaseBytes, extra ? v.stats().databaseBytes - stats.databaseBytes : "-",
      first.ms, second.ms, extra?.ms ?? "-", times.sort((a, b) => a - b)[18]!.toFixed(3)].join("\t"));
  } finally { v.close(); rmSync(dir, { recursive: true, force: true }); }
}

console.log(["case", "input_B", "records", "skipped", "omitted", "logical_B", "unique_B", "stored_B",
  "empty_db_B", "db_B", "wal_B", "shm_B", "repeat_growth_B", "append_growth_B",
  "apply_ms", "repeat_ms", "append_ms", "search_p95_ms"].join("\t"));
for (const format of formats) measure(format, format, sample(format));
const size = process.argv.includes("--quick") ? 40 : 2000;
for (const format of ["dsh", "codex"] as const) {
  const event = (i: number) => {
    const text = "approved 640 px sample " + (format === "dsh" ? i % 10 : i);
    return format === "dsh" ?
      { seq: i, type: "user/message", data: { source: { kind: "user" }, content: [{ type: "text", text }] } } :
      { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } };
  };
  measure(format + "-" + size, format, lines(...Array.from({ length: size }, (_, i) => event(i))), lines(event(size)));
}
