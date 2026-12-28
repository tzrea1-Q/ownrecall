// CI reads only pinned upstream data files, never upstream code.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { audit } from "../../packages/preview/src/audit.ts";
import { parse } from "../../packages/preview/src/import.ts";

const evidence = name => readFileSync(new URL("../evidence/" + name, import.meta.url), "utf8")
  .trimEnd().split("\n").slice(1).map(line => line.split("\t"));
const cases = new Map([
  ["testdata/claude-code/test-session.jsonl", "project-session"],
  ["testdata/claude-code/records-session.jsonl", "records-and-titles"],
  ["testdata/codex/test-session-rollout.jsonl", "date-nested-rollout"],
  ["testdata/codex/reasoning-and-events-rollout.jsonl", "reasoning-and-events"],
]);
const baseline = evidence("preview-upstream.tsv");
for (const [file, name] of cases) {
  const input = readFileSync(resolve(process.argv[2], file));
  const format = file.split("/")[1];
  const sha = createHash("sha1").update("blob " + input.length + "\0").update(input).digest("hex");
  assert(evidence("files.tsv").some(([repo, id, , path]) => repo === "hstry" && id === sha && path === file));
  const data = audit(format, input);
  assert.equal(data.repeatGrowthBytes, 0);
  const digest = createHash("sha256").update(JSON.stringify(parse(format, input))).digest("hex");
  assert.deepEqual(baseline.find(row => row[0] === format && row[1] === name),
    [format, name, String(data.records), String(data.skipped), String(data.omitted), digest]);
}
console.log("Verified four pinned raw input files, projections, cold reads and replay.");
