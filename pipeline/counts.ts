// How many shares there are today. A company's own latest report comes first, but it can be months old: a merger, an offering
// or a changed depositary ratio since then only shows in the exchange's list. Nasdaq publishes one for every US-listed stock.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Value } from "../shared/types.ts";
import type { Split } from "./statements.ts";

const FILE = "data/raw/listed.json.gz";
let saved: Record<string, number> | undefined;
/** Listed shares by the exchange's count, in units of the share that trades here. */
export function listedCount(symbol: string): number | null {
  saved ??= existsSync(FILE) ? JSON.parse(gunzipSync(readFileSync(FILE)).toString()) : {};
  return saved![symbol] ?? null;
}

/** Reads the exchange's own table: value ÷ price gives the count. */
export function countsFrom(rows: { symbol: string; name?: string; lastsale?: string; marketCap?: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    // Bonds and preferred shares are listed with their company's value.
    if (/\bnotes?\b|\bbonds?\b|debenture|preferred|%|\bwarrants?\b|\brights?\b/i.test(r.name ?? "")) continue;
    const price = Number(r.lastsale?.replace(/[$,]/g, "")), cap = Number(r.marketCap?.replace(/,/g, ""));
    if (price > 0 && cap > 0) out[r.symbol.trim().replace(/[/.]/g, "-")] = Math.round(cap / price);
  }
  return out;
}

type Filings = { form: string[]; filingDate: string[]; items?: string[] };
/** Whether the company issued shares, by merger or offering, since its last quarterly or yearly report. */
export function issuedSince(recent: Filings | undefined): "merger" | "offering" | null {
  const at = recent?.form.findIndex((f) => /^10-[QK]$/.test(f)) ?? -1;
  if (!recent || at < 0) return null;
  // The count on a report's cover is taken a week or two before it is filed.
  const from = new Date(Date.parse(recent.filingDate[at]) - 10 * 864e5).toISOString().slice(0, 10);
  const since = recent.form.map((form, i) => ({ form, date: recent.filingDate[i], items: recent.items?.[i] ?? "" })).filter((f) => f.date >= from);
  if (since.some((f) => /^8-K/.test(f.form) && (/\b(?:2\.01|3\.02)\b/.test(f.items) || f.form === "8-K12B"))) return "merger";
  return since.some((f) => /^424B[245]$/.test(f.form)) ? "offering" : null;
}

export type Count = { shares: number; ratio?: Value };
/**
 * The reported count, unless the exchange's differs by more than classes and rounding explain and there is a known reason for it.
 * `ratio` is how many ordinary shares one listed share stands for; US companies have none.
 */
export function settle(own: Count, listed: number | null, why: { splits: Split[]; issued?: "merger" | "offering" | null; cover?: number; oneClass?: boolean; today: string }): Count & { reason?: "ratio" | "cover" | "merger" | "offering" | "listed" } {
  if (!listed || own.ratio === null || !(own.shares > 0)) return own;
  const per = own.ratio ?? 1, have = own.shares / per, q = listed / have, near = (v: number, by: number) => Math.abs(Math.log(v)) < Math.log(by);
  if (near(q, 1.15)) return own;
  if (own.ratio !== undefined) {
    const cover = why.cover, recent = why.splits.filter((s) => Date.parse(why.today) - Date.parse(s.date) < 550 * 864e5);
    if (cover && !recent.length && near(cover / per / listed, 1.05)) return { shares: cover, ratio: per, reason: "cover" };
    // A split of the listed share that the report didn't know of, or one that also split the ordinary shares and got counted twice.
    // After a consolidation the exchange's list can be the one that is behind, so the second case needs the cover to show it.
    const best = !near(q, 1.9) ? recent.flatMap((s) => [s.ratio, ...(cover && near(have / cover / s.ratio ** 2, 1.3) ? [1 / s.ratio] : [])]).sort((a, b) => Math.abs(Math.log(q / a)) - Math.abs(Math.log(q / b)))[0] : undefined;
    if (best && near(q / best, 1.6)) return { shares: own.shares, ratio: Math.round((per / best) * 1e6) / 1e6, reason: "ratio" };
    return per === 1 && why.oneClass && q > 1.08 && q < 3 ? { shares: listed, ratio: 1, reason: "listed" } : own;
  }
  return q > 1.08 && q < 200 && (why.issued === "merger" || (why.issued === "offering" && q < 1.5)) ? { shares: listed, reason: why.issued } : own;
}

if (process.argv[1]?.endsWith("pipeline/counts.ts")) {
  const res = await fetch("https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=25&offset=0&download=true", { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`Nasdaq answered ${res.status}, so the saved list stays`);
  const counts = countsFrom((await res.json()).data?.rows ?? []), n = Object.keys(counts).length;
  if (n < 3000) throw new Error(`Only ${n} stocks in the list, so the saved one stays`);
  mkdirSync("data/raw", { recursive: true });
  writeFileSync(FILE, gzipSync(JSON.stringify(counts)));
  console.log(`${n} listed share counts`);
}
