import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { sampleSnapshots } from "./alpha-demo.ts";
import { check, list, obj, str, type Obj } from "./records.ts";

type Config = { command: string; args: string[]; cwd: string };
type Call = (name: string, args?: Obj) => Promise<Obj | null>;
const protocolVersion = "2025-11-25";

// The bundled server and owner CLI both emit JSON.stringify output. Check
// both layers before relying on a parsed field that could hide an earlier key.
function ownObject(text: string) {
  const data = obj(JSON.parse(text));
  check(JSON.stringify(data) === text);
  return data;
}

// Use only the two exact shapes emitted by our own setup. Never run a command
// supplied by the user, a client, or a file found in the working directory.
function configuration(raw: string, cwd: string, client: "codex" | "claude-code", topic: string): Config {
  let config: Obj;
  if (client === "codex") {
    const match = /^\[mcp_servers\.ownrecall\]\ncommand = (.+)\nargs = (.+)$/.exec(raw);
    check(match);
    config = { command: JSON.parse(match[1]!), args: JSON.parse(match[2]!) };
  } else {
    config = obj(obj(ownObject(raw).mcpServers).ownrecall);
    check(config.type === "stdio");
  }
  const command = str(config.command);
  const args = list(config.args).map(str);
  assert.equal(command, realpathSync(process.execPath));
  assert.deepEqual(args.slice(0, 5), [realpathSync(process.argv[1]!), "mcp", join(cwd, "project"), client, topic]);
  check(args.length === 6 && /^[0-9a-f]{64}$/.test(args[5]!));
  return { command, args, cwd };
}

const options = (cwd: string) => ({ cwd, env: { HOME: cwd, TMPDIR: cwd }, timeout: 30_000, killSignal: "SIGKILL" as const });

async function session<T>({ command, args, cwd }: Config, run: (call: Call) => Promise<T>) {
  const child = spawn(command, args, { ...options(cwd), stdio: ["pipe", "pipe", "ignore"] });
  const closed = once(child, "close").catch(() => []);
  child.stdin.on("error", () => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method: string, params: Obj = {}) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    const line = await lines.next();
    check(!line.done);
    const reply = ownObject(line.value);
    assert.deepEqual(reply, { jsonrpc: "2.0", id, result: reply.result });
    return obj(reply.result);
  }
  const call: Call = async (name, args = {}) => {
    const result = await rpc("tools/call", { name, arguments: args });
    // Only a structured tool rejection is a pass for a negative control.
    if (result.isError) {
      assert.deepEqual(result, { isError: true, content: [{ type: "text", text: "Invalid or unavailable evidence request" }] });
      return null;
    }
    const text = str(obj(list(result.content)[0]).text);
    assert.deepEqual(result, { content: [{ type: "text", text }] });
    return ownObject(text);
  };
  try {
    const hello = await rpc("initialize", { protocolVersion, capabilities: {},
      clientInfo: { name: "ownrecall-self-check", version: "1" } });
    check(hello.protocolVersion === protocolVersion);
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    const tools = list((await rpc("tools/list")).tools).map(obj);
    assert.deepEqual(tools.map(t => t.name), ["get_context", "read_evidence"]);
    check(tools.every(t => obj(t.annotations).readOnlyHint === true));
    return await run(call);
  } finally {
    child.stdin.end();
    assert.equal((await closed)[0], 0);
    check((await lines.next()).done);
  }
}

type Expected = { topic: string; kind: string; quote: string; source: Obj };
async function cite(call: Call, expected: Expected) {
  const record = await call("get_context");
  check(record && Number.isSafeInteger(record.known));
  const ref = str(record.ref);
  assert.deepEqual(record, { ...expected, status: "confirmed", known: record.known, ref, use: "cite" });
  assert.deepEqual(await call("read_evidence", { ref }),
    { ref, text: expected.quote, source: expected.source, next: null });
  return ref;
}

async function stopped(call: Call, topic: string, ref: string) {
  assert.equal(await call("read_evidence", { ref }), null);
  assert.deepEqual(await call("get_context"), { topic, status: "unknown", use: "abstain" });
}

