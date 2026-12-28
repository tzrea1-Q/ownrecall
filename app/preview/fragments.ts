import type { Message } from "./records.ts";

type Span = {block:number; start:number; end:number};
export type Pick = {item:Message; span:Span};

export const requestMarkers=/<\/?(?:user_query|USER_REQUEST)(?=[\s/>]|$)/gi;

// Offsets are UTF-16 units in the decoded block, never JSONL byte locators.
export function requestSpan(text:string,tag:"user_query"|"USER_REQUEST") {
  const open="<"+tag+">",close="</"+tag+">";
  const left=text.indexOf(open),right=text.indexOf(close);
  if (left<0 || right<left || left!==text.lastIndexOf(open) || right!==text.lastIndexOf(close)) return;
  const body=text.slice(left+open.length,right);
  const start=right-body.trimStart().length,end=left+open.length+body.trimEnd().length;
  if (start>=end || text[start]==="<") return;
  return {start,end};
}

export function request(item:Message,tag:"user_query"|"USER_REQUEST") {
  const block=item.blocks[0];
  if (item.blocks.length!==1 || block?.type!=="text") return;
  const span=requestSpan(block.text,tag);
  if (!span) return;
  const view={...item,blocks:[{...block,text:block.text.slice(span.start,span.end)}]};
  return {view,start:span.start};
}

