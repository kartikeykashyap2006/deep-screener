// What the heat map can colour by, and how a number becomes one of nine shades.
import type { ScreenerData, Value } from "../../../shared/types.ts";
import { mine } from "../who.ts";

export type Shade = { id: string; metric: string; name: string; long: string; steps: [number, number, number, number]; price: boolean; low: string; high: string };
// `steps` are where each darker shade begins. Under the first one it counts as flat and stays grey.
const s = (id: string, metric: string, name: string, long: string, steps: Shade["steps"], price = true, low = "Fell", high = "Rose"): Shade => ({ id, metric, name, long, steps, price, low, high });
export const SHADES: Shade[] = [
  s("1D", "change1D", "1 day", "Price change on the latest trading day", [0.0025, 0.01, 0.02, 0.03]),
  s("1W", "return1W", "1 week", "Price change over one week", [0.005, 0.02, 0.04, 0.06]),
  s("1M", "return1M", "1 month", "Price change over one month", [0.01, 0.03, 0.06, 0.1]),
  s("YTD", "returnYTD", "YTD", "Price change since the year began", [0.02, 0.1, 0.2, 0.3]),
  s("1Y", "return1Y", "1 year", "Price change over one year", [0.02, 0.1, 0.2, 0.4]),
  s("pe", "peVs10y", "P/E vs own 10 years", "Today's P/E against the company's own 10-year median", [0.05, 0.15, 0.3, 0.5], false, "Below its usual P/E", "Above its usual P/E"),
  s("rev", "revenueCagr10", "10-year revenue growth", "Average yearly sales growth over ten years", [0.01, 0.05, 0.1, 0.2], false, "Shrinking", "Growing"),
];
/** A class name: n4 (strongest fall) … zero … p4 (strongest rise), or none when there's no number. */
export function shade(v: Value | undefined, steps: Shade["steps"]): string {
  if (v == null || !Number.isFinite(v)) return "none";
  // Nudged so 0.03 stored as 0.0299999 still reaches the 3% shade.
  const level = steps.filter((x) => Math.abs(v) >= x - 1e-9).length;
  return level ? `${v > 0 ? "p" : "n"}${level}` : "zero";
}

export type Row = { i: number; symbol: string; name: string; sector: string; industry: string; cap: number };
/** Companies with a known market cap, largest first. */
export function rows(data: ScreenerData): Row[] {
  const out: Row[] = [];
  data.symbol.forEach((symbol, i) => {
    const cap = data.values.marketCap?.[i];
    if (cap != null && cap > 0) out.push({ i, symbol, name: data.name[i], sector: data.sector[i] || "Other", industry: data.industry[i] || "Other", cap });
  });
  return out.sort((a, b) => b.cap - a.cap);
}

/**
 * One number for a group: the change in its combined value for prices, or the middle company for anything else.
 * A company that lost over 90% has nearly always sold masses of new shares on the way down, so today's value and the fall
 * don't say what it was worth before. A handful of those would drown out the whole sector, so they're left out.
 */
export function together(list: Row[], values: Value[] | undefined, price: boolean): Value {
  const known = list.map((r) => ({ cap: r.cap, v: values?.[r.i] })).filter((x): x is { cap: number; v: number } => x.v != null && Number.isFinite(x.v) && (!price || x.v > -0.9));
  if (!known.length) return null;
  if (price) return known.reduce((t, x) => t + x.cap, 0) / known.reduce((t, x) => t + x.cap / (1 + x.v), 0) - 1;
  const v = known.map((x) => x.v).sort((a, b) => a - b), mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

const KEY = mine("deep-screener-map-colours");
export const savedPalette = (): "green" | "blue" => { try { return localStorage.getItem(KEY) === "blue" ? "blue" : "green"; } catch { return "green"; } };
export const savePalette = (p: "green" | "blue") => { try { localStorage.setItem(KEY, p); } catch { /* private browsing */ } };
