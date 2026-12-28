// Bilingual concepts for a small linear intent model. Topic words, source
// labels, identifiers, timestamps and previous answers are never features.
const concepts = {
  self: /我|本人|\b(?:i|me|my|mine|i'm|i'd)\b/u,
  preference: /偏好|喜[爱欢]|爱好|更爱|倾向|钟爱|最爱|\b(?:prefer(?:ence|ences|red)?|like|love|adore|enjoy|favou?rite|keen on|fond of|fan of|passionate about|interested in|into|prioriti[sz]e|value)\b/u,
  aversion: /不爱|厌恶|讨厌|避开|避免|无法忍受|反感|过敏|敏感|\b(?:avoid|dislike|hate|detest|allerg\w+|intoleran\w+|sensitive to|averse to|not a fan|(?:can't|cannot|can't really) stand|stay away from|steer clear of)\b/u,
  habit: /习惯|平时|平常|一般都|总是|从不|一向|通常|每次都|\b(?:always|usually|never|typically|generally|tend to|often|regularly|routinely)\b/u,
  condition: /只(?:能|要|接受|用|买|穿|吃|喝|选|看|听)|必须|一定要|在意|需要|\b(?:only|require|need|must|insist|strictly|important to me|vegan|vegetarian|gluten.free|diet|want|cannot|can't)\b/u,
  comparison: /宁[可愿]|胜过|相比|比起|\b(?:rather|over|instead of|more than)\b/u,
  takesBack: /撤[回销]|取消|作废|失效|收回|不再有效|忘[记掉]|别再记|\b(?:withdraw|retract|cancel|disregard|forget|ignore|drop|remove|rescind|take (?:it|that) back|no longer (?:valid|applies))\b/u,
  prior: /之前|先前|上一?[次条回个]|刚才|原[本来先]|旧|\b(?:old|prior|previous|last|earlier|original|that|the first)\b/u,
  onward: /以后|今后|往后|从今|[从自].{1,12}(?:开始|起)|\b(?:from .{1,24}(?:onwards|on)|going forward|henceforth|starting|effective|in future|as of|no more)\b/u,
  amend: /(?:改[为成用到在走变]|更[改正]|纠正|修正|换[到成为了]|调[整到]|搬[到去]|移至|迁至|有误|说错|说反|记错|应为|应该是|不算了)|\b(?:correct(?:ion)?|actually|meant|changed|replace[sd]?|switch|moved|revised|rescheduled|instead|scratch that|turns out)\b/u,
  next: /还是|就[定选用]|改用|[，,。].{0,10}(?:要|应该|用|定|选|发给)|\b(?:and (?:use|go|keep|choose|send)|keep|go with|use|choose|book)\b/u,
  present: /现在|如今|已经|不再|还[是原]|\b(?:now|no longer|has been|new|anymore)\b/u,
  durable: /统一|都[交发用]|每[周天月]|永远|一直|(?:就行|算了)[。!！]?$|\b(?:every|each|permanently|all|any|whenever)\b/u,
  ask: /[?？]|吗|能否|是否|请帮|帮我|怎么|建议|推荐|要不要|想知道|\b(?:can you|could you|what|which|recommend\w*|suggest\w*|any ideas|looking for|help|how|where|tell me|want to know|you to|write a)\b/u,
  tentative: /可能|也许|如果|暂时|不确定|考虑|\b(?:might|may|perhaps|could|probably|maybe|if|should|unless|consider|suppose)\b/u,
  third: /^(?:他|她|别人|同事)|提议|听说|\b(?:they|he|she|their|says?|said|told|sister|friend|brother|someone)\b/u,
};
export const featureNames = Object.keys(concepts);
const patterns = Object.values(concepts);
export function features(text: string) {
  const clean = text.normalize("NFKC").toLowerCase().replaceAll("’", "'");
  const indices: number[] = [];
  for (const [i, re] of patterns.entries()) if (re.test(clean)) indices.push(i);
  return indices;
}
