// Sums over a fund's holdings: the companies' figures seen through the fund, and what two funds share.
import type { ScreenerData, Value } from "../../../shared/types.ts";
import type { EtfFile } from "../../../pipeline/etf-types.ts";
import { indexOf, valueOf } from "../screenerData.ts";

/** Every holding with a US ticker, as [ticker, share of the fund]. */
export const stocksOf = (f: EtfFile): [string, number][] => [...f.top.filter((t) => t.symbol && t.type === "Stocks" && t.weight > 0).map((t): [string, number] => [t.symbol!, t.weight]), ...(f.more ?? [])];

export type Look = { value: Value; covered: number };
export function lookThrough(stocks: [string, number][], data: ScreenerData, main: (s: string) => string): { pe: Look; growth: Look; roe: Look } {
  let peWeight = 0, earnings = 0, growthWeight = 0, growth = 0, roeWeight = 0, profit = 0, book = 0;
  for (const [symbol, w] of stocks) {
    const row = indexOf(data, main(symbol));
    if (row < 0) continue;
    const pe = valueOf(data, "pe", row), pb = valueOf(data, "pb", row), g = valueOf(data, "revenueCagr10", row), earned = valueOf(data, "earningsYield", row) ?? (pe && pe > 0 ? 1 / pe : null);
    if (pe !== null && pe > 0) { peWeight += w; earnings += w / pe; }
    if (g !== null) { growthWeight += w; growth += w * g; }
    // Profit and equity are added up before dividing, so one company with very little equity can't distort the result.
    if (pb !== null && pb > 0 && earned !== null) { roeWeight += w; profit += w * earned; book += w / pb; }
  }
  const enough = (covered: number, value: number): Look => ({ value: covered >= 0.25 ? value : null, covered: Math.min(1, covered) });
  return { pe: enough(peWeight, peWeight / earnings), growth: enough(growthWeight, growth / growthWeight), roe: enough(roeWeight, profit / book) };
}

const SHARES = /^(Stocks|Preferred shares)$/, DEBT = /bonds$|^US Treasuries$|^Loans$/;
/** Shares, bonds or cash, when nearly all of a fund is one of them. Judged on the whole fund, not only the holdings we list. */
export function mainly(f: EtfFile): "shares" | "bonds" | "cash" | undefined {
  const types = f.types ?? [], sum = (like: RegExp) => types.reduce((s, [t, w]) => s + (like.test(t) ? w : 0), 0), other = types.reduce((s, [t, w]) => s + (SHARES.test(t) || DEBT.test(t) || /^Cash/.test(t) ? 0 : Math.abs(w)), 0);
  if (other > 0.05) return;
  return sum(SHARES) > 0.9 ? "shares" : sum(DEBT) > 0.9 ? "bonds" : sum(/^Cash/) > 0.9 ? "cash" : undefined;
}

export type Shared = { key: string; symbol?: string; name: string; a: number; b: number };
/**
 * What two funds both hold. The overlap adds up the smaller of the two weights for each shared holding.
 * `seen` is how much of the less visible fund our lists cover: large bond and foreign funds hold thousands of things we don't list.
 */
export function overlap(a: EtfFile, b: EtfFile): { shared: Shared[]; total: number; seen: number } {
  // Cash is no more than change in most funds. When both hold mostly Treasury bills, the bills are what there is to compare.
  const left = mainly(a) === "cash" && mainly(b) === "cash" ? /^Contracts/ : /^(Cash|Contracts)/;
  const listed = (f: EtfFile) => {
    const m = new Map<string, { symbol?: string; name: string; w: number }>();
    for (const t of f.top) if (t.weight > 0 && !left.test(t.type ?? "")) { const key = t.symbol ?? t.id ?? t.name.toLowerCase(), had = m.get(key); if (had) had.w += t.weight; else m.set(key, { symbol: t.symbol, name: t.name, w: t.weight }); }
    for (const [s, w] of f.more ?? []) { const had = m.get(s); if (had) had.w += w; else m.set(s, { symbol: s, name: s, w }); }
    return m;
  };
  const one = listed(a), two = listed(b), shared: Shared[] = [];
  for (const [key, x] of one) { const y = two.get(key); if (y) shared.push({ key, symbol: x.symbol, name: x.name !== x.symbol ? x.name : y.name, a: x.w, b: y.w }); }
  shared.sort((x, y) => Math.min(y.a, y.b) - Math.min(x.a, x.b));
  const cover = (m: typeof one) => [...m.values()].reduce((s, x) => s + x.w, 0);
  return { shared, total: shared.reduce((s, x) => s + Math.min(x.a, x.b), 0), seen: Math.min(1, cover(one), cover(two)) };
}
