import { normalize, type Reference, type Evidence } from "@ownrecall/vault";

// Mirror the vault's identifier boundaries and Han pairs. Count occurrences
// per block, never join two blocks to manufacture a hit.
function* terms(value: string) {
  for (const [run] of value.matchAll(/[a-z0-9]+|\p{Script=Han}+/gu)) {
    if (/^[a-z0-9]/.test(run)) {
      if (run.length <= 128) yield run;
    } else {
      let last = "";
      for (const ch of run) {
        if (last && !/^\p{S}+$/u.test(last + ch)) yield last + ch;
        last = ch;
      }
    }
  }
}

function features(e: Evidence, wanted: Set<string>) {
  const counts = new Map<string, number>();
  let size = 0;
  if (e.item.op === "upsert") {
    for (const block of e.item.blocks) {
      for (const word of terms(normalize(block.text))) {
        size++;
        if (wanted.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1);
      }
    }
  }
  return { counts, size };
}

// Do not expand common English question scaffolding into standalone probes.
// Short identifiers, including digits, remain usable. Always try the literal.
const functionWords = new Set((
  "a an the and or of at in on for from with about by to as is am are was were be been being " +
  "i me my mine you your we our he she it his her they their this that these those " +
  "how who what when where which why whom whose do did does have has had can could would should will"
).split(" "));

// Candidate-local BM25. Neither term frequencies nor previews survive a call.
// A failed revision check invalidates the entire ranking, including its IDF.
export function rankQuestion<S>(query: string, sources: S[],
    search: (term: string, limit: number) => Reference[][],
    current: (source: S, hit: Reference) => Evidence | undefined) {
  const whole = normalize(query).trim();
  const wanted = new Set([...terms(whole)].filter(term => !functionWords.has(term)));
  const words = [...wanted].sort((a, b) => b.length - a.length);
  const probes = [query, ...words.filter(w => w !== whole).slice(0, 8)];
  const lists = probes.map(term => search(term, 25));
  const exact = lists[0]!.map(group => new Set(group.map(hit => hit.key)));
  const seen = sources.map(() => new Set<string>());
  const df = new Map<string, number>();
  const rows = [];
  let total = 0, units = 0;
  // Visit rank, then probe, then source. Deduplicate only within a grant.
  outer: for (let rank = 0; rank < 25; rank++) {
    for (const [p, groups] of lists.entries()) {
      for (const [i, source] of sources.entries()) {
        const hit = groups[i]![rank];
        if (!hit || seen[i]!.has(hit.key)) continue;
        seen[i]!.add(hit.key);
        const e = current(source, hit);
        if (!e || e.item.op !== "upsert") return;
        for (const block of e.item.blocks) units += block.text.length;
        if (units > 4_194_304) return;
        const { counts, size } = features(e, wanted);
        total += size;
        for (const term of counts.keys()) df.set(term, (df.get(term) ?? 0) + 1);
        const isExact = exact[i]!.has(hit.key);
        rows.push({ source, e, term: isExact ? whole : probes[p]!, exact: isExact, counts, size, score: 0 });
        if (rows.length === 128) break outer;
      }
    }
  }
  for (const row of rows) {
    const norm = 1.5 * (0.25 + 0.75 * row.size * rows.length / Math.max(1, total));
    for (const [term, tf] of row.counts) {
      row.score += Math.log((rows.length + 1) / (df.get(term)! + 0.5)) * 2.5 * tf / (tf + norm);
    }
  }
  return rows.sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score);
}