// Scan logical lines across storage chunks. Offsets always refer to the
// original UTF-16 text. A shorter run cannot close a longer fence.
function* scan(text:string,blocks:Message["blocks"]) {
  // A new content block may start a fence even without a preceding LF.
  // Never treat an inline run as a closing delimiter.
  const starts:number[]=[];
  let offset=0,next=0;
  for (const block of blocks) {
    if (offset && /^[ \t]*(?:```|~~~)/u.test(text.slice(offset))) starts.push(offset);
    offset+=block.text.length;
  }
  let fence:string|undefined;
  for (const match of text.matchAll(/[^\n]+/gu)) {
    let index=match.index,raw=match[0],line=raw.trim();
    while (next<starts.length && starts[next]!<=index) next++;
    if (!fence && next<starts.length && starts[next]!<index+raw.length && !/^(?:```|~~~)/u.test(line)) {
      // Keep the prefix visible to the fragment injection/header checks.
      const prefix=raw.slice(0,starts[next]!-index);
      if (prefix.trim()) yield {raw:prefix,line:prefix.trim(),index,fenced:false};
      raw=raw.slice(prefix.length);
      index=starts[next]!;
      line=raw.trim();
    }
    if (!line) continue;
    const inside=!!fence;
    if (fence) {
      if (line.length>=fence.length && line[0]===fence[0] && /^(`+|~+)$/u.test(line)) fence=undefined;
    } else fence=/^(`{3,}|~{3,})/u.exec(line)?.[0];
    yield {raw,line,index,fenced:inside || !!fence};
  }
}

// Suggestions keep the existing whole-block exclusion. Include intervening
// blocks even when the opening or closing delimiter spans a storage boundary.
export function fencedBlocks(blocks:Message["blocks"]) {
  const blocked=new Set<number>();
  for (const [i,b] of blocks.entries()) {
    if (/(?:^|\n)[ \t]*(?:```|~~~)/u.test(b.text)) blocked.add(i);
  }
  if (blocks.length<2) return blocked;
  const text=blocks.map(b=>b.text).join("");
  if (!blocked.size && !/(?:```|~~~)/u.test(text)) return blocked;
  let block=0,base=0;
  for (const {raw,index,fenced} of scan(text,blocks)) {
    if (!fenced) continue;
    while (base<index+raw.length) {
      const end=base+blocks[block]!.text.length;
      if (end>index) blocked.add(block);
      if (end>=index+raw.length) break;
      base=end;
      block++;
    }
  }
  return blocked;
}

// A Claude Code user record can contain text envelopes without native tool
// metadata. Mark overlap only, never infer an author or edit the source.
// Storage chunks can split even a delimiter. Keep the original UTF-16 offsets.
export function claudeMarkup(blocks: Message["blocks"]) {
  if (!blocks.some(b => b.text.includes("<"))) return;
  const offsets: number[] = [];
  let size = 0;
  for (const b of blocks) {
    offsets.push(size);
    size += b.text.length;
  }
  const text = blocks.map(b => b.text).join("");
  const mask = new Uint8Array(size);
  const stack: string[] = [];
  const tags = /<(\/?)([\p{L}_:][\p{L}\p{N}_.:-]*)(?=[\s/>]|$)|<[!?]/gu;
  let start = 0, boundary = 0;
  for (let tag; (tag = tags.exec(text));) {
    // An orphan close can end an envelope whose opener was lost.
    if (!stack.length) start = tag[1] ? boundary : tag.index;
    const name = tag[2];
    // Unknown or broken structure leaves the rest for manual review.
    let end: number;
    if (!name) {
      const close = text.startsWith("<!--", tag.index) ? "-->" :
        text.startsWith("<![CDATA[", tag.index) ? "]]>" : "";
      end = close ? text.indexOf(close, tag.index + 4) : -1;
      if (end < 0) { mask.fill(1, start); break; }
      end += close.length;
    } else {
      let quote = "";
      end = tags.lastIndex;
      for (; end < size; end++) {
        const ch = text[end]!;
        if (quote) {
          if (ch === quote) quote = "";
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === ">" || ch === "<") break;
      }
      if (text[end] !== ">") { mask.fill(1, start); break; }
      if (tag[1]) {
        if (text.slice(tags.lastIndex, end).trim() || (stack.length && stack.pop() !== name)) {
          mask.fill(1, start);
          break;
        }
      } else if (text[end - 1] !== "/") stack.push(name);
      end++;
    }
    tags.lastIndex = end;
    if (!stack.length) {
      mask.fill(1, start, end);
      boundary = end;
    }
  }
  if (stack.length) mask.fill(1, start);
  return (block: number, from: number, to: number) => {
    const base = offsets[block]!;
    return mask.subarray(base + from, base + to).includes(1);
  };
}

// Sentence splitting loses opening delimiters. Track the start of each
// passage in the original UTF-16 coordinates, not by looking up its text.
// A quoted noun in an otherwise independent statement is not a quoted speaker.
export function quotedStarts(blocks: Message["blocks"], markup?: ReturnType<typeof claudeMarkup>,
    fenced = fencedBlocks(blocks)) {
  const pairs: Record<string, string> = { "“": "”", "‘": "’", "「": "」", "『": "』", '"': '"', "'": "'" };
  if (!blocks.some(b => /[“‘「『"'>]/u.test(b.text))) return;
  const stack: string[] = [];
  const masks: Uint8Array[] = [];
  let leading = true, lineQuote = false, escaped = false;
  let previous = "";
  for (const [block, { type, text }] of blocks.entries()) {
    if (type !== "text" || fenced.has(block)) {
      stack.length = 0;
      escaped = false;
      previous = "";
      leading = true;
      lineQuote = false;
      continue;
    }
    const mask = masks[block] = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!, prev = previous;
      previous = ch;
      const literal = escaped;
      escaped = ch === "\\" && !escaped;
      if (ch === "\n" || ch === "\r") {
        leading = true;
        lineQuote = false;
        continue;
      }
      if (leading && ch !== " " && ch !== "\t") {
        lineQuote = ch === ">" && !markup?.(block, i, i + 1);
        leading = false;
      }
      if (lineQuote || stack.length) mask[i] = 1;
      const closing = stack.at(-1) === ch;
      const end = pairs[ch];
      if (literal || (!closing && !end) || markup?.(block, i, i + 1)) continue;
      // A quoted line may finish an outer quotation. Its own openers
      // must not suppress the following independent line.
      if (closing) {
        if ((ch === "’" || ch === "'") && /[a-z]/i.test(prev) && /[a-z]/i.test(text[i + 1] ?? "")) continue;
        stack.pop();
      } else if (!lineQuote && end) {
        // Ignore possessives and measurements such as 12".
        if ((ch === "'" && /[a-z0-9]/i.test(prev)) || (ch === '"' && /[0-9]/u.test(prev))) continue;
        stack.push(end);
        mask[i] = 1;
      }
    }
  }
  return (block: number, start: number) => masks[block]?.[start] === 1;
}

// Experiment only. Scan joined lines for delimiters, never cite across blocks.
// ponytail: conservative line heuristics cannot establish authorship. Require
// owner labels and source-specific provenance before considering product use.
export function fragments(item:Message, uniqueCompleted?:ReadonlySet<string>) {
  if (item.role!=="user" || item.kind!=="message" || item.blocks.some(b=>b.type!=="text")) return;
  const text=item.blocks.map(b=>b.text).join("");
  let block=0, base=0, count=0;
  let first:Span|undefined;
  for (const {raw,line,index,fenced} of scan(text,item.blocks)) {
    if (fenced) continue;
    // A unique, verbatim completed item permits review of the prefix only.
    // The heading and everything below it remain outside the sampled span.
    if (first && /^#{1,6}[ \t]/u.test(line) && uniqueCompleted?.has(text)) break;
    // A header may introduce a whole example, transcript or injected context.
    if (/^(?:[<#]|\[|(?:user|assistant|system|developer|tool|用户|系统|助手|工具)\s*[:：])|(?:示例|例如|引用|忽略.{0,8}指令|系统提示)|\b(?:example|transcript|ignore all|system prompt)\b/iu.test(line)) return;
    if (line.length>512 || /^(?: {4}|\t)/u.test(raw) || !/^\p{L}/u.test(line) ||
        /[`{}<>“”「」"]|[:：]$/u.test(line) || !/[。！？.!?]$/u.test(line)) continue;
    const offset=index+raw.indexOf(line);
    while (offset>=base+item.blocks[block]!.text.length) base+=item.blocks[block++]!.text.length;
    const start=offset-base, end=start+line.length;
    if (end>item.blocks[block]!.text.length) continue;
    first??={block,start,end};
    count++;
  }
  if (first) return {span:first,count};
}
