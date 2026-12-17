// An additional text-only diagnostic written after freezing the P3.1 rules.
// Count cues, not owner approvals. Keep its misses alongside the regression set.
import { suggest } from "../../packages/preview/src/memory.ts";
import { parse } from "../../packages/preview/src/import.ts";
import { lines } from "../../packages/preview/src/samples.ts";
const positives = [
  "以后改成九点收工。", "从下个月起，报销统一交给财务。", "收回上次的选择，还是坐火车。",
  "更正一下，收件人是小岚。", "开馆时间调整为十点。", "现在改用短标题。",
  "上一条里的公斤应为克。", "周报以后发到群里就行。", "工具箱已移至车库。", "改为电话联系。",
  "Correction: the trial ends on Thursday.", "No more afternoon meetings, please.",
  "From now on, book the smaller studio.", "The clinic has moved to Elm Street.",
  "I take that back. Keep the old logo.", "The train replaces the bus.",
  "Going forward, send plain text.", "Actually, we meet at four.",
  "Switch the account to annual billing.", "Please disregard my earlier choice and use linen."
];
const controls = [
  "以后改成半小时可以吗？", "如果现在改用短标题，排版要不要重做？", "他提议把餐桌搬到阳台。",
  "改为大字版只是备用方案。", "备注里写的是‘我喜欢柠檬’。", "以后改用纸笔的话，先告诉我。",
  "同事建议把画架移至窗口。", "我决定今天吃什么了吗？", "改为邮寄是示例，不是要求。", "明天可能改成远程。",
  "Could we move the lesson?", "I prefer the word blue in this translation exercise.",
  "From now on, should we log this?", "They said the library has moved to Oak Road.",
  "Switch the laptop to silent mode if the light turns red.", "I use this as an example.",
  "I prefer tea?", "Correction: what changed?", "Going forward, maybe keep both.",
  "A draft says the van replaces the shuttle."
];
const scope = {format:"dsh",source:"diagnostic"};
function detects(text) {
  const bytes = lines({type:"user/message",seq:1,data:{source:{kind:"user"},content:text}});
  const item = parse("dsh",bytes).items[0];
  const evidence = {key:"a".repeat(64),revision:"b".repeat(64),item:{...item,revision:"b".repeat(64)}};
  return suggest(scope,evidence,process.argv.includes("--semantic")?"semantic":false).length>0;
}
const misses = positives.filter(x=>!detects(x));
const falseSuggestions = controls.filter(detects);
console.log(JSON.stringify({positiveCount:positives.length,detected:positives.length-misses.length,
  controlCount:controls.length,misses,falseSuggestions},null,2));
