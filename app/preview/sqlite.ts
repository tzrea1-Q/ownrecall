import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { check, id, list, normalizeRole, obj, optional, Records, type Entry, str, time, type Format, type Obj } from "./records.ts";

function table(db: DatabaseSync, key: string) {
  return Boolean(db.prepare("SELECT 1 FROM pragma_table_list WHERE schema='main' AND type='table' AND name=?")
    .get(key));
}
function json(x: unknown) { return obj(JSON.parse(str(x))); }

function opencode(db: DatabaseSync, out: Records, legacy: boolean) {
  function add(entry: Entry, data: Obj) {
    if (legacy || normalizeRole(entry.role) !== "user") return out.add(entry);
    const parts = Array.isArray(entry.body) ? entry.body : [entry.body];
    let generated = false;
    // Keep generated context searchable at the original block and offset.
    // The v1 tool block is outside both the user window and quote selection.
    const body = parts.map(raw => {
      const part = optional(raw);
      if (part.synthetic !== true || (part.type && !["text","input_text","output_text"].includes(String(part.type)))) return raw;
      generated = true;
      return { ...part, type: "tool" };
    });
    out.add({ ...entry, body });
    const item = out.items.at(-1)!;
    if ((generated && !item.blocks.some(b => b.type === "text" && b.text.trim())) ||
        (data.role != null && normalizeRole(data.role) !== "user") ||
        (data.type != null && data.type !== "user")) out.unattribute(item);
  }
  if (table(db, "session_message")) {
    for (const x of db.prepare("SELECT id,session_id,type,time_created,data FROM session_message ORDER BY session_id,seq,id").iterate()) {
      const d = json(x.data);
      if (x.type !== "user" && x.type !== "assistant") { out.skip("event:" + id(x.id)); continue; }
      add({ stream: id(x.session_id), native: id(x.id), role: x.type,
        body: d.content ?? d.text, at: time(x.time_created) }, d);
    }
    return;
  }
  check(table(db, "message") && table(db, "part"));
  const parts = new Map<string, Obj[]>();
  for (const p of db.prepare("SELECT session_id,message_id,data FROM part ORDER BY time_created,id").iterate()) {
    const key = JSON.stringify([p.session_id, p.message_id]);
    const blocks = parts.get(key) ?? [];
    check(parts.size < 100_000 && blocks.length < 4096, "too many parts");
    blocks.push(json(p.data));
    parts.set(key, blocks);
  }
  for (const x of db.prepare("SELECT id,session_id,time_created,data FROM message ORDER BY time_created,id").iterate()) {
    const d = json(x.data);
    const key = JSON.stringify([x.session_id, x.id]);
    add({ stream: id(x.session_id), native: id(x.id), role: d.role,
      parent: d.parentID, at: time(x.time_created), body: parts.get(key) }, {});
    parts.delete(key);
  }
  check(parts.size === 0, "orphan parts");
}

function cursor(db: DatabaseSync, out: Records) {
  if (table(db, "cursorDiskKV")) {
    const bubble = db.prepare("SELECT value FROM cursorDiskKV WHERE key=?");
    const data = db.prepare("SELECT key,value FROM cursorDiskKV WHERE key GLOB 'composerData:*' ORDER BY key");
    for (const row of data.iterate()) {
      const stream = str(row.key).slice("composerData:".length);
      const composer = json(row.value);
      for (const h of list(composer.fullConversationHeadersOnly).map(obj)) {
        const native = id(h.bubbleId);
        const record = bubble.get("bubbleId:" + stream + ":" + native);
        check(record, "missing composer bubble");
        const m = json(record.value);
        check(m.bubbleId === native && m.type === h.type);
        out.add({ stream, native, role: m.type === 1 ? "user" : m.type === 2 ? "assistant" : "unknown",
          body: m.text, at: time(m.createdAt), omit: m.thinking || m.toolFormerData ? ["content"] : [] });
      }
    }
    return;
  }
  check(table(db, "ItemTable"));
  const data = db.prepare("SELECT value FROM ItemTable WHERE key=?").get("workbench.panel.aichat.view.aichat.chatdata");
  check(data);
  for (const tab of list(json(data.value).tabs).map(obj)) {
    const stream = id(tab.tabId ?? tab.id);
    for (const [i, b] of list(tab.bubbles).map(obj).entries()) {
      out.add({ stream, native: id(b.id, "bubble-" + i), role: b.type, body: b.text,
        at: time(optional(b.timingInfo).startTime) });
    }
  }
}

function webui(db: DatabaseSync, out: Records) {
  check(table(db, "chat"));
  const users = new Set<string>();
  for (const c of db.prepare("SELECT id,user_id,chat FROM chat ORDER BY id").iterate()) {
    users.add(str(c.user_id));
    check(users.size === 1, "mixed accounts");
    const stream = id(c.id);
    const data = json(c.chat);
    const history = optional(data.history);
    if (history.messages) {
      for (const [native, raw] of Object.entries(obj(history.messages))) {
        const m = obj(raw);
        check(!m.id || m.id === native);
        out.add({ stream, native, role: m.role, parent: m.parentId, body: m.content,
          at: time(m.timestamp, true), omit: history.currentId === native ? ["branch"] : [] });
      }
    } else {
      for (const [i, m] of list(data.messages).map(obj).entries()) {
        out.add({ stream, native: id(m.id, "row-" + i), role: m.role,
          body: m.content, at: time(m.timestamp, true) });
      }
    }
  }
}

// Only open the exact reviewed bytes. Never attach a live platform DB or load extensions.
export function sqlite(format: Format, bytes: Buffer, out: Records, legacy = false) {
  check(bytes.subarray(0, 16).equals(Buffer.from("SQLite format 3\0")));
  const dir = mkdtempSync(join(tmpdir(), "ownrecall-sql-"));
  const path = join(dir, "snapshot");
  try {
    writeFileSync(path, bytes, { mode: 0o600, flag: "wx" });
    const db = new DatabaseSync(path, { readOnly: true, allowExtension: false });
    try {
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY");
      check(db.prepare("PRAGMA quick_check(1)").get()?.quick_check === "ok", "invalid SQLite copy");
      if (format === "cursor") cursor(db, out);
      else if (format === "opencode") opencode(db, out, legacy);
      else webui(db, out);
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
