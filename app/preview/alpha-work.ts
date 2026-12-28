import type { Vault } from "@ownrecall/vault";
import { binding } from "./import.ts";
import { check, isObject, name } from "./records.ts";
import { inventory, kindName, recall, sourceScope, vaultId, type Change } from "./alpha-owner.ts";
import { clientName, setup } from "./alpha-mcp.ts";
import { setupGroup } from "./alpha-group.ts";

type Ask = (prompt: string) => Promise<string>;
type Operations = {
  importFile: (v: Vault, scope: string, path: string, token?: string, ask?: Ask) => Promise<unknown>;
  edit: (v: Vault, topic: string, request: Change, token?: string, ask?: Ask) => Promise<{ applied: boolean }>;
  messages?: ReadonlyMap<string, string>;
};

const menu = "\n1 导入或更新快照  2 记住  3 更正  4 撤回主题  5 停用来源\n" +
  "6 核对主题  7 交接给助手  8 查看来源与主题  q 退出\n选择操作 ";

const stops = new Map([
  ["not_recorded", "没有记录。请核对主题代号，或用 2 记住。"],
  ["withdrawn", "已撤回。"],
  ["source_disabled", "来源已停用。"],
  ["source_changed", "来源已修订。请用 3 重新核对并更正。"],
]);

const hints = new Map([
  ["invalid topic list", "请选择 1 至 16 个不同的主题。"],
  ["approval unavailable", "请停手。至少一个主题缺少有效批准，未生成配置。用 6 逐项核对。"],
  ["outdated live vault", "确认期间库已变化，请重新核对。"],
  ["use correct", "主题已有批准，请选 3 更正或 4 撤回。"],
  ["source denied", "来源未导入或已停用。请选 8 核对。"],
  ["unknown binding", "找不到此来源。请选 8 核对。"],
]);

function available(v: Vault, scope: string) {
  try { return v.snapshotStatus(binding(vaultId, sourceScope(scope))); }
  catch (error) {
    if (error instanceof Error && error.message === "source denied") return;
    throw error;
  }
}

function reviewTopic(v: Vault, topic: string) {
  const state = recall(v, topic);
  if (state.status !== "confirmed" || state.entries.length !== 1) {
    const reason = "reason" in state && stops.get(state.reason);
    console.error("请停手，不能沿用旧值。" + (reason || "没有唯一有效的批准，请进一步核对。"));
    return;
  }
  const { kind, quote, locator, anchor } = state.entries[0]!;
  const { format, source, block, start, end } = anchor;
  console.error("当前批准", JSON.stringify({ topic, kind, quote, scope: format + "/" + source, locator, block, start, end }));
}

async function disable(v: Vault, ask: Ask) {
  const scope = await ask("输入要停用的完整来源代号，回车取消 ");
  check(scope, "cancelled");
  const source = binding(vaultId, sourceScope(scope));
  const stamp = v.stamp();
  check(v.snapshotStatus(source), "unknown binding");
  console.error("停用会影响所有依赖此来源的主题。历史仍保留，已发出的副本无法收回。");
  check(await ask("确认停用 " + scope + "？输入 yes 继续。") === "yes", "cancelled");
  v.setAccess(source, false, stamp);
  console.error("已停用 " + scope + "。请停止使用相关引文。");
  return scope;
}

async function handoff(root: string, ask: Ask) {
  const assistant = await ask("选择助手 codex 或 claude-code，回车取消 ");
  check(assistant, "cancelled");
  const client = clientName(assistant);
  console.error("配置含本机路径和授权信息，仅交给受信助手。每次操作前重新核对，缺少依据时停手。");
  const list = (await ask("交接主题代号（空格分隔，最多 16 个，回车取消） ")).trim();
  check(list, "cancelled");
  const topics = list.split(/\s+/);
  check(topics.length <= 16 && new Set(topics).size === topics.length, "invalid topic list");
  check(topics.every(t => name.safeParse(t).success), "invalid topic");
  const config = topics.length === 1 ? setup(root, client, topics[0]!) : setupGroup(root, client, topics);
  console.error("请复制以下只读配置到 " + client + "，然后重启助手。");
  console.error(topics.length === 1
    ? "单主题 setup。调用 get_context 时传 {}。"
    : "多主题 handoff。逐项调用 get_context，例如 " + JSON.stringify({ topic: topics[0] }) + "。");
  console.error("再用 read_evidence 核对引文。缺少依据时停手。");
  console.log(config);
}

