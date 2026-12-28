import { createHash } from "node:crypto";
import { type Stats, closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { Item, type Loss } from "@ownrecall/contract";
import { z } from "zod/v4";

export const formats = [
  "chatgpt", "dsh", "codex", "opencode", "claude-code", "claude-web", "gemini", "gemini-cli",
  "cursor", "antigravity", "pi", "github-copilot", "kimi", "qwen", "openwebui",
  "markdown", "csv", "git", "eml", "ics",
] as const;
export const name = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/);
export const scope = z.strictObject({ format: z.enum(formats), source: name });
export type Scope = z.infer<typeof scope>;
export type Format = Scope["format"];
export type Message = Extract<Item, { op: "upsert" }>;
type Role = Message["role"];
type Block = Message["blocks"][number];
export type Obj = Record<string, unknown>;
export const maxBytes = 32 * 1024 * 1024;
export const hash = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

export function check(ok: unknown, reason = "unsupported input"): asserts ok {
  if (!ok) throw Error(reason);
}

export function snapshot(path: string, limit = maxBytes, expected?: Stats) {
  check(lstatSync(path).isFile(), "regular file required");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = fstatSync(fd);
    if (expected) check(expected.dev===before.dev && expected.ino===before.ino &&
      expected.size===before.size && expected.ctimeMs===before.ctimeMs &&
      expected.mtimeMs===before.mtimeMs, "snapshot replaced");
    check(before.isFile() && before.size > 0 && before.size <= limit, "invalid file size");
    const data = Buffer.alloc(before.size);
    let at = 0;
    while (at < data.length) {
      const n = readSync(fd, data, at, data.length - at, null);
      check(n > 0, "snapshot changed");
      at += n;
    }
    const after = fstatSync(fd);
    check(before.size === after.size && before.mtimeMs === after.mtimeMs &&
      before.ctimeMs === after.ctimeMs, "snapshot changed");
    if (data.subarray(0, 16).equals(Buffer.from("SQLite format 3\0"))) {
      check(!["-wal", "-journal", "-shm"].some(s => existsSync(path + s)), "offline snapshot required");
    }
    return data;
  } finally { closeSync(fd); }
}

export const decode = (b: Buffer) => new TextDecoder("utf-8", { fatal: true }).decode(b);
export function isObject(x: unknown): x is Obj {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}
export function obj(x: unknown) { check(isObject(x)); return x; }
export function optional(x: unknown): Obj { return isObject(x) ? x : {}; }
export function list(x: unknown): unknown[] { check(Array.isArray(x)); return x; }
export function str(x: unknown): string { check(typeof x === "string" && x.length); return x; }
export function id(x: unknown, fallback?: string): string {
  if (Number.isSafeInteger(x)) return String(x);
  return str(x ?? fallback);
}
export function time(x: unknown, seconds = false): number | null {
  if (typeof x === "number") {
    const ms = seconds ? Math.round(x * 1000) : x;
    return Number.isSafeInteger(ms) ? ms : null;
  }
  if (typeof x !== "string") return null;
  const zone = /(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/i.exec(x);
  if (!zone) return null;
  // Check the source calendar before applying its offset. Date.parse rolls Feb 30 into March.
  const local = x.slice(0, zone.index);
  const iso = /^((?:\d{4}|[+-]\d{6})-\d\d-(\d\d))[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)[ \t]*$/i.exec(local);
  if (iso) {
    if (new Date(iso[1] + "T00:00Z").getUTCDate() !== Number(iso[2])) return null;
  } else {
    // Validate the whole mail header so a second month cannot override the first.
    const mail = /^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),?[ \t]*)?((\d{1,2})[ \t]+[a-z]{3}[ \t]+[1-9]\d{3})[ \t]+(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?[ \t]+$/i.exec(local);
    if (!mail || new Date(mail[1] + " GMT").getUTCDate() !== Number(mail[2])) return null;
  }
  const ms = Date.parse(iso ? iso[1] + "T" + iso[3] + zone[0] : x);
  return Number.isFinite(ms) ? ms : null;
}

const roles = new Map<string, Role>([
  ["human", "user"], ["user", "user"], ["assistant", "assistant"], ["model", "assistant"],
  ["ai", "assistant"], ["gemini", "assistant"], ["system", "system"], ["developer", "system"],
  ["tool", "tool"], ["toolResult", "tool"], ["tool_result", "tool"], ["plugin", "plugin"],
]);

