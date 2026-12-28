// Optional, offline. Run after reviewing pinned upstream fixture generators.
// Execute in a disposable environment with no secrets, no network and a private TMPDIR.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Vault } from "@ownrecall/vault";
import { parse, review } from "../../packages/preview/src/import.ts";
import { snapshot } from "../../packages/preview/src/records.ts";

const root = resolve(process.argv[2]);
const manifest = readFileSync(new URL("../evidence/files.tsv", import.meta.url), "utf8");
const providers = "chatgpt codex opencode claude-code claude-web gemini gemini-cli cursor antigravity pi github-copilot kimi qwen openwebui".split(" ");
const tmp = mkdtempSync(join(tmpdir(), "ownrecall-generators-"));
function copy(path) {
  const bytes = readFileSync(join(root, path));
  const sha = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
  assert(manifest.split("\n").includes(["hstry", sha, bytes.length, path].join("\t")));
  const dest = join(tmp, path);
  mkdirSync(dirname(dest), { recursive: true });
  // The generators use only prepare, exec, run and close. No upstream adapter is loaded.
  if (path.endsWith(".ts")) {
    const source = bytes.toString("utf8").replace("import { Database } from 'bun:sqlite';",
      "import { DatabaseSync } from 'node:sqlite'; class Database extends DatabaseSync { run(sql, args = []) { return this.prepare(sql).run(...args); } }");
    writeFileSync(dest, source);
  } else writeFileSync(dest, bytes);
  return pathToFileURL(dest).href;
}
try {
  for (const line of manifest.split("\n")) {
    const [repo, , , path] = line.split("\t");
    if (repo === "hstry" && path.startsWith("testdata/")) copy(path);
  }
  console.log("provider\tcase\titems\tskips\tomissions\tprojection_sha256");
  for (const format of providers) {
    const { cases } = await import(copy("adapters/" + format + "/conformance.ts"));
    let checked = 0;
    for (const c of cases) {
      if (["takeout-myactivity", "json-storage-layout", "legacy-project-layout"].includes(c.name)) continue;
      const home = mkdtempSync(join(tmp, "case-"));
      await c.setup(home);
      const files = readdirSync(home, { recursive: true }).filter(f =>
        /\.(?:jsonl|json|db|vscdb)$/.test(f) && !f.endsWith("state.json"));
      assert.equal(files.length, format === "github-copilot" ? 2 : 1, format + "/" + c.name);
      for (const [i, file] of files.sort().entries()) {
        const input = snapshot(join(home, file));
        const db = Vault.create(join(home, "store-" + i), "fixture");
        const scope = { format, source: "sample" };
        try {
          const pre = review(db, "fixture", scope, input);
          const result = review(db, "fixture", scope, input, pre.token);
          assert.equal(db.verify(), result.records);
          assert(review(db, "fixture", scope, input).duplicate);
          const digest = createHash("sha256").update(JSON.stringify(parse(format, input))).digest("hex");
          console.log([format, files.length > 1 ? c.name + '-' + i : c.name, result.records, result.skipped, result.omitted, digest].join("\t"));
          checked++;
        } finally { db.close(); }
      }
    }
    assert(checked);
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }
