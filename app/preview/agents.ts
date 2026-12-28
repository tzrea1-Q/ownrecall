import { zstdDecompressSync } from "node:zlib";
import { check, decode, id, isObject, list, maxBytes, normalizeRole, obj, optional, Records, str, time,
  type Entry, type Format, type Obj } from "./records.ts";

export function trees(format: Format, bytes: Buffer, out: Records) {
  const raw: unknown = JSON.parse(decode(bytes));
  if (format === "gemini" && isObject(raw) && isObject(raw.chunkedPrompt)) {
    const stream = "prompt";
    if (isObject(raw.systemInstruction)) out.add({ stream, native: "instructions",
      role: "system", body: raw.systemInstruction.parts });
    for (const [i, part] of list(raw.chunkedPrompt.chunks).map(obj).entries()) {
      const native = "chunk-" + i;
      if (part.isThought) { out.skip(native); continue; }
      out.add({ stream, native, role: part.role, body: part.text });
    }
    return;
  }
  const data = format === "gemini" && isObject(raw) ? raw.conversations : raw;
  const accounts = new Set<string>();
  for (const value of list(data)) {
    const c = obj(value);
    if (format === "chatgpt") {
      const stream = id(c.id ?? c.conversation_id);
      const nodes = obj(c.mapping);
      for (const [native, node] of Object.entries(nodes)) {
        const n = obj(node);
        check(n.id == null || n.id === native, "inconsistent node id");
        if (n.message === null && n.parent == null) {
          out.add({ stream, native, kind: "root", body: [] });
          continue;
        }
        const m = optional(n.message);
        const content = optional(m.content);
        const body = content.parts ?? (content.content_type === "code" ||
          content.content_type === "execution_output" ? [{ type: content.content_type, text: content.text }]
          : content.text);
        out.add({ stream, native, parent: n.parent, body, role: optional(m.author).role,
          at: time(m.create_time, true), omit: [
            ...(native === c.current_node ? ["branch" as const] : []),
            ...(optional(m.metadata).attachments ? ["attachments" as const] : []),
          ] });
      }
    } else if (format === "claude-web") {
      const stream = id(c.uuid);
      if (optional(c.account).uuid) accounts.add(str(obj(c.account).uuid));
      check(accounts.size <= 1, "mixed accounts");
      for (const m of list(c.chat_messages).map(obj)) {
        const attached = [m.files, m.attachments].some(a => Array.isArray(a) && a.length);
        out.add({ stream, native: id(m.uuid), role: m.sender, at: time(m.created_at),
          body: Array.isArray(m.content) && m.content.length ? m.content : m.text,
          omit: attached ? ["attachments"] : [] });
      }
    } else {
      const stream = id(c.id);
      for (const [i, m] of list(c.messages).map(obj).entries()) {
        check(["model", "user", "assistant", "system"].includes(str(m.role)));
        out.add({ stream, native: id(m.id, "row-" + i), role: m.role,
          body: m.parts ?? m.content, at: time(m.create_time, true) });
      }
    }
  }
}

const tools = (v: Obj) => Boolean(v.toolCalls || v.tool_calls || v.toolRequests || v.thoughts ||
  v.thinking || v.reasoningText);
export function geminiMessage(x: Obj, stream: string, loc: string): Entry | undefined {
  if (x.type === "user" || x.type === "gemini") return { stream, locator: loc, native: id(x.id, loc),
    role: x.type, body: x.content, at: time(x.timestamp), omit: tools(x) ? ["content"] : [] };
}

// Claude Code can wrap tool results and generated prompts in user messages.
export function claudeExclusion(row: Obj, legacy = false) {
  const parts = optional(row.message).content;
  const tool = legacy ? Boolean(row.toolUseResult) : row.toolUseResult != null;
  if (tool || (Array.isArray(parts) && parts.some(b => b?.type === "tool_result"))) return "tool";
  if (row.isMeta || row.isCompactSummary || row.isVirtual || row.isSynthetic) return "generated";
  if (row.type !== "user" && row.type !== "message") return "ambiguous";
}

