// The owner writes explicit decisions. No model or external data required.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vault } from "@ownrecall/vault";
import { binding, review } from "./import.ts";
import { decide } from "./handoff.ts";
import { session } from "./access.ts";
import { type Scope } from "./records.ts";
import { json, lines, sample } from "./samples.ts";

const dir = mkdtempSync(join(tmpdir(), "ownrecall-demo-"));
const path = join(dir, "demo");
const v = Vault.create(path, "demo");
function ingest(format: Scope["format"], source: string, data: Buffer, query: string) {
  const scope = { format, source };
  const token = review(v, "demo", scope, data).token;
  review(v, "demo", scope, data, token);
  const [ref] = v.reader(binding("demo", scope)).search(query);
  assert(ref);
  return { scope, ref: { ...scope, ...ref } };
}

type Source = ReturnType<typeof ingest>;
function record(task: string, id: string, status: string, summary: string, refs: Source[]) {
  const entry = { id, status, summary, evidence: refs.map(x => x.ref) };
  const token = decide(v, "demo", task, entry).token;
  decide(v, "demo", task, entry, token);
}
function handoff(task: string, scopes: Source[], decisions: string[], expected: string[]) {
  const db = Vault.readOnly(path, "demo");
  try {
    const query = session(db, { vault: "demo", task, sources: scopes.map(x => x.scope), decisions, ttlMs: 60000 });
    const context = query("get_context", {});
    assert("entries" in context);
    const entries = context.entries as { id: string; status: string; summary: string; evidence: { ref: string }[] }[];
    assert.deepEqual(entries.map(x => x.id), expected);
    for (const entry of entries) {
      const sources = entry.evidence.map(ref => {
        const content = query("read_evidence", { ref: ref.ref });
        assert("text" in content && content.text);
        return content.format;
      });
      console.log(task, entry.status, entry.summary, sources.join(","));
    }
    return context.incomplete;
  } finally { db.close(); }
}

try {
  const chat = ingest("chatgpt", "chat", json([{ id: "chat", mapping: {
    a: { parent: null, message: { author: { role: "assistant" }, content: { parts: ["Propose 800 px"] } } },
  } }]), "800");
  const log = ingest("dsh", "run", lines({ type: "assistant/message", seq: 1,
    data: { message: { content: [{ type: "text", text: "Compare 640 px with 800 px" }] } } }), "640");
  const mail = ingest("eml", "approval", sample("eml"), "approved");
  const csv = ingest("csv", "test", Buffer.from("size,result\n640,pass\n"), "pass");
  const code = ingest("git", "build", sample("git"), "640");
  const sources = [chat, log, mail, csv, code];
  record("work", "old", "superseded", "The 800 px proposal was superseded.", [chat, mail]);
  record("work", "width", "confirmed", "640 px approved after comparison.", [mail, log, csv]);
  record("work", "build", "confirmed", "640 px implemented.", [code]);
  record("work", "release", "open", "Deployment is unconfirmed.", [code]);
  const ids = ["old", "width", "build", "release"];
  assert(!handoff("work", sources, ids, ids));
  v.reindex();
  v.setAccess(binding("demo", mail.scope), false);
  assert(handoff("work", sources, ids, ["build", "release"]));

  const event = ingest("ics", "calendar", Buffer.from("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:trip\n" +
    "DTSTART:20260106T140000Z\nSUMMARY:Tuesday meeting\nEND:VEVENT\nEND:VCALENDAR\n"), "Tuesday");
  const update = ingest("eml", "change", Buffer.from("Message-ID: <change@example.invalid>\n\nMoved to Thursday."), "Thursday");
  record("life", "old", "superseded", "Tuesday plan superseded.", [event, update]);
  record("life", "new", "confirmed", "Meeting moved to Thursday.", [update]);
  record("life", "presence", "open", "Attendance unverified.", [event]);
  const plans = ["old", "new", "presence"];
  assert(!handoff("life", [event, update], plans, plans));
  v.setAccess(binding("demo", update.scope), false);
  v.reindex();
  assert(handoff("life", [event, update], plans, ["presence"]));
  console.log("Verified both handoffs and revocation without fallback.");
} finally { v.close(); rmSync(dir, { recursive: true, force: true }); }
