import { z } from "zod/v4";

const id = z.string().min(1).max(256).regex(/^[^\s\u0000-\u001f\u007f]+$/u);
const count = z.int().min(0);
const role = z.enum(["user", "assistant", "system", "tool", "plugin", "unknown"]);
const field = z.enum(["attachments", "branch", "content", "role", "time", "metadata", "relation"]);

export const Binding = z.strictObject({
  vault: id, provider: id, account: id, device: id, profile: id, channel: id,
});

export const Manifest = z.strictObject({
  protocol: z.literal("ownrecall.input/1"),
  connector: id,
  version: id,
  format: z.enum(["tree", "jsonl", "zstd-jsonl", "sqlite", "export", "mock-page"]),
  cursorUnit: z.enum(["bytes", "rows", "pages"]),
  deletion: z.enum(["unknown", "explicit"]),
  fidelity: z.enum(["projection", "native"]),
  unsupported: z.array(field).max(7),
  network: z.literal("none"),
});

export const Plan = z.strictObject({
  binding: Binding,
  manifest: Manifest,
  scan: id,
  policyEpoch: count,
});

const identity = {
  stream: id,
  nativeId: id,
  revision: id,
  locator: z.string().min(1).max(512),
  timeMs: z.int().nullable(),
};

export const Item = z.discriminatedUnion("op", [
  z.strictObject({
    ...identity,
    op: z.literal("upsert"),
    kind: z.enum(["message", "document", "event", "commit", "cell", "root"]),
    parentId: id.nullable(),
    role,
    blocks: z.array(z.strictObject({
      type: z.enum(["text", "code", "tool"]),
      text: z.string().max(65_536),
    })).max(64),
  }),
  z.strictObject({ ...identity, op: z.literal("delete") }),
]);

export const Loss = z.strictObject({
  locator: z.string().min(1).max(512),
  code: z.enum(["unsupported", "redacted", "malformed", "partial-tail", "broken-link", "rate-limit", "denied"]),
  field: field.nullable(),
  action: z.enum(["skip", "omit", "retry"]),
});

export const Batch = z.strictObject({
  protocol: z.literal("ownrecall.input/1"),
  binding: Binding,
  scan: id,
  policyEpoch: count,
  from: count,
  next: count,
  state: z.enum(["more", "complete", "incomplete"]),
  seen: count,
  items: z.array(Item).max(1000),
  losses: z.array(Loss).max(1000),
});

export type Binding = z.infer<typeof Binding>;
export type Manifest = z.infer<typeof Manifest>;
export type Plan = z.infer<typeof Plan>;
export type Item = z.infer<typeof Item>;
export type Loss = z.infer<typeof Loss>;
export type Batch = z.infer<typeof Batch>;

export type Receipt = Readonly<{
  key: string;
  digest: string;
  next: number;
  state: Batch["state"];
}>;

// Core issues the immutable plan and supplies a scoped reader. A connector cannot commit.
export interface Connector<Reader> {
  readonly manifest: Manifest;
  probe(reader: Reader): Promise<"match" | "ambiguous" | "unknown">;
  readBatch(reader: Reader, plan: Readonly<Plan>, from: number): Promise<unknown>;
  ack(receipt: Receipt): Promise<void>;
}