type LogFormat = Format | "cursor-transcript" | "grok";
function event(format: LogFormat, x: Obj, stream: string, loc: string): Entry | undefined {
  const role = x.type;
  const m = optional(x.message);
  const d = optional(x.data);
  const p = optional(x.payload);
  const common = { stream, native: loc, at: time(x.timestamp), locator: loc };
  switch (format) {
    // Counts-only transcripts. Byte offsets never become durable evidence.
    case "cursor-transcript":
      if (x.role === "user" || x.role === "assistant") return { ...common, role: x.role, body: m.content };
      break;
    case "grok":
      if (role === "user" || role === "assistant" || role === "system" || role === "tool_result")
        return { ...common, role, body: x.content };
      break;
    case "dsh": {
      const entry = { ...common, native: id(x.seq, loc), at: time(x.time ?? x.createdAt) };
      if (role === "user/message") {
        const kind = optional(d.source).kind;
        return { ...entry, role: kind === "user" ? "user" : kind === "plugin" ? "plugin" : "unknown",
          body: d.content };
      }
      if (role === "assistant/message") return { ...entry, role: "assistant",
        body: optional(d.message).content ?? d.content };
      if (role === "tool/result") return { ...entry, role: "tool", body: d.content ?? d.output };
      break;
    }
    case "codex":
      if (role !== "response_item") break;
      if (p.type === "message") return { ...common, native: id(p.id, loc), role: p.role, body: p.content };
      if (p.type === "function_call_output") return { ...common, role: "tool", body: p.output };
      break;
    case "claude-code":
      if (!isObject(x.message) || !["message", "assistant", "user"].includes(String(role))) break;
      return { ...common, native: id(x.uuid), parent: x.parentUuid, role: m.role, body: m.content };
    case "gemini-cli": return geminiMessage(x, stream, loc);
    case "antigravity":
      if (x.type === "USER_INPUT" || x.type === "PLANNER_RESPONSE" || x.type === "RUN_COMMAND" ||
          x.type === "VIEW_FILE") return { ...common, native: id(x.step_index), at: time(x.created_at),
        role: x.type === "USER_INPUT" ? (x.source === "USER_EXPLICIT" ? "user" : "unknown") :
          x.type === "PLANNER_RESPONSE" ? "assistant" : "tool", body: x.content,
        omit: tools(x) ? ["content"] : [] };
      break;
    case "pi":
      if (role === "message") return { ...common, native: id(x.id), parent: x.parentId,
        role: m.role, at: common.at ?? time(m.timestamp), body: m.content };
      break;
    case "github-copilot":
      if (role === "user.message" || role === "assistant.message" || role === "tool.execution_complete") {
        const tool = role === "tool.execution_complete";
        return { ...common, native: id(x.id), parent: x.parentId, role: tool ? "tool" :
          role === "user.message" ? "user" : "assistant", body: tool ? optional(d.result).content ?? optional(d.error).message : d.content,
          omit: tools(d) ? ["content"] : [] };
      }
      break;
    case "kimi": {
      const origin = optional(x.origin).kind;
      const ev = optional(x.event);
      if (role === "context.append_message") return { ...common, at: time(x.time),
        role: origin === "user" && m.role === "user" ? "user" : "unknown", body: m.content };
      if (role === "context.append_loop_event" && ev.type === "content.part" &&
        optional(ev.part).type === "text") return { ...common, at: time(x.time),
        role: "assistant", body: obj(ev.part).text };
      break;
    }
    case "qwen":
      if (role === "assistant" || role === "user" || role === "tool_result") {
        return { ...common, native: id(x.uuid), parent: x.parentUuid, role, body: m.parts };
      }
      break;
  }
  return undefined;
}

export function codexChild(payload: Obj) {
  return [payload.source, optional(payload.meta).source].some(source =>
    source === "subagent" || Object.hasOwn(optional(source), "subagent"));
}

