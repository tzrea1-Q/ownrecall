// Small readers for controlled, synthetic inputs. No user paths or network clients.
import { DatabaseSync } from "node:sqlite";
import { zstdDecompressSync } from "node:zlib";
import { parsePlan, validateBatch, type Batch, type Item, type Loss, type Plan } from "@ownrecall/contract";

type Role = Extract<Item, { op: "upsert" }>["role"];
export type Row = {
  id: string;
  role: Role;
  text: string;
  at: number | null;
  parent?: string;
  kind?: Extract<Item, { op: "upsert" }>["kind"];
};

export type Input =
  | { format: "tree"; current_node: string; mapping: Record<string, {
      parent: string | null;
      message: { author: { role: Role }; content: { parts: string[] }; create_time: number | null } | null;
    }> }
  | { format: "jsonl"; bytes: Buffer }
  | { format: "zstd-jsonl"; frames: Buffer[] }
  | { format: "sqlite"; rows: (Row & { seq: number })[] }
  | { format: "export"; records: (Row & { attachment?: boolean })[] }
  | { format: "mock-page"; pages: ({ status: 200; rows: Row[] } | { status: 403 | 429 })[] };

function item(stream: string, row: Row, locator: string): Item {
  const kind = row.kind ?? "message";
  return {
    op: "upsert", stream, nativeId: row.id, revision: "1", kind,
    role: row.role, timeMs: row.at, locator, parentId: row.parent ?? null,
    blocks: kind === "root" ? [] : [{ type: "text", text: row.text }],
  };
}

function event(line: Buffer): Row | null {
  try {
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line));
    const part = value.data?.content?.[0];
    if (!Number.isSafeInteger(value.seq) || value.seq < 0 || !Number.isSafeInteger(value.time) ||
        !Array.isArray(value.data.content) || value.data.content.length !== 1 ||
        part?.type !== "text" || typeof part.text !== "string") return null;
    const source = value.data.source?.kind;
    let role: Role;
    if (value.type === "assistant/message") role = "assistant";
    else if (value.type === "user/message") {
      role = source === "user" ? "user" : source === "plugin" ? "plugin" : "unknown";
    } else return null;
    return { id: "seq-" + value.seq, role, text: part.text, at: value.time };
  } catch {
    return null;
  }
}

function readLogs(raw: Extract<Input, { format: "jsonl" | "zstd-jsonl" }>, batch: Batch, stream: string): void {
  const retry = (locator: string, code: "partial-tail" | "malformed" = "partial-tail") => {
    batch.state = "incomplete";
    batch.losses.push({ locator, code, action: "retry", field: null });
  };
  const compressed = raw.format === "zstd-jsonl";
  const parts = compressed ? raw.frames : [raw.bytes];
  for (const part of parts) {
    const offset = batch.next;
    let bytes: Buffer;
    try {
      bytes = compressed ? zstdDecompressSync(part, { maxOutputLength: 1_048_576 }) : part;
    } catch (error) {
      const truncated = error instanceof Error && "code" in error && error.code === "Z_BUF_ERROR";
      retry("frame:" + offset, truncated ? "partial-tail" : "malformed");
      return;
    }
    // Compressed checkpoint units are independent, line-aligned frames.
    if (compressed && bytes.at(-1) !== 10) {
      retry("frame:" + offset);
      return;
    }
    let start = 0;
    while (start < bytes.length) {
      const end = bytes.indexOf(10, start);
      if (end < 0) {
        retry("byte:" + start);
        return;
      }
      const locator = compressed ? "frame:" + offset + "/" + start : "byte:" + start;
      const row = event(bytes.subarray(start, end));
      if (row) batch.items.push(item(stream, row, locator));
      else batch.losses.push({ locator, code: "malformed", field: null, action: "skip" });
      start = end + 1;
      if (!compressed) batch.next = start;
    }
    if (compressed) batch.next += part.length;
  }
}

// An in-memory database with fixed SQL lets us exercise ordering without shipping
// binary databases or executing SQL from fixtures.
function snapshot(rows: Extract<Input, { format: "sqlite" }>["rows"]): Row[] {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE messages (id TEXT PRIMARY KEY, seq INTEGER, payload TEXT)");
    const insert = db.prepare("INSERT INTO messages VALUES (?, ?, ?)");
    for (const row of rows) insert.run(row.id, row.seq, JSON.stringify(row));
    db.exec("PRAGMA query_only = ON");
    return db.prepare("SELECT payload FROM messages ORDER BY seq, id").all()
      .map(row => JSON.parse(String(row.payload)));
  } finally {
    db.close();
  }
}

export function read(inputPlan: Plan, stream: string, raw: Input): Batch {
  const plan = parsePlan(inputPlan);
  if (raw.format !== plan.manifest.format) throw new Error("format mismatch");
  const { binding, policyEpoch, scan } = plan;
  const items: Item[] = [];
  const losses: Loss[] = [];
  const batch: Batch = {
    protocol: plan.manifest.protocol, binding, policyEpoch, scan,
    from: 0, next: 0, seen: 0, state: "complete", items, losses,
  };
  switch (raw.format) {
    case "tree":
      if (!Object.hasOwn(raw.mapping, raw.current_node)) throw new Error("missing head");
      losses.push({ locator: "mapping/" + raw.current_node, action: "omit", code: "unsupported", field: "metadata" });
      for (const [id, node] of Object.entries(raw.mapping)) {
        const msg = node.message;
        items.push(item(stream, {
          id, role: msg?.author.role ?? "unknown", text: msg?.content.parts.join("") ?? "",
          at: msg?.create_time == null ? null : Math.round(msg.create_time * 1000),
          kind: msg === null ? "root" : "message",
          ...(node.parent === null ? {} : { parent: node.parent }),
        }, "mapping/" + id));
      }
      batch.next = items.length;
      break;
    case "jsonl":
    case "zstd-jsonl":
      readLogs(raw, batch, stream);
      break;
    case "sqlite":
      for (const row of snapshot(raw.rows)) items.push(item(stream, row, "messages/" + row.id));
      batch.next = items.length;
      break;
    case "export":
      for (const row of raw.records) {
        const locator = "records/" + row.id;
        items.push(item(stream, row, locator));
        if (row.attachment) {
          losses.push({ locator, code: "unsupported", field: "attachments", action: "omit" });
        }
      }
      batch.next = items.length;
      break;
    case "mock-page":
      for (const page of raw.pages) {
        const locator = "page/" + batch.next;
        if (page.status !== 200) {
          losses.push({ locator, code: page.status === 403 ? "denied" : "rate-limit",
            field: null, action: "retry" });
          batch.state = "incomplete";
          break;
        }
        for (const row of page.rows) items.push(item(stream, row, locator + "/" + row.id));
        batch.next++;
      }
      break;
  }
  batch.seen = items.length + losses.filter(loss => loss.action === "skip").length;
  return validateBatch(plan, batch);
}
