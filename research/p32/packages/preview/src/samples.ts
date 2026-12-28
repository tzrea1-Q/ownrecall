// Authored synthetic input bytes. Never read a real account in fixtures or benchmarks.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Format } from "./records.ts";

export const json = (data: unknown) => Buffer.from(JSON.stringify(data));
export const lines = (...rows: unknown[]) => Buffer.from(rows.map(r => JSON.stringify(r)).join("\n") + "\n");
const ts = "2026-01-05T12:00:00Z";
const text = "approved 640 px";
const answer = "deployment unknown";
const user = { role: "user", content: [{ type: "text", text }] };
const assistant = { role: "assistant", content: [{ type: "text", text: answer }] };

export function sqlSample(build: (db: DatabaseSync) => void) {
  const dir = mkdtempSync(join(tmpdir(), "ownrecall-testdata-"));
  const file = join(dir, "data");
  try {
    const db = new DatabaseSync(file);
    try { build(db); } finally { db.close(); }
    return readFileSync(file);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function sample(format: Format): Buffer {
  switch (format) {
    case "chatgpt": return json([{ id: "c", current_node: "b", mapping: {
      b: { parent: "q", message: { author: { role: "assistant" }, content: { parts: [answer] } } },
      root: { parent: null, message: null },
      q: { parent: "root", message: { author: { role: "user" }, create_time: 1.125, content: { parts: [text] } } },
      a: { parent: "q", message: { author: { role: "assistant" }, content: { parts: ["proposal 800 px"] } } },
    } }]);
    case "dsh": return lines({ type: "session", id: "thread" },
      { type: "user/message", seq: 1, time: 6000, data: { source: { kind: "user" }, content: user.content } },
      { type: "assistant/message", seq: 2, data: { message: assistant } });
    case "codex": return lines({ type: "session_meta", payload: { id: "thread" } },
      { type: "response_item", timestamp: ts, payload: { type: "message", role: "user",
        content: [{ type: "input_text", text }] } },
      { type: "response_item", payload: { type: "message", ...assistant } });
    case "opencode": return sqlSample(db => {
      db.exec("CREATE TABLE message(id,session_id,time_created,data); CREATE TABLE part(id,session_id,message_id,time_created,data)");
      for (const [i, m] of [user, assistant].entries()) {
        db.prepare("INSERT INTO message VALUES(?,?,?,?)").run("m" + i, "s", i,
          JSON.stringify({ role: m.role, parentID: i ? "m0" : null }));
        db.prepare("INSERT INTO part VALUES(?,?,?,?,?)").run("p" + i, "s", "m" + i, i, JSON.stringify(m.content[0]));
      }
    });
    case "claude-code": return lines({ type: "user", sessionId: "s", uuid: "u", message: user, timestamp: ts },
      { type: "assistant", sessionId: "s", uuid: "r", parentUuid: "u", message: assistant });
    case "claude-web": return json([{ uuid: "s", chat_messages: [
      { uuid: "q", sender: "human", text, created_at: ts }, { uuid: "a", sender: "assistant", content: assistant.content },
    ] }]);
    case "gemini": return json([{ id: "c", messages: [
      { role: "user", content: text, create_time: 1.25 }, { role: "model", parts: [{ text: answer }] },
    ] }]);
    case "gemini-cli": return lines({ sessionId: "s" }, { type: "user", id: "u", timestamp: ts, content: [{ text }] },
      { type: "gemini", id: "r", content: answer });
    case "cursor": return sqlSample(db => {
      db.exec("CREATE TABLE cursorDiskKV(key TEXT PRIMARY KEY, value TEXT)");
      const put = (key: string, value: unknown) =>
        db.prepare("INSERT INTO cursorDiskKV VALUES(?,?)").run(key, JSON.stringify(value));
      const headers = [{ bubbleId: "u", type: 1 }, { bubbleId: "a", type: 2 }];
      put("composerData:s", { fullConversationHeadersOnly: headers });
      put("bubbleId:s:u", { ...headers[0], text, createdAt: ts });
      put("bubbleId:s:a", { ...headers[1], text: answer });
    });
    case "antigravity": return lines({ type: "USER_INPUT", source: "USER_EXPLICIT", step_index: 1, content: text, created_at: ts },
      { type: "PLANNER_RESPONSE", source: "MODEL", step_index: 2, content: answer });
    case "pi": return lines({ type: "session", id: "s" }, { type: "message", id: "u", timestamp: ts, message: user },
      { type: "message", id: "a", parentId: "u", message: assistant });
    case "github-copilot": return lines({ type: "session.start", data: { sessionId: "s" } },
      { type: "user.message", id: "q", timestamp: ts, data: { content: text } },
      { type: "assistant.message", id: "a", parentId: "q", data: { content: answer } });
    case "kimi": return lines({ type: "metadata", protocol_version: "1" },
      { type: "context.append_message", time: ts, origin: { kind: "user" }, message: user },
      { type: "context.append_loop_event", event: { type: "content.part", part: { type: "text", text: answer } } });
    case "qwen": return lines({ type: "user", uuid: "u", sessionId: "s", timestamp: ts, message: { parts: [{ text }] } },
      { type: "assistant", uuid: "a", parentUuid: "u", sessionId: "s", message: { parts: [{ text: answer }] } });
    case "openwebui": return sqlSample(db => {
      db.exec("CREATE TABLE chat(id,user_id,chat)");
      db.prepare("INSERT INTO chat VALUES(?,?,?)").run("s", "alice", JSON.stringify({ history: { currentId: "a", messages: {
        q: { parentId: null, role: "user", content: text, timestamp: 1.25 },
        a: { parentId: "q", role: "assistant", content: answer },
      } } }));
    });
    case "markdown": return Buffer.from("# Review\n\n" + text + "\n");
    case "csv": return Buffer.from('result,width\r\n"approved 640 px",640\r\n');
    case "git": return Buffer.from(["f".repeat(40), "", "1700000000", "Implement approved 640 px\n", ""].join("\0"));
    case "eml": return Buffer.from("Message-ID: <review@example.invalid>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n" + text);
    case "ics": return Buffer.from("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:test\r\n" +
      "DTSTART:20260106T140000Z\r\nSUMMARY:approved 640 px\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
  }
}