export async function work(v: Vault, root: string, ask: Ask, ops: Operations) {
  // Only the alias is reusable. Quotes, permissions and previews must be read anew.
  let last = "";
  let interrupted = false;
  const prompt: Ask = async text => {
    try { return await ask(text); }
    catch (error) { interrupted = true; throw error; }
  };
  const chooseSource = async () => {
    if (last && !available(v, last)) last = "";
    const hint = last ? "回车沿用 " + last : "如 markdown/notes、codex/first、claude-code/work";
    const scope = (await prompt("来源代号（" + hint + "） ")) || last;
    check(scope, "cancelled");
    return { scope, source: sourceScope(scope) };
  };

  console.error("仅使用获准的离线快照。库和终端可能保留明文，请勿外传。");
  console.error("首次使用选 1，继续工作选 8。每次确认单独保存。退出后用 work 打开同一个库。");
  for (;;) {
    const op = await ask(menu);
    if (op === "q") {
      console.error("已退出。已确认的操作保留。");
      return;
    }
    try {
      if (op === "1") {
        console.error("更新 Markdown 沿用原代号并重新批准受影响的主题。会话内容有变请用新代号。");
        const { scope } = await chooseSource();
        const path = await prompt("快照路径（不加引号，回车取消） ");
        check(path, "cancelled");
        const result = await ops.importFile(v, scope, path, undefined, prompt);
        check(isObject(result) && result.applied === true, "cancelled");
        last = scope;
        console.error("已确认导入 " + scope + "。选 2 记住新主题，选 3 更正已有主题。");
      } else if (op === "5") {
        if (await disable(v, prompt) === last) last = "";
      } else if (op === "7") {
        await handoff(root, prompt);
      } else if (op === "8") {
        const { sources, topics } = inventory(v);
        console.error("来源", sources.map(s => s.scope + (s.enabled ? "（可用）" : "（已停用）")).join("  ") || "暂无");
        console.error("主题（含历史，选 6 核对当前批准）", topics.map(t => t.topic).join("  ") || "暂无");
      } else if (["2", "3", "4", "6"].includes(op)) {
        const topic = await prompt("主题代号（如 width，回车取消） ");
        check(topic, "cancelled");
        check(name.safeParse(topic).success, "invalid topic");
        if (op === "6") {
          reviewTopic(v, topic);
        } else if (op === "4") {
          check((await ops.edit(v, topic, { action: "withdraw" }, undefined, prompt)).applied, "cancelled");
          console.error("已撤回 " + topic + "。请停止使用该主题的旧引文。");
        } else {
          const { scope, source } = await chooseSource();
          check(available(v, scope), "source denied");
          const kind = kindName(await prompt("类型 decision 决定 / fact 事实 / preference 偏好 / experience 经验，回车默认 decision ") || "decision");
          const query = await prompt("输入查找原文的关键词，回车取消 ");
          check(query, "cancelled");
          const action = op === "2" ? "remember" : "correct";
          check((await ops.edit(v, topic, { action, source, kind, query }, undefined, prompt)).applied, "cancelled");
          last = scope;
          console.error((op === "2" ? "已记住 " : "已更正 ") + topic + "。选 2 继续记住，选 7 生成新的只读配置。");
        }
      } else {
        console.error("请输入菜单中的数字或 q。");
      }
    } catch (error) {
      // A failed prompt can mean EOF, an interruption or a replaced vault.
      if (interrupted) throw error;
      const reason = error instanceof Error ? error.message : "";
      console.error(hints.get(reason) ?? ops.messages?.get(reason) ??
        "操作未确认。请检查路径、权限和文件格式，用 8 核对状态。");
      if (op === "5" && reason !== "cancelled") console.error("尚未确认撤权，来源可能仍可读。请先用 8 核对。");
    }
  }
}
