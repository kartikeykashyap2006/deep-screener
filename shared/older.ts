import { closeOf } from "./days.ts";
// Yahoo's monthly prices stop at 1985 for companies listed long before that. Its weekly prices go back to 1962,
// so the missing months are put together from those.
type Raw = { /** When the close of each older month is from: its last Friday, not its last day. */ ends?: number[]; meta: { firstTradeDate?: number | null }; timestamp?: number[]; indicators: { quote: Record<string, (number | null)[]>[] } };

/** The address options for the missing weeks, or null when nothing is missing. */
export function olderWeeks(monthly: Raw): string | null {
  const first = monthly.meta?.firstTradeDate, start = monthly.timestamp?.[0];
  return typeof first === "number" && start !== undefined && start - first > 200 * 86400 ? `interval=1wk&period1=${first - 7 * 86400}&period2=${start}` : null;
}

/** The monthly answer with the older months in front. A week belongs to the month its Friday falls in. */
export function withOlder<T extends Raw>(monthly: T, weekly: Raw | null | undefined): T {
  const w = weekly?.indicators?.quote?.[0], start = monthly.timestamp?.[0];
  if (!w || !weekly?.timestamp?.length || start === undefined) return monthly;
  const t: number[] = [], ends: number[] = [], bars = { open: [] as number[], high: [] as number[], low: [] as number[], close: [] as number[], volume: [] as number[] };
  weekly.timestamp.forEach((at, i) => {
    const o = w.open?.[i], h = w.high?.[i], l = w.low?.[i], c = w.close?.[i], friday = new Date((at + 4 * 86400) * 1000);
    if (c == null || c <= 0) return;
    const month = Date.UTC(friday.getUTCFullYear(), friday.getUTCMonth(), 1) / 1000 + 5 * 3600, n = t.length - 1;
    if (month >= start) return;
    if (t[n] !== month) { t.push(month); ends.push(closeOf(at, "1wk")); bars.open.push(o || c); bars.high.push(h || c); bars.low.push(l || c); bars.close.push(c); bars.volume.push(w.volume?.[i] ?? 0); return; }
    bars.high[n] = Math.max(bars.high[n], h || c); bars.low[n] = Math.min(bars.low[n], l || c); bars.close[n] = c; ends[n] = closeOf(at, "1wk"); bars.volume[n] += w.volume?.[i] ?? 0;
  });
  const q = monthly.indicators.quote[0] ?? {}, quote = Object.fromEntries(Object.entries(bars).map(([k, old]) => [k, [...old, ...(q[k] ?? monthly.timestamp!.map(() => null))]]));
  return { ...monthly, ends, timestamp: [...t, ...monthly.timestamp!], indicators: { ...monthly.indicators, quote: [quote] } };
}
