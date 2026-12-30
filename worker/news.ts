// Headlines from Yahoo Finance's public feed, and from Finnhub when there is a key.
import type { NewsItem } from "../shared/types.ts";
import { day, finnhub } from "./finnhub.ts";
import { cached, getText } from "./http.ts";
import type { Env } from "./market.ts";

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", hellip: "…" };
export const decode = (s: string) => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (all, code: string) => {
  if (code[0] !== "#") return NAMED[code.toLowerCase()] ?? all;
  const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
  return n > 31 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
});
/** The text of the first <name> element. Works on plain strings, so nothing in a feed is ever run or expanded. */
export function tag(xml: string, name: string): string {
  const start = new RegExp(`<${name}(?:\\s[^>]*)?>`).exec(xml);
  if (!start) return "";
  const from = start.index + start[0].length, end = xml.indexOf(`</${name}>`, from);
  if (end < 0) return "";
  const raw = xml.slice(from, end).trim();
  return raw.startsWith("<![CDATA[") ? raw.slice(9, raw.lastIndexOf("]]>")) : decode(raw);
}
const tidy = (s: unknown, max: number) => {
  const t = decode(String(s ?? "").slice(0, 4000).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max).replace(/\s\S*$/, "")}…` : t;
};
const web = (s: unknown): URL | null => { try { const u = new URL(String(s)); return u.protocol === "https:" || u.protocol === "http:" ? u : null; } catch { return null; } };

const SOURCES: Record<string, string> = {
  "finance.yahoo.com": "Yahoo Finance", "fool.com": "The Motley Fool", "wsj.com": "The Wall Street Journal", "barrons.com": "Barron's", "marketwatch.com": "MarketWatch", "investors.com": "Investor's Business Daily",
  "bloomberg.com": "Bloomberg", "reuters.com": "Reuters", "cnbc.com": "CNBC", "zacks.com": "Zacks", "benzinga.com": "Benzinga", "seekingalpha.com": "Seeking Alpha", "thestreet.com": "TheStreet", "trefis.com": "Trefis",
  "investopedia.com": "Investopedia", "businesswire.com": "Business Wire", "globenewswire.com": "GlobeNewswire", "prnewswire.com": "PR Newswire", "ft.com": "Financial Times", "forbes.com": "Forbes", "fortune.com": "Fortune",
};
const sourceOf = (u: URL) => { const host = u.hostname.replace(/^www\./, ""); return SOURCES[host] ?? SOURCES[host.split(".").slice(-2).join(".")] ?? host; };

export function parseRss(xml: string): NewsItem[] {
  const out: NewsItem[] = [];
  for (const part of xml.split(/<item[\s>]/).slice(1, 61)) {
    const item = part.split("</item>")[0], url = web(tag(item, "link")), title = tidy(tag(item, "title"), 300), time = Date.parse(tag(item, "pubDate"));
    if (!url || !title || !Number.isFinite(time)) continue;
    for (const k of [".tsrc", "utm_source", "utm_medium", "utm_campaign"]) url.searchParams.delete(k);
    const summary = tidy(tag(item, "description"), 280);
    out.push({ title, url: url.href, source: sourceOf(url), time, ...(summary && summary !== title && { summary }) });
  }
  return out;
}
export const fromFinnhub = (j: any): NewsItem[] =>
  (Array.isArray(j) ? j : []).slice(0, 80).flatMap((n: any): NewsItem[] => {
    const url = web(n?.url), title = tidy(n?.headline, 300), image = web(n?.image);
    if (!url || !title || typeof n.datetime !== "number" || n.datetime <= 0) return [];
    const summary = tidy(n.summary, 280);
    return [{ title, url: url.href, source: tidy(n.source, 60) || sourceOf(url), time: n.datetime * 1000, ...(summary && summary !== title && { summary }), ...(image?.protocol === "https:" && { image: image.href }) }];
  });

const words = (s: string) => new Set(s.toLowerCase().replace(/['’]s\b/g, "").match(/[a-z0-9]+/g) ?? []);
/** Newest first, with the same story from two places shown once. */
export function merge(items: NewsItem[], max = 60): NewsItem[] {
  const kept: { item: NewsItem; words: Set<string>; link: string }[] = [];
  for (const item of [...items].sort((a, b) => b.time - a.time)) {
    if (kept.length >= max) break;
    const w = words(item.title), link = item.url.split(/[?#]/)[0];
    const twin = kept.find((k) => {
      if (k.link === link && link.split("/").length > 4) return true;
      if (Math.abs(k.item.time - item.time) > 3 * 864e5) return false;
      let shared = 0;
      for (const x of w) if (k.words.has(x)) shared++;
      return shared / (w.size + k.words.size - shared || 1) >= 0.7;
    });
    if (!twin) kept.push({ item, words: w, link });
    else { twin.item = { ...twin.item, summary: twin.item.summary ?? item.summary, image: twin.item.image ?? item.image }; }
  }
  return kept.map((k) => k.item);
}

export const news = (symbol: string | null, env: Env) => cached(`n:${symbol}`, symbol ? 600 : 300, async () => {
  const now = Date.now(), key = env.FINNHUB_KEY;
  const twice = <T,>(load: () => Promise<T>) => load().catch(async () => { await new Promise((r) => setTimeout(r, 700)); return load(); });
  const jobs = [twice(() => getText(`https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(symbol ?? "^GSPC,^DJI,^IXIC")}&region=US&lang=en-US`)).then(parseRss)];
  if (key) jobs.push((symbol ? finnhub("company-news", { symbol: symbol.replace("-", "."), from: day(now - 14 * 864e5), to: day(now) }, key) : finnhub("news", { category: "general" }, key)).then(fromFinnhub));
  const done = await Promise.allSettled(jobs), good = done.flatMap((d) => (d.status === "fulfilled" ? [d.value] : []));
  // Both sources can fail for a moment. Slightly older headlines, each with its own time, are better than none.
  if (!good.length) { const old = last.get(String(symbol)); if (old && now - old.at < 12 * 36e5) return old.items; throw (done[0] as PromiseRejectedResult).reason; }
  const items = merge(good.flat());
  if (last.size > 60) last.clear();
  if (items.length) last.set(String(symbol), { at: now, items });
  return items;
});
const last = new Map<string, { at: number; items: NewsItem[] }>();
