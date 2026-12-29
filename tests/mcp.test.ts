// Drives the built product over stdio with both MCP eras. All records are invented.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const current = "2026-07-28", legacy = "2025-11-25", key = "io.modelcontextprotocol/";
let dir: string, program: string, project: string;

const env = () => ({ HOME: dir, TMPDIR: dir, PATH: process.env.PATH! });
function run(command: string, args: string[], cwd = dir) {
  const result = spawnSync(command, args, { cwd, env: env(), encoding: "utf8", timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trimEnd();
}
const owner = (...args: string[]) => run(process.execPath, ["ownrecall.mjs", ...args], program);

before(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "ownrecall-mcp-")));
  run("python3", ["-I", "-B", join(root, "build.py"), join(dir, "kit.zip")]);
  run("unzip", ["-q", "kit.zip"]);
  program = join(dir, "OwnRecall_Local_Alpha");
  project = join(dir, "sample");
  owner("sample", project);
});
after(() => rmSync(dir, { recursive: true, force: true }));

type Reply = { id: unknown; result?: any; error?: { code: number; message: string; data?: any } };
function server(t: TestContext, command: "setup" | "handoff", ...topics: string[]) {
  const config = JSON.parse(owner(command, project, "claude-code", ...topics)).mcpServers.ownrecall;
  const child = spawn(config.command, config.args, { cwd: dir, env: env(), stdio: ["pipe", "pipe", "ignore"] });
  t.after(() => { child.kill(); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  const send = (message: object) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const ask = async (method: string, params: object = {}): Promise<Reply> => {
    send({ id: ++id, method, params });
    const reply = JSON.parse((await lines.next()).value);
    assert.equal(reply.id, id);
    return reply;
  };
  const meta = (version: unknown = current) => ({ _meta: { [key + "protocolVersion"]: version, [key + "clientCapabilities"]: {} } });
  const modern = (method: string, params: object = {}) => ask(method, { ...params, ...meta() });
  const tool = async (name: string, args: object = {}) => {
    const { result } = await modern("tools/call", { name, arguments: args });
    return result.isError ? null : JSON.parse(result.content[0].text);
  };
  const close = async () => { const done = once(child, "close"); child.stdin.end(); assert.equal((await done)[0], 0); };
  return { send, ask, modern, meta, tool, close };
}

test("the 2025 handshake still works unchanged", async t => {
  const s = server(t, "setup", "width");
  assert.equal((await s.ask("tools/list")).error?.code, -32002);
  const hello = await s.ask("initialize", { protocolVersion: legacy, capabilities: {}, clientInfo: { name: "t", version: "1" } });
  assert.equal(hello.result.protocolVersion, legacy);
  s.send({ method: "notifications/initialized" });
  const listed = (await s.ask("tools/list")).result;
  assert.deepEqual(Object.keys(listed), ["tools"]);
  const got = (await s.ask("tools/call", { name: "get_context", arguments: {} })).result;
  assert.deepEqual(Object.keys(got), ["content"]);
  assert.equal(JSON.parse(got.content[0].text).quote, "我们决定改用 640 像素。");
  await s.close();
});

test("the 2026 protocol needs no handshake", async t => {
  const s = server(t, "setup", "width");
  const found = (await s.modern("server/discover")).result;
  assert.deepEqual(found.supportedVersions, [current, legacy]);
  assert.equal(found.resultType, "complete");
  assert.match(found.instructions, /get_context/);
  assert.equal(found._meta[key + "serverInfo"].name, "ownrecall");
  const listed = (await s.modern("tools/list")).result;
  assert.deepEqual(listed.tools.map((tool: any) => tool.name), ["get_context", "read_evidence"]);
  // Approvals can change at any time, so nothing may be cached or shared.
  assert.deepEqual([listed.ttlMs, listed.cacheScope], [0, "private"]);
  const record = await s.tool("get_context");
  assert.equal(record.use, "cite");
  assert.equal((await s.tool("read_evidence", { ref: record.ref })).text, "我们决定改用 640 像素。");
  assert.equal((await s.modern("ping")).error?.code, -32601);
  await s.close();
});

test("unsupported and malformed versions are refused without opening the legacy session", async t => {
  const s = server(t, "setup", "width");
  const old = await s.ask("tools/list", s.meta("1900-01-01"));
  assert.equal(old.error?.code, -32022);
  assert.deepEqual(old.error?.data, { supported: [current, legacy], requested: "1900-01-01" });
  assert.equal((await s.ask("tools/list", s.meta(7))).error?.code, -32602);
  assert.equal((await s.ask("tools/list", { _meta: { [key + "protocolVersion"]: current } })).error?.code, -32602);
  await s.modern("server/discover");
  assert.equal((await s.ask("tools/list")).error?.code, -32002);
  await s.close();
});

test("conversations sharing one process do not disturb each other's references", async t => {
  const s = server(t, "handoff", "width", "build");
  const a = await s.tool("get_context", { topic: "width" });
  const b = await s.tool("get_context", { topic: "width" });
  const other = await s.tool("get_context", { topic: "build" });
  assert.notEqual(a.ref, b.ref);
  for (const [ref, text] of [[a.ref, a.quote], [b.ref, b.quote], [other.ref, other.quote]]) {
    assert.equal((await s.tool("read_evidence", { ref })).text, text);
  }
  assert.equal(await s.tool("read_evidence", { ref: "00000000-0000-4000-8000-000000000000" }), null);
  // Withdrawing one source stops every reference to it, whoever holds it. The other topic is untouched.
  owner("revoke", project, "claude-code/revision");
  assert.equal(await s.tool("read_evidence", { ref: a.ref }), null);
  assert.equal(await s.tool("read_evidence", { ref: b.ref }), null);
  assert.deepEqual(await s.tool("get_context", { topic: "width" }), { topic: "width", status: "unknown", use: "abstain" });
  assert.equal((await s.tool("read_evidence", { ref: other.ref })).text, other.quote);
  await s.close();
});
