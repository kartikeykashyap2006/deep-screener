// Yearly figures lined up between companies, in US dollars.
import type { Company, IndexEntry, ScreenerData, Table, Value } from "../../../shared/types.ts";
import { withRatios, type PriceAt } from "../lines.ts";

/** The calendar year most of a fiscal year falls in. A year that ends in January 2026 counts as 2025. */
export const yearOf = (end: string) => new Date(Date.parse(end) - 150 * 86400e3).getUTCFullYear();

const PER_SHARE = new Set(["epsBasic", "epsDiluted", "dividendPerShare"]), SHARES = new Set(["sharesBasic", "sharesDiluted"]);
function inDollars(c: Company): Table {
  const rate = c.currency && c.currency !== "USD" ? c.usdRate ?? null : 1, adr = c.adrRatio === undefined ? 1 : c.adrRatio;
  if (rate === 1 && adr === 1) return c.annual;
  const times = (row: Value[], by: Value) => row.map((v) => (v === null || by === null ? null : v * by));
  return { ...c.annual, rows: Object.fromEntries(Object.entries(c.annual.rows).map(([k, row]) => [k, SHARES.has(k) ? row : times(row, PER_SHARE.has(k) ? (rate === null || adr === null ? null : rate * adr) : rate)])) };
}

/** One figure for every year a company has, keyed by calendar year. */
export function yearly(c: Company, id: string, priceAt: PriceAt = () => null): Map<number, Value> {
  const t = inDollars(c), row = t.rows[id] ?? withRatios(t, 1, priceAt).rows[id] ?? [];
  return new Map(t.ends.map((end, i) => [yearOf(end), row[i] ?? null]));
}

/** Companies in the same line of business, closest in size first. */
export function peersOf(symbol: string, data: ScreenerData | undefined, index: IndexEntry[], count = 8): string[] {
  const row = data?.symbol.indexOf(symbol) ?? -1;
  if (data && row >= 0) {
    const caps = data.values.marketCap ?? [], size = caps[row], near = (i: number) => (size && caps[i] ? Math.abs(Math.log(caps[i]! / size)) : 99);
    const pick = (field: "industry" | "sector") => data.symbol.map((_, i) => i).filter((i) => i !== row && data[field][i] && data[field][i] === data[field][row]).sort((a, b) => near(a) - near(b));
    return [...new Set([...pick("industry"), ...pick("sector")])].slice(0, count).map((i) => data.symbol[i]);
  }
  const me = index.find((c) => c.symbol === symbol);
  return me?.industry ? index.filter((c) => c.symbol !== symbol && c.industry === me.industry).slice(0, count).map((c) => c.symbol) : [];
}

/** Which columns hold the strongest value of a row. Empty when it's a tie or there's nothing to compare. */
export function strongest(values: Value[], better: "high" | "low" | undefined, positiveOnly = false): number[] {
  const known = values.filter((v): v is number => v !== null && (!positiveOnly || v > 0));
  if (!better || known.length < 2) return [];
  const best = better === "high" ? Math.max(...known) : Math.min(...known);
  const at = values.flatMap((v, i) => (v === best ? [i] : []));
  return at.length === known.length ? [] : at;
}
/** True when the values are far enough apart to be worth a look: over a tenth of the largest. */
export function differs(values: Value[]): boolean {
  const known = values.filter((v) => v !== null);
  if (known.length < 2) return known.length !== values.length;
  const low = Math.min(...known), high = Math.max(...known);
  return high - low > Math.max(Math.abs(low), Math.abs(high)) * 0.1;
}