export function normalizeRole(value:unknown): Role {
  return typeof value === "string" ? roles.get(value) ?? "unknown" : "unknown";
}

// Do not index opaque payloads, model thoughts, credentials, base64 or arbitrary tool arguments.
function blocks(value: unknown, role: Role) {
  const result: Block[] = [];
  let omitted = false;
  const parts = Array.isArray(value) ? value : [value];
  for (const raw of parts) {
    const part = optional(raw);
    const type = part.type;
    const text = typeof raw === "string" ? raw : part.text;
    if (typeof text !== "string" || part.thought || part.isThought ||
      (type && !["text", "input_text", "output_text", "code", "execution_output", "tool"].includes(String(type)))) {
      omitted = true;
      continue;
    }
    const kind = role === "tool" || type === "execution_output" || type === "tool" ? "tool" :
      type === "code" ? "code" : "text";
    for (let start = 0; start < text.length || start === 0;) {
      let end = Math.min(start + 65_536, text.length);
      if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1]!)) end--;
      result.push({ type: kind, text: text.slice(start, end) });
      check(result.length <= 64, "too many content blocks");
      if (!text.length) break;
      start = end;
    }
  }
  return { result, omitted };
}

export type Entry = {
  stream: string; native: string; body: unknown; role?: unknown; parent?: unknown;
  at?: number | null; kind?: Message["kind"]; locator?: string; omit?: Loss["field"][];
};

export class Records {
  items: Message[] = [];
  losses: Loss[] = [];
  #bytes = 0;
  #skipped = 0;

  get projectedBytes() { return this.#bytes; }

  skip(locator: string) {
    // Match the cumulative append limit. Field omissions belong to retained
    // items and must not change the skip budget based on input order.
    check(this.#skipped < 100_000, "too many losses");
    this.#skipped++;
    this.losses.push({ action: "skip", locator, field: null, code: "unsupported" });
  }

  add(e: Entry) {
    const role = normalizeRole(e.role);
    const root = e.kind === "root";
    const { result, omitted } = blocks(e.body, role);
    const identity = JSON.stringify([e.stream, e.native]);
    const locator = e.locator ?? (identity.length <= 512 ? identity : "sha256:" + hash(identity));
    const item = Item.parse({ stream: e.stream, nativeId: e.native, revision: "pending",
      locator, timeMs: e.at ?? null, op: "upsert", kind: e.kind ?? "message",
      parentId: e.parent ?? null, role, blocks: root ? [] : result });
    check(item.op === "upsert");
    this.#bytes += Buffer.byteLength(JSON.stringify(item));
    check(this.#bytes <= 64 * 1024 * 1024 && this.items.length < 100_000, "projection too large");
    const missing = new Set(e.omit);
    if (!root && (omitted || !result.length)) missing.add("content");
    if (e.role != null && role === "unknown") missing.add("role");
    for (const field of missing) this.losses.push({ action: "omit", field, locator, code: "unsupported" });
    this.items.push(item);
  }

  // A session header can follow the messages whose attribution it changes.
  unattribute(item: Message) {
    if (item.role !== "user") return;
    item.role = "unknown";
    this.#bytes += "unknown".length - "user".length;
    check(this.#bytes <= 64 * 1024 * 1024, "projection too large");
    this.losses.push({ action: "omit", field: "role", locator: item.locator, code: "unsupported" });
  }

  // Emit parents before children across v1 batch boundaries. A missing parent is
  // an explicit loss. Duplicate identities and cycles invalidate the snapshot.
  finish(continuation = false) {
    check(continuation || this.items.some(i => i.blocks.length), "no supported records");
    const key = (s: string, n: string) => JSON.stringify([s, n]);
    const byId = new Map(this.items.map(i => [key(i.stream, i.nativeId), i]));
    check(byId.size === this.items.length, "duplicate source identity");
    const ordered: Message[] = [];
    const done = new Set<Message>();
    for (const row of this.items) {
      const path = new Set<Message>();
      let next: Message | undefined = row;
      while (next && !done.has(next)) {
        check(!path.has(next), "source cycle");
        path.add(next);
        if (!next.parentId) break;
        const parent: Message | undefined = byId.get(key(next.stream, next.parentId));
        if (!parent) {
          this.losses.push({ locator: next.locator, action: "omit", field: "relation", code: "broken-link" });
          next.parentId = null;
        }
        next = parent;
      }
      for (const row of [...path].reverse()) { ordered.push(row); done.add(row); }
    }
    return { items: ordered, losses: this.losses };
  }
}
