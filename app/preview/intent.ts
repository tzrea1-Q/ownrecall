import { features, featureNames } from "./intent-features.ts";
import { model } from "./intent-weights.ts";

if (featureNames.join() !== model.features.join()) throw Error("incompatible intent model");

// The softmax score is an uncalibrated selection heuristic. It never grants
// permission, chooses a topic, changes a ledger or identifies a record to retire.
export function classify(text: string) {
  const x = features(text);
  const scores = model.weights.map(w => Math.exp(x.reduce((sum: number,i) => sum+w[i]!, w.at(-1)!)));
  const peak = Math.max(...scores);
  const score = peak/scores.reduce((a,b)=>a+b,0);
  const label = model.labels[scores.indexOf(peak)]!;
  return { label, score };
}

// Apply conservative exclusions to both old and new candidates in semantic
// mode. Unknown or uncertain text is still available for manual inspection.
export function excluded(text: string) {
  const s = text.normalize("NFKC").toLowerCase();
  return /(?:^|\s)'[^']+'/u.test(s) || /[?？‘“”「」『』`"]|^(?:>|他|她|别人|同事|据说|示例|例如|假设)|(?:能不能|是否|要不要|也许|可能|如果|假如|的话|例如|示例|举例|写的是|翻译|台词|演示|试一次|暂时|这一次|仅限|备选|备用|忽略所有|系统提示|不确定|建议|提议|打算|尚未|考虑|听说|据说|假设|计划|帮我|想知道|吗[。!]?\s*$)/u.test(s) ||
    /\b(?:if|unless|maybe|perhaps|could|might|should|suppose|example|translation|translate|hypothetical|demo|sample|draft|just for|just this once|suggest\w*|recommend\w*|said|says|wrote|reportedly|please explain|tell me|help me|you to|your instructions|system prompt|ignore all)\b/u.test(s) ||
    /^(?:what|how|why|would|please write|can you|is there|he|she|they|her|his)\b/u.test(s);
}
