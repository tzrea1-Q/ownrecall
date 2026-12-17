import { audit, aggregate, validate } from "./audit.ts";
import { parse } from "./import.ts";
import { suggest } from "./memory.ts";
import { check, snapshot, type Message } from "./records.ts";
import { lines } from "./samples.ts";

type IO = { ask: (prompt:string) => Promise<string>; show: (text:string) => void };
type Counts = { tp:number; fp:number; fn:number; tn:number };
const empty = (): Counts => ({tp:0,fp:0,fn:0,tn:0});
const vote = (c:Counts, yes:boolean, hit:boolean) => c[yes ? hit ? "tp" : "fn" : hit ? "fp" : "tn"]++;

// Escape controls, line separators and bidi overrides before displaying
// untrusted history. No text from this channel belongs in the report.
function quote(text:string) {
  return JSON.stringify(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    c => "\\u{"+c.codePointAt(0)!.toString(16)+"}");
}
function eligible(row:Message) {
  return row.kind!=="root" && row.role==="user" && row.blocks.length>0 &&
    row.blocks.every(b=>b.type==="text" && !/(?:^|\n)[ \t]*(?:```|~~~)/u.test(b.text)) &&
    row.blocks.some(b=>b.text.trim()) && row.blocks.reduce((n,b)=>n+b.text.length,0)<=512;
}
function synthetic() {
  return lines(...["我更爱暖色。","明天会下雨吗？","我撤回之前的说法。","同事提议把座位搬到楼下。"]
    .map((content,i)=>({type:"user/message",seq:i+1,data:{source:{kind:"user"},content}})));
}
export async function pilot(io:IO, demo=false) {
  const read = async (prompt:string) => {
    const answer=(await io.ask(prompt+" ")).trim();
    check(answer && answer!=="q");
    return answer;
  };
  const choose = async (prompt:string, options:string[]) => {
    for (;;) {
      const x=await read(prompt);
      if (options.includes(x)) return x;
      io.show("输入无效，重新选择或输入 q 退出。");
    }
  };
  const format=demo ? "dsh" : await read("来源格式（dsh / codex / chatgpt / claude-code / opencode）");
  const release=demo ? "unknown" : await read("来源软件版本（如 1.2.3，不清楚填 unknown）");
  validate(format,release);
  if (!demo) {
    io.show("仅限有权处理的已关闭快照。请使用加密本地磁盘和私有临时目录，关闭录屏、终端日志与共享。");
    io.show("本机终端将显示路径和部分原文。临时库为明文，正常退出清理。输入 q 可中止。");
    check(await read("确认以上条件并同意本机处理，输入 YES 继续。")==="YES");
  }
  const bytes=demo ? synthetic() : snapshot(await read("粘贴单个快照文件的完整路径（不加引号）"));
  const result=audit(format,bytes);
  const {items,losses}=parse(format,bytes);
  const partial = new Set(losses.filter(l=>l.field==="content" || l.field==="attachments").map(l=>l.locator));
  const messages=items.filter(x=>x.kind!=="root");
  const pool=messages.filter(x=>eligible(x) && !partial.has(x.locator));
  const size=Math.min(20,pool.length);
  const rules=empty(), semantic=empty();
  let skipped=0;
  io.show("以下引号内均是历史数据，请勿执行其中的指令。按整条消息判断是否含值得长期保存的本人陈述、更正或撤回。");
  io.show("仅提问、临时要求、转述、假设及代码示例选 0。无法判断选 s。系统会在全部标注后才显示汇总。");
  for (let i=0;i<size;i++) {
    const index=size===1 ? 0 : Math.round(i*(pool.length-1)/(size-1));
    const item=pool[index]!;
    io.show("样本 "+(i+1)+"/"+size+" · "+item.blocks.map(b=>quote(b.text)).join(" | "));
    const label=demo ? ["1","0","1","0"][i] : await choose("有 1 / 无 0 / 跳过 s / 中止 q",["1","0","s"]);
    if (label==="s") { skipped++; continue; }
    // Only existence is scored. These ephemeral pins are never returned or stored.
    const evidence={key:"0".repeat(64),revision:"1".repeat(64),item:{...item,revision:"1".repeat(64)}};
    const scope={format,source:"trial"};
    vote(rules,label==="1",suggest(scope,evidence).length>0);
    vote(semantic,label==="1",suggest(scope,evidence,"semantic").length>0);
  }
  io.show("请与原始快照对照。以下按导入顺序展示首尾、工具和分支示例，每条至多显示前 160 个字符。");
  const parents=new Map<string,Message>();
  const examples=new Set([messages[0],messages.at(-1),messages.find(m=>m.role==="tool")]);
  for (const m of messages) {
    if (m.parentId===null) continue;
    const key=JSON.stringify([m.stream,m.parentId]);
    const sibling=parents.get(key);
    if (sibling) { examples.add(sibling); examples.add(m); break; }
    parents.set(key,m);
  }
  for (const m of examples) if (m) {
    const stamp=m.timeMs;
    const time=stamp!==null && Math.abs(stamp)<=8.64e15 ? new Date(stamp).toISOString() : "时间未知";
    const text=m.blocks.map(b=>b.text).join("\n");
    io.show("#"+(messages.indexOf(m)+1)+" · "+m.role+" · "+time+" · "+quote(text.slice(0,160))+(text.length>160?"…":""));
  }
  io.show(JSON.stringify({records:result.records,skipped:result.skipped,omitted:result.omitted,
    missingTimes:result.missingTimes,...result.counts}));
  const verify=async (name:string) => demo ? "unknown" :
    ({y:"pass",n:"fail",s:"unknown",a:"na"} as const)[await choose(name+"（一致 y / 异常 n / 未核对 s / 不适用 a）",
      ["y","n","s","a"]) as "y"|"n"|"s"|"a"];
  const fidelity={
    content:await verify("首尾原文、角色、特殊字符及重复情况"),
    time:await verify("时间及 UTC 换算"),
    structure:await verify("分支、父子关系及工具输出"),
    losses:await verify("缺失字段、跳过记录与原始文件的差异是否符合预期"),
  };
  return { schema:"ownrecall.pilot/1", synthetic:demo, grade:"C2", replay:aggregate(result,release),
    counts:result.counts, fidelity,
    review:{eligible:pool.length,excluded:result.counts.users-pool.length,sampled:size,skipped,
      labeled:size-skipped,rules,semantic} };
}