type Stage = (step: string, next?: string) => void;
async function exercise(cwd: string, stage: Stage) {
  const root = join(cwd, "project");
  function cli(args: string[], input = "") {
    const proc = spawnSync(process.execPath, [process.argv[1]!, ...args], { ...options(cwd), input, encoding: "utf8" });
    assert.equal(proc.status, 0);
    return proc.stdout.trimEnd();
  }
  const owner = (args: string[], input = "") => ownObject(cli(args, input));
  const setup = (client: "codex" | "claude-code", topic: string) =>
    configuration(cli(["setup", root, client, topic]), cwd, client, topic);

  // No arbitrary inputs. Preview and confirm the single expected synthetic
  // quote via the same launcher that a local owner uses.
  function approve(index: 0 | 1 | 2, action: "remember" | "correct", topic: string, kind: string): Expected {
    const [{ format, source }, , quote] = sampleSnapshots[index];
    const scope = format + "/" + source;
    const args = [action, root, topic, kind, scope];
    const preview = owner(args, quote);
    const choices = list(preview.candidates);
    check(preview.applied === false && choices.length === 1);
    const candidate = obj(choices[0]);
    check(candidate.scope === scope && candidate.kind === kind && candidate.quote === quote);
    check(owner([...args, "--confirm", str(candidate.token)], quote).applied === true);
    const { locator, block, start, end } = candidate;
    return { topic, kind, quote, source: { format, source, locator, block, start, end } };
  }

  const install = "请核对 Node.js 24.12 至 24.x、程序完整性和本机子进程权限，再运行 self-check。";
  stage("建库与导入三份合成快照", install);
  check(owner(["init", root]).created === true);
  for (const [{ format, source }, body] of sampleSnapshots) {
    const path = join(cwd, format + (format === "markdown" ? ".md" : ".jsonl"));
    writeFileSync(path, body, { flag: "wx", mode: 0o600 });
    const args = ["import", root, format + "/" + source, path];
    const preview = owner(args);
    check(preview.applied === false && owner([...args, "--confirm", str(preview.token)]).applied === true);
  }
  stage("确认两条独立引文", install);
  const first = approve(0, "remember", "width", "decision");
  const build = approve(2, "remember", "build", "fact");
  stage("生成 Claude Code 旁证配置", install);
  const side = setup("claude-code", "build");
  stage("Codex 配置回读", install);
  const old = setup("codex", "width");
  const { revised, oldRef } = await session(old, async call => {
    const ref = await cite(call, first);
    stage("拒绝跨主题读取");
    assert.equal(await call("get_context", { topic: "build" }), null);
    stage("更正后拒绝旧配置与旧引用");
    const updated = approve(1, "correct", "width", "decision");
    await stopped(call, "width", ref);
    await session(old, restarted => stopped(restarted, "width", ref));
    return { revised: updated, oldRef: ref };
  });

  stage("Claude Code 配置回读", install);
  const current = setup("claude-code", "width");
  await session(current, async call => {
    const ref = await cite(call, revised);
    stage("Claude Code 拒绝跨配置与重连前的引用");
    assert.equal(await call("read_evidence", { ref: oldRef }), null);
    await session(current, async reopened => {
      const fresh = await cite(reopened, revised);
      assert.notEqual(ref, fresh);
      assert.equal(await reopened("read_evidence", { ref }), null);
    });
    stage("来源撤权后拒绝本次引用");
    check(owner(["revoke", root, "claude-code/revision"]).ok === true);
    await stopped(call, "width", ref);
    stage("重建索引并重启后仍停止交付");
    check(owner(["reindex", root]).ok === true);
    check(owner(["recall", root, "width"]).reason === "source_disabled");
    await session(current, reopened => stopped(reopened, "width", ref));
  });

  stage("独立主题回读与单独撤回");
  await session(side, async call => {
    const ref = await cite(call, build);
    const args = ["withdraw", root, "build"];
    const preview = owner(args);
    const token = str(obj(list(preview.candidates)[0]).token);
    check(preview.applied === false && owner([...args, "--confirm", token]).applied === true);
    await stopped(call, "build", ref);
    check(owner(["recall", root, "build"]).reason === "withdrawn");
  });
  stage("核验临时库");
  check(owner(["verify", root]).ok === true);
  return { ok: true as const, synthetic: true, approval: "scripted", transport: "stdio",
    configurations: ["codex", "claude-code"], before: first.quote, corrected: revised.quote,
    staleRefRejected: true, afterRevocationAndRestart: "unknown", independent: build.quote, afterWithdrawal: "unknown" };
}

export async function selfCheck() {
  let step = "创建合成自查目录";
  let next = "请核对系统临时目录是否存在、可写且有足够空间，再运行 self-check。";
  function stage(label: string, advice = "请暂停真实交接，核对安装并在新目录复跑 self-check。不要使用缓存引文。") {
    step = label;
    next = advice;
  }
  try {
    const dir = mkdtempSync(join(tmpdir(), "ownrecall-self-check-"));
    try {
      return await exercise(realpathSync(dir), stage);
    } finally {
      try { rmSync(dir, { recursive: true, force: true }); }
      catch {
        stage("清理合成自查目录", "请核对临时目录权限和本次 ownrecall-self-check- 目录中的合成文件。");
        throw Error("cleanup");
      }
    }
  } catch {
    // Never relay child diagnostics, generated credentials or local paths.
    return { ok: false as const, step, next };
  }
}
