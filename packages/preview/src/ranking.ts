// Sparse, local development baseline. The caller supplies only already-authorized
// documents. No persistent embeddings, inferred authority or network dependency.
export type Candidate = { id: string; text: string };
const aliases = [
  ["语言", "language"], ["主题", "theme"], ["字体", "font"], ["缩略图", "thumbnail"],
  ["颜色", "colour", "color"], ["时区", "timezone"], ["编辑器", "editor"],
  ["单位", "units"], ["日期", "date"], ["通知", "notification"],
];

// Expand whole known terms only. Substring expansion can change an identifier.
export function searchTerms(query: string) {
  const key = query.normalize("NFKC").toLowerCase().trim();
  const pair = aliases.find(names => names.includes(key));
  return [key, ...(pair?.filter(word => word !== key) ?? [])];
}

function features(text: string) {
  const value = text.normalize("NFKC").toLowerCase();
  const keys = new Set(value.match(/[a-z0-9]+|\p{Script=Han}/gu) ?? []);
  for (const run of value.match(/\p{Script=Han}+/gu) ?? []) {
    const chars = [...run];
    for (let i = 1; i < chars.length; i++) keys.add(chars[i - 1]! + chars[i]!);
  }
  for (const [i, names] of aliases.entries()) {
    if (names.some(s => keys.has(s) || (/\p{Script=Han}/u.test(s) && value.includes(s)))) keys.add("alias:" + i);
  }
  return keys;
}

export function rank(query: string, docs: Candidate[], lexical: string[], k = 3) {
  const vectors = docs.map(d => features(d.text));
  const freq = new Map<string, number>();
  for (const vector of vectors) for (const key of vector) freq.set(key, 1 + (freq.get(key) ?? 0));
  const q = features(query);
  const weight = (s: string) => (1 + Math.log((docs.length + 1) / ((freq.get(s) ?? 0) + 1))) ** 2;
  const norm = (v: Set<string>) => Math.sqrt([...v].reduce((sum, key) => sum + weight(key), 0));
  const qNorm = norm(q);
  const sparse = docs.map(({ id }, i) => {
    const v = vectors[i]!;
    const dot = [...q].reduce((sum, key) => sum + (v.has(key) ? weight(key) : 0), 0);
    return { id, score: dot ? dot / (norm(v) * qNorm) : 0 };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 12);
  const ids = new Set(docs.map(d => d.id));
  const exact = lexical.filter(id => ids.has(id)).slice(0, 12);
  const scores = new Map<string, number>();
  for (const list of [sparse.map(c => c.id), exact]) {
    list.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (61 + i)));
  }
  const fused = [...scores].sort((a, b) => b[1] - a[1]).slice(0, k).map(x => x[0]);
  return { sparse, exact, fused };
}
