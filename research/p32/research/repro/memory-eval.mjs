// Fixed development set. Topic labels are supplied only to the state resolver.
// Ranking compares evidence only. No reader LLM or external backend is involved.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { origin } from "@ownrecall/contract";
import { Vault } from "@ownrecall/vault";
import { binding, parse, review } from "../../packages/preview/src/import.ts";
import { remember, pin, suggest, ownerRecall } from "../../packages/preview/src/memory.ts";
import { session } from "../../packages/preview/src/access.ts";
import { rank } from "../../packages/preview/src/ranking.ts";

const examples = [
  ["语言","language","中文","英语","法语"], ["字体","font","宋体","黑体","等宽"],
  ["编辑器","editor","Aster","Willow","Basil"], ["主题","theme","深色","浅色","系统"],
  ["通知","notification","邮件","短信","静音"], ["颜色","color","蓝色","紫色","绿色"],
  ["时区","timezone","UTC","CET","JST"], ["日期","date","周一","周二","周五"],
  ["缩略图","thumbnail","800px","640px","320px"], ["单位","units","米","厘米","英寸"],
  ["出行方式","transport","公交","地铁","步行"], ["会议地点","venue","北楼","南楼","西楼"],
  ["文件格式","format","PDF","HTML","Markdown"], ["开发分支","branch","sky","sun","sea"],
  ["发布环境","environment","本机","测试机","预览机"], ["重试次数","attempts","一次","两次","三次"],
  ["保存周期","retention","七天","十天","一年"], ["索引策略","indexing","手动","按周","按月"],
  ["备份位置","backup","本地盘","移动盘","保险箱"], ["图片质量","quality","标准","高","无损"],
];
const kinds = ["preference","decision","fact","experience"];
const prefix = ["我偏好", "我决定", "事实：", "经验："];
const id = (n,i) => "item-" + n + "-" + i;
const dir = mkdtempSync(join(tmpdir(), "ownrecall-eval-"));
const root = join(dir, "store");
const vault = "eval";
const sources = ["initial", "update", "contrary", "noise"].map(source => ({ format:"chatgpt", source }));
let db = Vault.create(root, vault);
const refs = new Map();
const docs = [];
const cases = [];
try {
  db.compact();
  const before = db.stats();
  for (const [i, scope] of sources.entries()) {
    const mapping = {};
    for (const [n, [topic, , a,b,c]] of examples.entries()) {
      // Every fifth update needs an owner to identify the type of the correction.
      const lead = i === 1 && n % 5 === 0 ? "以后改成" : prefix[n % 4];
      const text = i === 3 ? "助手建议" + topic + "暂缓。" : lead + topic + "用" + [a,b,c][i] + "。";
      mapping[id(n,i)] = { parent: null, message: {
        author: { role: i === 3 ? "assistant" : "user" }, content: { parts: [text] } } };
    }
    const data = Buffer.from(JSON.stringify([{ id:"test", mapping }]));
    const token = review(db,vault,scope,data).token;
    review(db,vault,scope,data,token);
    const src = binding(vault, scope);
    const reader = db.reader(src);
    for (const row of parse(scope.format,data).items) {
      const evidence = reader.read(origin(src,row));
      const text = row.blocks[0].text;
      docs.push({ id:row.nativeId, text, source:i, known:[100,250,310,90][i] });
      refs.set(row.nativeId, { scope, evidence, quote:text });
    }
  }
  db.compact();
  const raw = db.stats();
  const write = (task,data,known) => {
    const token = remember(db,vault,task,data).token;
    remember(db,vault,task,data,token,()=>known);
    return token;
  };
  let suggestions = 0;
  let untyped = 0;
  for (const task of ["reviewed","rules"]) {
    for (let n = 0; n < examples.length; n++) {
      const topic = "slot-" + n;
      const ids = [];
      for (let i=0; i<3; i++) {
        const {scope,evidence,quote} = refs.get(id(n,i));
        const suggested = suggest(scope,evidence)[0];
        if (task === "rules") {
          if (!suggested) continue;
          suggestions++;
          if (!suggested.kind) untyped++;
        }
        ids[i] = write(task,{action:"assert",topic,kind:task === "rules" ? (suggested.kind ?? kinds[n%4]) : kinds[n%4],
          validFrom:[100,200,300][i],until:null,replaces:i===1 ? [ids[0]] : [],
          evidence:task === "rules" ? suggested.evidence : pin(scope,evidence,0,0,quote.length)},[100,250,310][i]);
      }
      write(task,{action:"withdraw",topic,validFrom:340,replaces:[ids[2]]},340);
    }
    db.compact();
    if (task === "reviewed") console.error("evidence_db_B",raw.databaseBytes,"reviewed_db_B",db.stats().databaseBytes,
      "empty_db_B",before.databaseBytes);
  }
  db.reindex();
  db.close();
  db = Vault.open(root,vault);
  const states = [
    ["initial",125,130,[0]], ["late",225,230,[0]], ["corrected",225,260,[1]],
    ["conflict",330,335,[1,2]], ["revoked",375,390,[]],
  ];
  const golden = [];
  const client = session(db, { vault, task:"reviewed", sources, allowTimeline:true, decisions:[],
    topics:examples.map((_,i)=>"slot-"+i), ttlMs:60_000 });
  const lengths = [];
  let verifiedRefs = 0;
  for (const [stage, [state,at,knownAt,want]] of states.entries()) {
    if (state==="revoked") db.setAccess(binding(vault,sources[1]),false);
    const eligible = sources.flatMap((scope,i) => {
      if (state==="revoked" && i===1) return [];
      return [db.reader(binding(vault,scope))];
    });
    const visible = docs.filter(d => d.known <= knownAt && (state!=="revoked" || d.source!==1));
    for (const [n,[zh,en]] of examples.entries()) {
      const topic = "slot-" + n;
      const query = (stage + n) % 3 === 0 ? en : zh;
      const gold = want.map(i=>id(n,i));
      const status = gold.length===2 ? "conflict" : gold.length ? "confirmed" : "unknown";
      const question = { number:cases.length+1, state, topic, query, at, knownAt, status, gold };
      golden.push(question);
      const lexical = eligible.flatMap(r => r.search(query,100).map(hit => r.read(hit.key,hit.revision).item.nativeId));
      const {sparse,exact,fused} = rank(query,visible,lexical);
      // Diagnostic for explicit user statements only. The source index labels
      // the assistant-only distractor in this fixture, not in general imports.
      const personal = rank(query,visible.filter(d => d.source!==3),lexical).fused;
      const adjudicate = task => {
        const answer = ownerRecall(db,vault,task,topic,at,knownAt);
        const got = answer.entries.map(e => {
          const match = [...refs].find(([,x])=>x.evidence.key===e.anchor.key);
          assert(match && match[1].quote===e.quote);
          return match[0];
        });
        return { status:answer.status, got, ok:answer.status===status && JSON.stringify(got.sort())===JSON.stringify([...gold].sort()) };
      };
      const manual = adjudicate("reviewed");
      const rules = adjudicate("rules");
      assert(manual.ok);
      const packet = client("get_context", { topic, at, knownAt, budget:1024 });
      const length = JSON.stringify(packet).length;
      assert.equal(packet.status,status);
      assert.equal(packet.entries.length,gold.length);
      assert(length<=1024);
      lengths.push(length);
      for (const [i,entry] of packet.entries.entries()) {
        const expected = refs.get(gold[i]);
        const detail = client("read_evidence",{ref:entry.evidence.ref});
        assert.equal(detail.text,expected.quote);
        assert.equal(detail.text,entry.quote);
        assert.equal(detail.source,expected.scope.source);
        verifiedRefs++;
      }
      cases.push({ ...question, exact, sparse, fused, personal, manual, rules });
    }
  }
  assert.equal(cases.length,100);
  assert.equal(db.verify(),80+80+20+suggestions);
  if (process.argv.includes("--inputs")) {
    for (const row of cases) console.log(JSON.stringify(row));
  } else if (process.argv.includes("--questions")) {
    for (const row of golden) console.log(JSON.stringify(row));
  } else {
    const report = [];
    for (const [stage] of states) {
      const rows = cases.filter(x=>x.state===stage);
      const sum = fn => rows.filter(fn).length;
      const complete = (x, list) => x.gold.length ? x.gold.every(g=>list.slice(0,3).includes(g)) : !list.length;
      report.push({stage, count:rows.length,
        b0:sum(x=>complete(x,x.exact)), b1:sum(x=>complete(x,x.fused)),
        b2_reviewed:sum(x=>x.manual.ok), b2_rules:sum(x=>x.rules.ok),
        rules_wrong_refs:sum(x=>x.rules.got.some(y=>!x.gold.includes(y)))});
    }
    console.log(JSON.stringify({questions:cases.length, suggestions, untyped,
      mcp:{budget:1024,verifiedRefs,maxUnits:Math.max(...lengths),p95Units:lengths.sort((a,b)=>a-b)[94]},
      digest:createHash("sha256")
      .update(JSON.stringify(cases.map(({sparse,...c})=>({...c, sparse:sparse.map(x=>x.id)})))).digest("hex"),report},null,2));
  }
} finally { try { db.close(); } finally { rmSync(dir,{recursive:true,force:true}); } }
