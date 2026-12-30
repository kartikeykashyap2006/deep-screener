// Finding companies and funds by name or ticker, forgiving small typos.
import type { IndexEntry } from "../../../shared/types.ts";
import { brands, isKnownAs, knownAs } from "./knownAs.ts";

export const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f'’.]/g, "").replace(/[^a-z0-9&]+/g, " ").trim();
const ticker = (s: string) => s.toLowerCase().replace(/[./\s]/g, "-");

type Ready = { symbols: string[]; name: string; words: string[] };
const prepared = new WeakMap<object, Ready[]>();
function prepare(companies: IndexEntry[]): Ready[] {
  let out = prepared.get(companies);
  if (!out) prepared.set(companies, out = companies.map((c) => { const name = plain(c.name); return { symbols: [c.symbol, ...(c.aliases ?? [])].map(ticker), name, words: name.split(" ") }; }));
  return out;
}

/** Typing mistakes between two words: wrong, missing, extra or swapped letters. Stops counting past `limit`. */
export function typos(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let before: number[] = [], last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let n = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, before[j - 2] + 1);
      row.push(n);
      if (n < best) best = n;
    }
    if (best > limit) return limit + 1;
    before = last; last = row;
  }
  return last[b.length];
}

/** Best first. Companies come largest first, and equal matches keep that order. */
export function match(companies: IndexEntry[], text: string, fuzzy = true): IndexEntry[] {
  const q = plain(text), t = ticker(text.trim());
  if (!q) return [];
  const ready = prepare(companies), parts = q.split(" "), known = knownAs(q);
  const score = ({ symbols, name, words }: Ready) => {
    // "hp" is a ticker of one company and the name everyone uses for another: both come first.
    if (symbols.includes(t) || isKnownAs(q, symbols[0].toUpperCase())) return 0;
    if (symbols[0].startsWith(t)) return 1;
    if (name.startsWith(q)) return 2;
    if (known.has(symbols[0].toUpperCase())) return 2.5;
    if (parts.every((p) => words.some((w) => w.startsWith(p)))) return 3;
    if (symbols.some((s) => s.startsWith(t))) return 4;
    // "jpmorgan" should find "JP Morgan" and the other way round.
    return q.length > 3 && (name.includes(q) || name.replaceAll(" ", "").includes(q.replaceAll(" ", ""))) ? 5 : 9;
  };
  const sorted = (rank: (r: Ready) => number) => ready.map((r, i) => ({ i, s: rank(r) })).filter((x) => x.s < 9).sort((a, b) => a.s - b.s || a.i - b.i).map((x) => companies[x.i]);
  const found = sorted(score);
  return found.length || !fuzzy ? found : slips(companies, text);
}
/** Companies whose name is a typing mistake away. */
export function slips(companies: IndexEntry[], text: string): IndexEntry[] {
  const q = plain(text), parts = q.split(" "), ready = prepare(companies);
  if (q.length < 4) return [];
  const sorted = (rank: (r: Ready) => number) => ready.map((r, i) => ({ i, s: rank(r) })).filter((x) => x.s < 9).sort((a, b) => a.s - b.s || a.i - b.i).map((x) => companies[x.i]);
  return sorted(({ words }) => {
    let total = 0;
    for (const p of parts) {
      const limit = p.length < 4 ? 0 : p.length < 8 ? 1 : 2;
      let best = 9;
      // Compare with the start of each word too, so a typo is forgiven before the word is finished.
      for (const w of words) best = Math.min(best, typos(p, w, limit), w.length > p.length ? typos(p, w.slice(0, p.length), limit) + 0.5 : 9);
      if (best > limit + 0.5) return 9;
      total += best;
    }
    return total;
  });
}

const LEGAL = /^(the|inc|corp|corporation|co|company|companies|ltd|plc|sa|ag|nv|se|lp|llc|holdings?|group|trust|class|and|of|&|first|american|united|national|general|global|international|us|new)$/;
/** Whether a headline is about a company: it names it, its ticker or one of its brands. Feeds file many stories under companies they never mention. */
export function mentions(story: { title: string; summary?: string }, symbol: string, name: string): boolean {
  const text = `${story.title} ${story.summary ?? ""}`, said = ` ${plain(text)} `, bare = symbol.split("-")[0];
  if (bare.length > 1 ? new RegExp(`(^|[^A-Za-z0-9])${bare}([^A-Za-z0-9]|$)`).test(text) : new RegExp(`[(:]\\s?${bare}\\)`).test(text)) return true;
  const words = plain(name.replace(/\.com\b/i, "")).split(" "), at = words.findIndex((w) => !LEGAL.test(w));
  // "American Express" needs both words; "Apple" is enough on its own.
  const own = at < 0 ? words.join(" ") : words.slice(0, at + 1).concat(words[at].length < 4 && words[at + 1] && !LEGAL.test(words[at + 1]) ? [words[at + 1]] : []).filter((w) => w !== "the").join(" ");
  return !own || said.includes(` ${own} `) || said.includes(` ${own}s `) || brands(symbol).some((b) => said.includes(` ${b} `));
}