export function geminiContext(text: string) {
  return /^<session_context>[\s\S]*<\/session_context>$/.test(text.trim());
}

export function logBytes(input: Buffer) {
  return input.length >= 4 && input.readUInt32LE(0) === 0xfd2fb528 ?
    zstdDecompressSync(input, { maxOutputLength: maxBytes }) : input;
}

// One closed session per file. Event offsets refer to the decompressed UTF-8 bytes.
// Incomplete tails are rejected before writing anything, including earlier rows.
export function logs(format: LogFormat, input: Buffer, out: Records, startAt = 0, priorSession?: string,
    observe?: (line: Obj | null, kept: boolean) => void, projection: "formal" | "counts" | "claude-0.1.2" = "formal",
    origin = { subagent: false }) {
  const bytes = logBytes(input);
  if (format === "qwen") {
    let single: unknown;
    try { single = JSON.parse(decode(bytes)); } catch { /* multi-record JSONL */ }
    if (isObject(single) && Array.isArray(single.messages)) {
      const stream = id(single.sessionId);
      for (const m of single.messages.map(obj)) {
        const native = id(m.id);
        if (m.type !== "user" && m.type !== "qwen") { out.skip(native); continue; }
        const conflict = projection === "formal" && m.role != null && normalizeRole(m.role) !== "user";
        out.add({ stream, native, role: m.type === "qwen" ? "assistant" : conflict ? "unknown" : "user",
          at: time(m.timestamp), body: m.content, omit: tools(m) ? ["content"] : [] });
      }
      return;
    }
  }
  check(bytes.at(-1) === 10, "incomplete JSONL snapshot");
  let session = priorSession;
  for (let start = startAt; start < bytes.length;) {
    const end = bytes.indexOf(10, start);
    const loc = "byte:" + start;
    const line = decode(bytes.subarray(start, end));
    start = end + 1;
    if (!line.trim()) { out.skip(loc); observe?.(null, false); continue; }
    const x = obj(JSON.parse(line));
    const p = optional(x.payload);
    if (projection === "formal" && (
      (format === "codex" && x.type === "session_meta" && codexChild(p)) ||
      (format === "dsh" && x.type === "session" && x.origin === "subagent") ||
      (format === "gemini-cli" && x.kind && x.kind !== "main")
    )) origin.subagent = true;
    let sid: unknown;
    if (format === "codex" && x.type === "session_meta") sid = p.id ?? optional(p.meta).id;
    if ((format === "pi" || format === "dsh") && x.type === "session") sid = x.id;
    if (format === "github-copilot" && x.type === "session.start") sid = optional(x.data).sessionId;
    if (["claude-code", "gemini-cli", "qwen", "cursor-transcript", "grok"].includes(format)) sid = x.sessionId;
    if (sid != null) {
      check(session === undefined || session === sid, "mixed sessions");
      session = str(sid);
    }
    const row = event(format, x, session ?? "session", loc);
    if (!row) out.skip(loc);
    else {
      // Counts keep the declared role to reconcile exclusions separately.
      if (projection !== "counts" && normalizeRole(row.role) === "user") {
        const inner = optional(x.message).role;
        const parts = Array.isArray(row.body) ? row.body : [row.body];
        if ((format === "claude-code" && (claudeExclusion(x, projection === "claude-0.1.2") || x.isSidechain || x.agentId)) ||
            (format === "qwen" && inner != null && normalizeRole(inner) !== "user") ||
            (format === "codex" && parts.some(b => optional(b).type === "output_text"))) {
          row.role = "unknown";
        }
      }
      out.add(row);
      const item = out.items.at(-1)!;
      if (projection === "formal" && format === "gemini-cli" && item.role === "user" &&
          geminiContext(item.blocks.map(b => b.text).join(""))) out.unattribute(item);
    }
    observe?.(x, !!row);
  }
  if (origin.subagent) for (const item of out.items) out.unattribute(item);
  return session;
}
