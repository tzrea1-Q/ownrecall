import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vault } from "@ownrecall/vault";
import { change, ingest, sourceScope, vaultId, task, type Change } from "./alpha-owner.ts";
import { binding } from "./import.ts";
import { ownerRecall } from "./memory.ts";
import { scopedReader, setup } from "./alpha-mcp.ts";

const row = (data: unknown) => JSON.stringify(data) + "\n";

const codex = sourceScope("codex/first");
const claude = sourceScope("claude-code/revision");
const notes = sourceScope("markdown/notes");
const old = "我们决定使用 800 像素。";
const corrected = "我们决定改用 640 像素。";
const build = "代码已实现 640 像素，部署未知。";

// The installed self-check imports the very same fixtures through the CLI.
export const sampleSnapshots = [
  [codex, row({ type: "session_meta", payload: { id: "one" } }) +
    row({ type: "response_item", payload: { type: "message", role: "user",
      content: [{ type: "input_text", text: old }] } }), old],
  [claude, row({ type: "user", uuid: "two", sessionId: "demo",
    message: { role: "user", content: corrected } }), corrected],
  [notes, "# 记录\n" + build + "\n无关内部记录\n", build],
] as const;

export function sampleProject(root: string) {
  const db = Vault.create(root, vaultId);
  function approve(topic: string, request: Change) {
    const preview = change(db, topic, request);
    assert.equal(preview.candidates.length, 1);
    change(db, topic, request, preview.candidates[0]!.token);
  }
  try {
    for (const [scope, text] of sampleSnapshots) {
      const bytes = Buffer.from(text);
      ingest(db, scope, bytes, ingest(db, scope, bytes).token!);
    }
    approve("width", { action: "remember", source: codex, kind: "decision", query: "800" });
    assert.equal(ownerRecall(db, vaultId, task, "width").entries[0]?.quote, old);
    approve("width", { action: "correct", source: claude, kind: "decision", query: "640" });
    approve("build", { action: "remember", source: notes, kind: "fact", query: "部署" });
  } finally { db.close(); }
  return { ok: true, synthetic: true, approval: "scripted", topics: ["width", "build"] };
}

export function demo() {
  const dir = mkdtempSync(join(tmpdir(), "ownrecall-alpha-"));
  const root = join(dir, "project");
  try {
    sampleProject(root);
    const cfg = JSON.parse(setup(root, "claude-code", "width")).mcpServers.ownrecall;
    const receiver = scopedReader(root, "claude-code", "width", cfg.args.at(-1));
    try {
      const latest = receiver.call("get_context", {});
      assert.ok("ref" in latest && "quote" in latest && latest.quote === corrected);
      const evidence = receiver.call("read_evidence", { ref: latest.ref });
      assert.ok("text" in evidence && evidence.text === corrected);
      const reopened = Vault.open(root, vaultId);
      try {
        reopened.setAccess(binding(vaultId, claude), false);
        assert.throws(() => receiver.call("read_evidence", { ref: latest.ref }));
        reopened.reindex();
        reopened.verify();
      } finally { reopened.close(); }
      const after = receiver.call("get_context", {});
      assert.ok("status" in after && after.status === "unknown");
    } finally { receiver.close(); }
    const final = Vault.open(root, vaultId);
    try {
      const status = ownerRecall(final, vaultId, task, "width").status;
      const independent = ownerRecall(final, vaultId, task, "build").entries[0]?.quote;
      assert.equal(status, "unknown");
      assert.equal(independent, build);
      return { ok: true, synthetic: true, approval: "scripted", before: old, corrected,
        afterRevocationAndRebuild: status, staleRefRejected: true, independent };
    } finally { final.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
