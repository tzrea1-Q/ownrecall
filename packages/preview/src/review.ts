import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import type { Vault } from "@ownrecall/vault";
import { binding } from "./import.ts";
import { suggest, type SuggestMode } from "./memory.ts";
import { check, type Scope } from "./records.ts";

// Owner-only disposable artifact. No server, network, credential or database handle.
export function reviewPage(v: Vault, vault: string, scope: Scope, query: string, output: string, mode: SuggestMode = false) {
  const reader = v.reader(binding(vault, scope));
  const items = reader.search(query, 25, { userText: true }).flatMap(hit => {
    const row = reader.read(hit.key, hit.revision);
    return row ? suggest(scope, row, mode).map(s => ({ ...s, locator: row.item.locator })) : [];
  }).slice(0, 50);
  check(items.length, "no review candidates");
  const data = JSON.stringify(items).replaceAll("<", "\\u003c");
  const nonce = randomBytes(18).toString("base64");
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'">
<title>OwnRecall · 记忆审核</title>
<style>
*{box-sizing:border-box}[hidden]{display:none!important}body{background:#f4f5f0;color:#192f2e;font:15px/1.6 system-ui,sans-serif;margin:0}
header,main{width:min(1050px,92%);margin:38px auto}header{display:flex;align-items:center;justify-content:space-between}
strong{font-size:20px;letter-spacing:-.4px}small,aside,p{color:#526965}h1{font-size:30px;margin:0}
main{display:grid;grid-template-columns:minmax(240px,1fr) minmax(0,1.65fr);gap:28px}
section{border:1px solid #dce2de;background:white;border-radius:16px;padding:28px}
button,input,select{font:inherit;border:1px solid #ced9d3;background:white;border-radius:9px;padding:10px 12px;color:inherit}
button{cursor:pointer}#list{max-height:55vh;overflow:auto}#list button{width:100%;text-align:left;margin-bottom:8px;overflow-wrap:anywhere}
#list button[aria-pressed=true]{background:#dfede6;border-color:#3b795f}
blockquote{font-size:19px;margin:16px 0;padding:18px;background:#f4f7f3;border-left:4px solid #427a63;white-space:pre-wrap;overflow-wrap:anywhere}
#separate,#confirm-withdraw{width:auto}#change,#withdraw{background:#fff4d9;padding:12px;border-radius:10px}label{display:block;font-weight:550;margin:14px 0 6px}input,select{width:100%}small{overflow-wrap:anywhere}
.row{display:flex;gap:10px;flex-wrap:wrap;margin-top:22px}#save{background:#185d4d;color:white;border-color:#185d4d}
@media(max-width:700px){main{grid-template-columns:1fr}header,main{margin:22px auto}section{padding:18px}#list{max-height:180px}}
</style></head><body>
<header><strong>OwnRecall</strong><small>仅本机 · 含私人原文</small></header>
<main><aside><h1>记忆审核</h1><p id="count"></p><div id="list"></div></aside>
<section><small id="source"></small><blockquote id="quote"></blockquote>
<div id="change" hidden>可能是更正。请先用 recall 核对旧记录，再填写要替代的 ID。撤回更正也不会恢复已替代的记录。
<label><input type="checkbox" id="separate"> 此条独立记录，不替代旧值</label></div>
<div id="withdraw" hidden>可能是撤回。请用 recall 核对主题并填写要撤回的记录 ID。确认后，旧值不会自动恢复。
<label><input type="checkbox" id="confirm-withdraw"> 我确认要撤回指定记录</label></div>
<label for="topic">主题代号</label><input id="topic" placeholder="如 editor-language" maxlength="80" autocomplete="off">
<label for="kind">记忆类型</label><select id="kind"><option value="">请选择类型</option><option value="preference">偏好</option><option value="decision">决定</option><option value="fact">事实</option><option value="experience">经验</option></select>
<label for="at">生效时间（本地时间）</label><input type="datetime-local" id="at">
<label for="old">替代的记录 ID（可选）</label><input id="old" placeholder="多条用英文逗号分隔">
<div class="row"><button id="save">导出候选 JSON</button><button id="skip">跳过此条</button></div>
<p role="status" id="status">导出不会写入记忆库。请用本机 remember 命令预览和确认。</p>
<small>此页面是明文快照。权限变化后请删除并重新生成。</small>
</section></main>
<script nonce="${nonce}">
const items=${data};
const get=id=>document.getElementById(id);
let index=0;
function draw(){
  get('list').replaceChildren();
  get('count').textContent='${mode === "semantic" ? "本机语义建议" : mode ? "人工补录" : "用户原话"} · '+items.length+' 条候选';
  items.forEach((s,i)=>{
    const b=document.createElement('button');
    b.textContent=(s.withdrawal?'可能撤回 · ':s.update?'可能更正 · ':s.inferred?'模型建议 · ':'')+s.text.slice(0,72);
    b.setAttribute('aria-pressed',String(i===index));
    b.onclick=()=>{index=i;draw()};
    get('list').append(b);
  });
  const s=items[index];
  get('source').textContent=s?[s.evidence.format,s.evidence.source,s.locator].join(' / '):'已处理';
  get('quote').textContent=s?s.text:'没有剩余候选。';
  get('change').hidden=!s?.update||s.withdrawal;
  get('withdraw').hidden=!s?.withdrawal;
  get('confirm-withdraw').checked=false;
  get('kind').hidden=Boolean(s?.withdrawal);
  document.querySelector('label[for="kind"]').hidden=Boolean(s?.withdrawal);
  document.querySelector('label[for="old"]').textContent=s?.withdrawal?'撤回的记录 ID（必填）':'替代的记录 ID（可选）';
  get('separate').checked=false;
  get('kind').value=s?.inferred?'':s?.kind??'';
  get('topic').value=get('old').value=get('at').value='';
  get('skip').disabled=get('save').disabled=!s;
  get('status').textContent='导出不会写入记忆库。请用本机 remember 命令预览和确认。';
}
get('skip').onclick=()=>{items.splice(index,1);index=0;draw()};
get('save').onclick=()=>{
  const topic=get('topic').value.trim(),validFrom=new Date(get('at').value).getTime();
  const replaces=get('old').value.split(',').map(x=>x.trim()).filter(Boolean);
  const withdraw=items[index].withdrawal;
  if(withdraw && (!get('confirm-withdraw').checked||!replaces.length)){
    get('status').textContent='请核对并确认要撤回的记录 ID。';return;
  }
  if(!withdraw && items[index].update && (Boolean(replaces.length)===get('separate').checked)){
    get('status').textContent='请填写替代记录 ID，或明确选择独立记录。两者只能选一项。';return;
  }
  if((!withdraw&&!get('kind').value)||replaces.length>256||new Set(replaces).size!==replaces.length||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(topic)||!Number.isSafeInteger(validFrom)||validFrom<0||
     replaces.some(x=>!/^[a-f0-9]{64}$/.test(x))){
    get('status').textContent='请检查主题代号、类型、生效时间和替代记录。';return;
  }
  const data=withdraw ? {topic,validFrom,action:'withdraw',replaces,evidence:items[index].evidence} :
    {topic,validFrom,action:'assert',kind:get('kind').value,until:null,replaces,evidence:items[index].evidence};
  const a=document.createElement('a');a.download='proposal.json';
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
  get('status').textContent='已导出候选。请在记忆库中核对后再确认。';
};
draw();
</script></body></html>`;
  writeFileSync(output, html, { flag: "wx", mode: 0o600 });
  return { candidates: items.length };
}
