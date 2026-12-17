// Reads pinned upstream *expected output* only. This is an intentionally lossy
// bridge for testing the wire format. It does not parse raw platform exports.
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ReplaySession, type Item, type Plan } from "@ownrecall/contract";

const manifest = new URL("../../../research/evidence/files.tsv", import.meta.url);
const reference = new URL("../../../research/evidence/projection.tsv", import.meta.url);
const root = process.argv[2];
if (!root) throw new Error("Pass the path to the pinned hstry checkout");

const output = ["case\tinput_blob\tconversations\tmessages\tmissing_time\tbatch_sha256"];
for (const line of readFileSync(manifest, "utf8").trimEnd().split("\n")) {
  const [repo, sha, , path] = line.split("\t");
  if (repo !== "hstry" || !sha || !path) continue;
  const match = /^adapters\/([a-z0-9-]+)\/conformance\/([a-z0-9-]+)\.expected\.json$/.exec(path);
  if (!match) continue;
  const [, provider, name] = match;
  assert(provider && name);
  const bytes: Buffer = readFileSync(resolve(root, path));
  const actual: string = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
  assert.equal(actual, sha, "upstream input mismatch: " + path);
  const records = JSON.parse(bytes.toString("utf8"));
  assert(Array.isArray(records));
  const plan: Plan = {
    binding: { provider, profile: "test", channel: "hstry", account: "synthetic",
      device: "lab", vault: "projection" },
    scan: name, policyEpoch: 1,
    manifest: {
      connector: "hstry-snapshot", version: "1.0.0", protocol: "ownrecall.input/1",
      format: "export", cursorUnit: "rows", deletion: "unknown",
      fidelity: "projection", network: "none",
      unsupported: ["branch", "relation", "attachments", "metadata"],
    },
  };
  const items: Item[] = [];
  for (const [i, conversation] of records.entries()) {
    assert(Array.isArray(conversation.messages) && conversation.messages.length);
    for (const [j, m] of conversation.messages.entries()) {
      items.push({
        op: "upsert", kind: "message", stream: conversation.externalId,
        nativeId: "position-" + j, revision: actual, locator: i + "/messages/" + j,
        role: m.role, timeMs: m.createdAt ?? null, parentId: null,
        blocks: [{ type: "text", text: m.content }],
      });
    }
  }
  const batch = {
    protocol: plan.manifest.protocol, scan: plan.scan, binding: plan.binding, policyEpoch: 1,
    state: "complete", seen: items.length, from: 0, next: items.length, items, losses: [],
  };
  const session = new ReplaySession(plan);
  const receipt = session.accept(batch, 1);
  assert.deepEqual(session.accept(batch, 1), receipt);
  output.push([provider + "/" + name, actual, records.length, items.length,
    items.filter(m => m.timeMs === null).length, receipt.digest].join("\t"));
}
assert.equal(output.length, 59);
const report = output.join("\n") + "\n";
if (process.argv[3] === "--print") process.stdout.write(report);
else {
  assert.equal(report, readFileSync(reference, "utf8"));
  console.log("Verified all 58 pinned projections and duplicate receipts.");
}
