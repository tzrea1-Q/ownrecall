import { normalize, normalizedMatchIndex } from "@ownrecall/vault";
import { check, type Message } from "./records.ts";

const budget = 256;
const graphemes = new Intl.Segmenter();

// NFKC can expand, compose or reorder characters. Estimate raw boundaries by
// prefix length, then verify the split against the entire normalized block.
function originalSpan(text: string, value: string, at: number, end: number) {
  if (text === value || /^[\x00-\x7f]*$/.test(text)) return { start: at, end };
  function floor(pos: number) {
    let lo = 0, hi = text.length + 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (normalize(text.slice(0, mid)).length <= pos) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  const start = floor(at);
  let stop = floor(end);
  // A match may end inside a single expanded character.
  if (normalize(text.slice(0, stop)).length < end) stop++;
  function verified(lo: number, hi: number) {
    // Lowercase the joined string so context-sensitive forms such as Greek
    // final sigma see the same neighbours as they did in the search.
    const left = text.slice(0, lo).normalize("NFKC");
    const hit = text.slice(lo, hi).normalize("NFKC");
    const right = text.slice(hi).normalize("NFKC");
    return left.toLowerCase().length <= at && (left + hit).toLowerCase().length >= end &&
      (left + hit + right).toLowerCase() === value;
  }
  if (verified(start, stop)) return { start, end: stop };
  // A cut inside a surrogate pair or reordered marks may not normalize
  // independently. Try the enclosing graphemes once, without splitting them.
  const parts = graphemes.segment(text);
  const first = parts.containing(start)!;
  const last = parts.containing(stop - 1)!;
  const limit = last.index + last.segment.length;
  if (verified(first.index, limit)) return { start: first.index, end: limit };
}

export function splitsPair(text: string, pos: number) {
  return /[\ud800-\udbff]/.test(text[pos - 1] ?? "") && /[\udc00-\udfff]/.test(text[pos] ?? "");
}

export function literalPreview(item: Message, term: string) {
  let base = 0;
  for (const { text } of item.blocks) {
    const value = normalize(text);
    const at = normalizedMatchIndex(value, term);
    if (at < 0) {
      base += text.length;
      continue;
    }
    if (text.length <= budget) return { preview: text, offset: base };
    const span = originalSpan(text, value, at, at + term.length);
    // Keep up to 80 units of context, yielding space to the hit first.
    // Fall back to the block prefix when the raw position cannot be verified.
    let start = span ? Math.max(0, span.start - 80, Math.min(span.start, span.end - budget)) : 0;
    if (splitsPair(text, start)) start += start === span?.start ? -1 : 1;
    let end = Math.min(text.length, start + budget);
    if (splitsPair(text, end)) end--;
    return { preview: text.slice(start, end), offset: base + start };
  }
  check(false, "unavailable evidence");
}
