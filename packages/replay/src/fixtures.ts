import type { Loss, Manifest, Plan } from "@ownrecall/contract";
import type { Input, Row } from "./readers.ts";

export type Fixture = {
  name: string;
  plan: Plan;
  input: Input;
  expected: {
    ids: string[];
    next: number;
    losses: Loss[];
  };
};

function sample(name: string, provider: string, input: Input, ids: string[], next: number,
  losses: Loss[] = [], unsupported: Manifest["unsupported"] = ["metadata"]): Fixture {
  const format = input.format;
  return {
    name, input, expected: { ids, next, losses },
    plan: {
      binding: { vault: "test", account: "alice", profile: "default", device: "lab",
        channel: format, provider },
      scan: name + "-01", policyEpoch: 1,
      manifest: {
        protocol: "ownrecall.input/1", connector: "synthetic/" + name, version: "1.0.0",
        format, deletion: "unknown", fidelity: "projection", network: "none", unsupported,
        cursorUnit: format === "mock-page" ? "pages" :
          format === "jsonl" || format === "zstd-jsonl" ? "bytes" : "rows",
      },
    },
  };
}

function treeNode(parent: string, role: Row["role"], text: string, seconds: number) {
  return { parent, message: { author: { role }, content: { parts: [text] }, create_time: seconds } };
}

const first = '{"seq":1,"time":2000,"type":"user/message","data":{"source":{"kind":"user"},"content":[{"type":"text","text":"比较缩图宽度"}]}}\n';
const log = Buffer.from(first + '{bad}\n{"seq":2');
// Two independent Zstd frames and a truncated third. Exercise compressed offsets
// without depending on this machine's compression level or dictionary.
const frames = [
  "KLUv/SCQjQMA0gcZGnBpdWZN9EJGaQ20JLNl4upXgWSMkUoUKAGLgBgL0YGlNLlZmmjPOTU3rPlrLA2cx6v4EtLLvqwdPtFMJWU5pxGmDj+e0qCXtK4iPgghI/1ErY+RRhz6+EkhfCJ4h4rTd4v1EgMAqlHmQg1tUPY=",
  "KLUv/SCSjQMAgkcYGnBpdeaoVvhBdjN/pFyEzliFPnaKZsbTs54IgBgL0YFlX0pD3JVBENyEzA9rHDRHawNrehNfgnrZl7XkjFbMOJ4S2J4XNVqknOecQv1lrLNQI/6cvgG99yVI/qDVd8p6CQQAqlFooaivkmitAgU=",
  "KLUv/SB7FQMAEoYUGoA5LQbluy2FGJv9KWDNCyaMrYHOOOqoRD8BgLUI6wOiVSj47FXkDu5NuSkxtvWRkCENpST6cuPisRljzp0I2u3cidTtLKBqIgGVqnwnYrEvAQQAqlFo",
].map(data => Buffer.from(data, "base64"));

export const fixtures: Fixture[] = [
  sample("chat", "chatgpt", { format: "tree", current_node: "a2", mapping: {
    root: { parent: null, message: null },
    q: treeNode("root", "user", "Pick a preview width for v2.", 1),
    a1: treeNode("q", "assistant", "Old suggestion: 800 px.", 1.2),
    a2: treeNode("q", "assistant", "Try 640 px instead.", 1.5),
  } }, ["root", "q", "a1", "a2"], 4, [
    { locator: "mapping/a2", action: "omit", code: "unsupported", field: "metadata" },
  ]),
  sample("log", "dsh", { format: "jsonl", bytes: log }, ["seq-1"], Buffer.byteLength(first) + 6, [
    { locator: "byte:" + Buffer.byteLength(first), action: "skip", code: "malformed", field: null },
    { locator: "byte:" + (Buffer.byteLength(first) + 6), action: "retry", code: "partial-tail", field: null },
  ]),
  sample("frames", "dsh", { format: "zstd-jsonl", frames }, ["seq-1", "seq-2"], 244, [
    { locator: "frame:244", action: "retry", code: "partial-tail", field: null },
  ]),
  sample("db", "synthetic-sqlite", { format: "sqlite", rows: [
    { id: "b", seq: 2, role: "assistant", parent: "a", text: "Deployment unknown.", at: 6000 },
    { id: "a", seq: 1, role: "user", text: "Check the release.", at: 5000 },
  ] }, ["a", "b"], 2),
  sample("mail", "synthetic-mail", { format: "export", records: [
    { id: "approval", kind: "document", role: "unknown", text: "v2 approved at 640 px.", at: 4000, attachment: true },
    { id: "move", kind: "document", role: "unknown", text: "Moved from Tuesday to Thursday effective at t=7000.", at: 9000 },
    { id: "cancel", kind: "document", role: "unknown", text: "Thursday meeting cancelled.", at: 12000 },
  ] }, ["approval", "move", "cancel"], 3, [
    { locator: "records/approval", action: "omit", code: "unsupported", field: "attachments" },
  ], ["metadata", "attachments"]),
  sample("test", "synthetic-sheet", { format: "export", records: [
    { id: "B2", kind: "cell", role: "unknown", text: "v1 800 px passed.", at: 1000 },
    { id: "B3", kind: "cell", role: "unknown", text: "v2 640 px passed.", at: 3000 },
  ] }, ["B2", "B3"], 2),
  sample("repo", "synthetic-git", { format: "export", records: [
    { id: "c1", kind: "commit", role: "unknown", text: "Initial v1 width 800 px.", at: 2000 },
    { id: "c2", kind: "commit", role: "unknown", text: "Implement v2 width 640 px.", at: 5000 },
  ] }, ["c1", "c2"], 2),
  sample("cal", "synthetic-calendar", { format: "export", records: [
    { id: "invite", kind: "event", role: "unknown", text: "Tuesday meeting planned.", at: 1000 },
    { id: "room", kind: "event", role: "unknown", text: "Room A booked for Thursday.", at: 10000 },
  ] }, ["invite", "room"], 2),
  sample("web", "synthetic-web", { format: "mock-page", pages: [
    { status: 200, rows: [
      { id: "bot", role: "assistant", text: "I think 800 px shipped.", at: 6000 },
      { id: "rumor", role: "assistant", text: "I think the meeting already happened.", at: 11000 },
    ] },
    { status: 403 },
    { status: 200, rows: [{ id: "blocked", role: "user", text: "Must stay unread.", at: 13000 }] },
  ] }, ["bot", "rumor"], 1, [
    { locator: "page/1", action: "retry", code: "denied", field: null },
  ]),
];
