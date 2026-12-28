import { readSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { isatty } from "node:tty";
import { Vault } from "@ownrecall/vault";
import { binding } from "./import.ts";
import { check, decode, name, snapshot } from "./records.ts";
import { change, ingest, inventory, kindName, sourceScope, recall, vaultId, type Change } from "./alpha-owner.ts";
import { clientName, projectIdentity, host, setup } from "./alpha-mcp.ts";
import { hostGroup, setupGroup } from "./alpha-group.ts";
import { work } from "./alpha-work.ts";
import { runOwnerStream } from "./alpha-session.ts";
import { demo, sampleProject } from "./alpha-demo.ts";
import { activity } from "./alpha-activity.ts";
import { selfCheck } from "./alpha-solo.ts";
import { backup, restore } from "./alpha-recovery.ts";

const help = [
  "OwnRecall Local Alpha · Node 24.12+ (24.x)",
  "  self-check                        合成自查两种交接配置、更正与撤权，无需安装助手",
  "  demo                              合成演示，无需私人资料或模型",
  "  sample DIR                        新建可反复查询的合成示例库",
  "  work DIR [--new]                  在终端连续处理多个主题，--new 新建项目",
  "  work DIR [--new] --jsonl          限受信库主脚本逐项预览及确认，禁止交给助手",
  "  start DIR                         交互建库、导入、选取引文与交接",
  "  init DIR                          新建独立项目库",
  "  status|verify|reindex DIR          来源与容量 / 核验 / 重建索引",
  "  backup DIR ARCHIVE KEY_FILE STATE_FILE       停写后分别新建加密备份、密钥及状态文件",
  "  restore NEW_DIR ARCHIVE KEY_FILE STATE_FILE  核对原库，一次性恢复到全关的隔离库",
  "  activity DIR                       本机写入次数与跨日使用情况",
  "  import DIR FORMAT/ALIAS FILE       预览获准离线快照",
  "  remember|correct DIR TOPIC KIND FORMAT/ALIAS   按关键词查找并选取原句",
  "  recall|withdraw DIR TOPIC          查看现行记忆 / 撤回",
  "  revoke DIR FORMAT/ALIAS            立即停用整份来源",
  "  setup DIR codex|claude-code TOPIC  仅输出该次批准的只读 MCP 配置",
  "  handoff DIR CLIENT TOPIC ...      一份配置交接 1 至 16 个明确指定的主题",
  "格式为 codex、claude-code、markdown。类型为 decision、fact、preference、experience。",
  "非交互导入、记忆或撤回先预览，再追加 --confirm TOKEN。关键词从标准输入读取。",
  "确认前核对归属。工作库及终端可能含明文，不要发送给外部模型。详见 docs/alpha.zh-CN.md。",
].join("\n");
function topicName(input: string | undefined) {
  const parsed = name.safeParse(input);
  check(parsed.success, "invalid topic");
  return parsed.data;
}

const interactive = Boolean(isatty(0) && process.stderr.isTTY);
type Ask = (prompt: string) => Promise<string>;
function guardedPrompt(ask: Ask, root: string, id = projectIdentity(root).session): Ask {
  return async text => {
    check(projectIdentity(root).session === id, "project replaced");
    const reply = await ask(text);
    check(projectIdentity(root).session === id, "project replaced");
    return reply;
  };
}
const output = (value: unknown) => console.log(JSON.stringify(value));
const notice = (value: unknown) => console.error(JSON.stringify(value));

// Do not initialize process.stdin on the synchronous CLI path or during MCP setup.
function keyword() {
  const buf = Buffer.alloc(512 * 4 + 8);
  let used = 0;
  while (used < buf.length) {
    const n = readSync(0, buf, used, buf.length - used, null);
    if (!n) break;
    used += n;
  }
  check(used < buf.length, "invalid query");
  return decode(buf.subarray(0, used)).replace(/\r?\n$/, "");
}

async function importFile(v: Vault, scope: string, path: string, token?: string, ask?: Ask) {
  const s = sourceScope(scope);
  const preview = ingest(v, s, snapshot(path), token);
  if (!ask || token !== undefined) return preview;
  const { token: approval, ...summary } = preview;
  notice(summary);
  check(await ask("确认有权导入这份快照到本地明文库？输入 yes 继续，其他输入取消。") === "yes", "cancelled");
  return ingest(v, s, snapshot(path), approval);
}

async function selectQuote(ask: Ask, count: number) {
  console.error("最多检查 25 条命中、列出 10 项。会分享整条所选引文，请核对其中所有内容。");
  for (;;) {
    const choice = await ask("请核对原文、说话人和来源。输入引文编号，输入 r 换关键词，回车取消。");
    check(choice, "cancelled");
    if (choice === "r") return;
    if (/^(?:[1-9]|10)$/.test(choice) && Number(choice) <= count) return Number(choice) - 1;
    console.error("编号不在候选范围内。请重新选择。");
  }
}

async function edit(v: Vault, topic: string, request: Change, token?: string, ask?: Ask) {
  if (!ask || token !== undefined) return change(v, topic, request, token);
  for (;;) {
    const preview = change(v, topic, request);
    if (preview.candidates.length) {
      notice({ previous: preview.previous, previousStatus: preview.previousStatus, remaining: preview.remaining });
      preview.candidates.forEach(({ token: _token, ...row }, index) => notice({ choice: index + 1, ...row }));
      const index = request.action === "withdraw" ? 0 : await selectQuote(ask, preview.candidates.length);
      if (index !== undefined) {
        check(await ask("确认 " + request.action + " " + topic + "？输入 yes 继续。") === "yes", "cancelled");
        return change(v, topic, request, preview.candidates[index]!.token);
      }
    } else console.error("未找到可选引文。请换关键词，或核对格式、角色和单行长度。");
    check(request.action !== "withdraw", "nothing to replace");
    const query = await ask("输入新关键词继续查找，回车结束。");
    // The previous quote may have been revoked while we waited for input.
    if (!query && !preview.candidates.length) return { applied: false, cancelled: true };
    check(query, "cancelled");
    request = { ...request, query };
  }
}

async function start(root: string, ask: Ask) {
  const db = Vault.create(root, vaultId);
  try {
    ask = guardedPrompt(ask, root);
    console.error("已创建独立库。可随时退出，已确认的操作会保留。请使用获准的离线文件。");
    const scope = await ask("来源代号（如 codex/first、claude-code/work、markdown/notes） ");
    const source = sourceScope(scope);
    await importFile(db, scope, await ask("快照路径（不加引号） "), undefined, ask);
    console.error("导入已确认。中途退出后可用 remember 继续，无需重新建库。");
    const topic = topicName(await ask("主题代号（如 width） "));
    const kind = kindName((await ask("类型 decision / fact / preference / experience，回车默认 decision ")) || "decision");
    const query = await ask("输入查找原文的关键词 ");
    const result = await edit(db, topic, { action: "remember", kind, query, source }, undefined, ask);
    if (!result.applied) return output(result);
    const client = await ask("输出只读配置？输入 codex 或 claude-code，直接回车跳过。");
    if (client) console.log(setup(root, clientName(client), topic));
    else output(result);
  } finally { db.close(); }
}

async function run(ask?: Ask) {
  const [cmd, root, ...args] = process.argv.slice(2);
  if (!cmd || cmd === "--help" || cmd === "help") return console.log(help);
  if (cmd === "self-check" && root === undefined) {
    const result = await selfCheck();
    if (!result.ok) {
      console.error("合成自查失败，停在“" + result.step + "”。" + result.next);
      process.exitCode = 1;
      return;
    }
    if (process.stderr.isTTY) console.error("本机合成自查通过。已验证两种配置，未启动助手或模型。临时库已清理。");
    return output(result);
  }
  if (cmd === "demo" && root === undefined) return output(demo());
  check(root && root.trim(), "usage");
  if (cmd === "activity" && !args.length) return output(activity(root));
  if (cmd === "sample" && !args.length) return output(sampleProject(root));
  if (cmd === "backup" || cmd === "restore") {
    const [archive, key, state] = args;
    check(args.length === 3 && archive && key && state && args.every(arg => arg.trim()), "usage");
    return output((cmd === "backup" ? backup : restore)(root, archive, key, state));
  }
  if (cmd === "work") {
    const stream = args.at(-1) === "--jsonl";
    if (stream) args.pop();
    check(!args.length || (args.length === 1 && args[0] === "--new"), "usage");
    check(stream ? !isatty(0) && !process.stdout.isTTY : ask && process.stdout.isTTY, "owner terminal");
    const previous = args.length ? undefined : projectIdentity(root).session;
    const db = args.length ? Vault.create(root, vaultId) : Vault.open(root, vaultId);
    try {
      const id = previous ?? projectIdentity(root).session;
      const guard = () => check(projectIdentity(root).session === id, "project replaced");
      guard();
      if (stream) return await runOwnerStream(db, root, guard, messages);
      return await work(db, root, guardedPrompt(ask!, root, id), { importFile, edit, messages });
    } finally { db.close(); }
  }
  if (cmd === "handoff" || cmd === "mcp-group") {
    const client = clientName(args[0]!);
    if (cmd === "handoff") return console.log(setupGroup(root, client, args.slice(1)));
    return hostGroup(root, client, args.slice(1));
  }
  if (cmd === "start") {
    check(ask && !args.length, "usage");
    return start(root, ask);
  }
  if (cmd === "setup" || cmd === "mcp") {
    check(args.length === (cmd === "setup" ? 2 : 3), "usage");
    const client = clientName(args[0]!);
    const topic = topicName(args[1]);
    if (cmd === "setup") return console.log(setup(root, client, topic));
    return host(root, client, topic, args[2]!);
  }
  let token: string | undefined;
  if (["import", "remember", "correct", "withdraw"].includes(cmd) && args.at(-2) === "--confirm") {
    token = args.pop();
    args.pop();
    check(token, "stale preview");
  }
  const [a, b, c] = args;
  if (cmd === "init") {
    check(!args.length, "usage");
    Vault.create(root, vaultId).close();
    return output({ ok: true, created: true });
  }
  check(["status", "verify", "reindex", "import", "remember", "correct", "recall", "withdraw", "revoke"].includes(cmd), "usage");
  const v = Vault.open(root, vaultId);
  try {
    if (ask) ask = guardedPrompt(ask, root);
    if (cmd === "status" && !args.length) return output({ ok: true, ...inventory(v) });
    if ((cmd === "verify" || cmd === "reindex") && !args.length) {
      if (cmd === "reindex") v.reindex();
      return output({ ok: true, revisions: v.verify() });
    }
    check(a, "usage");
    if (cmd === "revoke" && args.length === 1) {
      const epoch = v.setAccess(binding(vaultId, sourceScope(a)), false);
      return output({ ok: true, disabled: a, epoch });
    }
    if (cmd === "recall" && args.length === 1) return output(recall(v, topicName(a)));
    if (cmd === "import" && args.length === 2 && b) return output(await importFile(v, a, b, token, ask));
    if (cmd === "withdraw" && args.length === 1) return output(await edit(v, topicName(a), { action: cmd }, token, ask));
    if ((cmd === "remember" || cmd === "correct") && args.length === 3 && c) {
      const source = sourceScope(c);
      const kind = kindName(b);
      const query = ask ? await ask("查找原文的关键词 ") : keyword();
      return output(await edit(v, topicName(a), { action: cmd, kind, query, source }, token, ask));
    }
    throw Error("usage");
  } finally { v.close(); }
}

const messages = new Map([
  ["recovery paths", "需使用独立私有目录分开保管归档、密钥和状态文件，禁止与项目库嵌套。"],
  ["recovery permissions", "需使用本人独占的本地目录和普通文件，禁止链接。请核对权限。"],
  ["recovery inputs", "无法验证归档、密钥或状态文件，请核对原始备份。"],
  ["recovery state", "无法核实独立状态或原库身份，请保持停用。"],
  ["stale snapshot", "原库已变化或备份与最新状态不符。请停写核对，勿沿用旧备份。"],
  ["target exists", "目标已存在，请勿覆盖。核对原库、备份和先前恢复结果。"],
  ["recovery claimed", "恢复凭据已领取或路径被占用。请核对现场，勿复用旧凭据。"],
  ["owner terminal", "work 需要交互式终端。仅受信库主脚本可用 --jsonl 管道。"],
  ["project replaced", "项目库已变化，请停下并重新核对目录。"],
  ["private directory and file required", "项目目录和库文件必须只允许本人访问，请先核对权限。"],
  ["cancelled", "已取消当前操作。先前已确认的步骤保留。"],
  ["invalid scope", "使用 格式/代号，例如 codex/run、claude-code/work 或 markdown/notes。代号需以英文字母或数字开头。"],
  ["invalid client", "只支持 codex 或 claude-code。"],
  ["invalid kind", "类型请用 decision、fact、preference 或 experience。"],
  ["owner clock moved backward", "本机时间早于已有写入时间。请核对系统时钟后再查询。"],
  ["invalid topic", "主题代号限 1 至 80 位，使用英文字母、数字、点、下划线或连字符，首位为字母或数字。"],
  ["duplicate source identity", "快照中存在重复记录标识。未导入，请核实导出版本。"],
  ["mixed sessions", "检测到混合会话。请使用一份完整的单会话离线快照。"],
  ["invalid file size", "输入文件为空或超过 32 MiB。请核对完整快照。"],
  ["new alias required", "会话快照已变化。请使用新代号，核对旧来源并按需撤权。"],
  ["invalid query", "请在标准输入提供一个非空关键词，不超过 512 个 UTF-16 单位。"],
  ["stale preview", "预览已失效或确认值不符。请重新预览，核对后确认。"],
  ["source denied", "来源未导入或已停用，请核对 status。"],
  ["unknown binding", "来源不存在，请核对 status。"],
  ["approval unavailable", "当前没有唯一、有效的批准。请先用 recall 核对。"],
  ["advanced history", "主题存在定时或多条记录，请使用完整审核流程。"],
  ["use correct", "该主题已有批准记录，请用 correct 更正或 withdraw 撤回。"],
  ["nothing to replace", "该主题没有可替换的批准记录。"],
  ["reserved withdrawal", "已为撤回保留最后一格。请停止新增或更正，核对迁移方案。"],
  ["history limit", "主题已满。未写入，请核对状态，必要时停用对应来源。"],
  ["incomplete JSONL snapshot", "JSONL 未正常结束，请使用已关闭的完整快照。"],
  ["no supported records", "快照没有可导入的记录，请检查格式与版本。"],
  ["older snapshot already superseded", "这份快照已被更新版本替代。"],
  ["usage", "命令或参数无效。运行 help 查看示例。"],
]);
const prompt = interactive && ["start", "work", "import", "remember", "correct", "withdraw"].includes(process.argv[2] ?? "")
  ? createInterface({ input: process.stdin, output: process.stderr, historySize: 0 }) : undefined;
const abort = new AbortController();
prompt?.on("SIGINT", () => abort.abort());
prompt?.on("close", () => abort.abort());
try {
  await run(prompt ? text => prompt.question(text, { signal: abort.signal }) : undefined);
} catch (error) {
  const reason = abort.signal.aborted ? "cancelled" : error instanceof Error ? error.message : "";
  const code = error instanceof Error && "code" in error ? error.code : "";
  const fallback = code === "EEXIST" ? "目录已存在，请用 status 核对或指定新目录。" :
    code === "ENOENT" ? "文件或项目库不存在，请核对路径。" :
    "操作未确认。请核对本地路径、权限、输入格式和 status，运行 help 查看用法。";
  console.error(messages.get(reason) ?? fallback);
  if (process.argv[2] === "backup" || process.argv[2] === "restore") {
    console.error("操作未确认。请停止写入，保护可能已生成的文件和明文暂存，勿自动重试。");
  }
  if (process.argv[2] === "revoke") console.error("尚未确认撤权，来源可能仍可读。请先核对 status。");
  process.exitCode = 1;
} finally { prompt?.close(); }
