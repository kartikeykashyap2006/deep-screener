// Reads the saved Yahoo price files.
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { withOlder } from "../shared/older.ts";
import type { Bar, DayBar, Dividend } from "./metrics.ts";
import type { Split } from "./statements.ts";

export const readGz = (f: string) => JSON.parse(gunzipSync(readFileSync(f)).toString());
const isoDay = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

// Yahoo lists some spin-offs as odd "splits" such as 1281:1000. Real ones use small numbers,
// apart from reverse splits such as 1:200.
export function realSplits(chart: any): Split[] {
  const latest = chart?.chart?.result?.[0]?.timestamp?.at(-1) ?? 0;
  const events = Object.values(chart?.chart?.result?.[0]?.events?.splits ?? {}) as any[];
  return events.filter((s) => s.numerator > 0 && s.denominator > 0 && s.numerator !== s.denominator
    && (Math.max(s.numerator, s.denominator) <= 100 || (s.numerator === 1 && Number.isInteger(s.denominator) && s.denominator <= 5000)
    // "57 for 1000" is a consolidation of 17.5 into one. Older odd ones mix in a business that was spun off, and values near one are only that.
    || (s.numerator / s.denominator < 0.5 && latest - s.date < 400 * 86400)))
    .map((s) => ({ date: isoDay(s.date), ratio: s.numerator / s.denominator }));
}

/**
 * After a split Yahoo should restate all older prices, but now and then it leaves some as they were. The chart then jumps by the
 * ratio of the split while the money traded stays the same; when a price really moves that far, trading explodes.
 */
export function mendSplits(daily: DayBar[], monthly: Bar[] | null, splits: Split[]): { daily: DayBar[]; monthly: Bar[] | null } {
  const money = (d: DayBar) => d.close * d.volume, middle = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;
  for (let i = daily.length - 1; i > 0; i--) {
    const jump = daily[i].close / daily[i - 1].close;
    if (jump < 4 && jump > 0.3) continue;
    const listed = splits.map((s) => 1 / s.ratio).find((f) => Math.abs(Math.log(jump / f)) < 0.35);
    const before = middle(daily.slice(Math.max(0, i - 20), i).map(money)), now = middle(daily.slice(i, i + 3).map(money));
    // Without a split on record only a rise counts: a price that falls by three quarters is mostly just that.
    if (!listed && (jump < 4 || i < 5 || !(before > 0) || now > before * 4)) continue;
    if (listed && before > 0 && now > before * 20) continue;
    const by = listed ?? jump, month = daily[i].date.slice(0, 7);
    daily = daily.map((d, k) => (k < i ? { ...d, close: d.close * by, high: d.high * by, low: d.low * by, volume: d.volume / by } : d));
    const at = monthly?.findIndex((b) => b.date.slice(0, 7) >= month) ?? -1;
    if (monthly && at > 0) { const step = monthly[at].close / monthly[at - 1].close; if (Math.abs(Math.log(step / by)) < 0.7) monthly = monthly.map((b, k) => (k < at ? { ...b, close: b.close * by } : b)); }
  }
  return { daily, monthly };
}

export type Prices = { splits: Split[]; monthly: Bar[] | null; daily: DayBar[] | null; dividends: Dividend[] | null };
export function readPrices(raw: string, symbol: string): Prices {
  const load = (folder: string) => { const f = `${raw}/${folder}/${symbol}.json.gz`; try { return existsSync(f) ? readGz(f) : null; } catch { return null; } };
  const month = load("monthly"), day = load("daily"), m = month?.chart?.result?.[0] && withOlder(month.chart.result[0], load("older")?.chart?.result?.[0]), d = day?.chart?.result?.[0];
  // Every US listing is quoted in dollars; anything else is the wrong share.
  const usable = (r: any) => r?.timestamp?.length && r.meta?.currency === "USD";
  const monthly: Bar[] | null = usable(m) ? m.timestamp.map((t: number, i: number) => ({ date: isoDay(t), close: m.indicators.quote[0].close[i] })).filter((b: Bar) => b.close > 0) : null;
  const bars = d?.indicators?.quote?.[0];
  const daily: DayBar[] | null = usable(d) ? d.timestamp.map((t: number, i: number) => ({ date: isoDay(t), close: bars.close[i], high: Math.max(bars.high[i] ?? 0, bars.close[i]), low: Math.min(bars.low[i] || Infinity, bars.close[i]), volume: bars.volume[i] ?? 0 })).filter((b: DayBar) => b.close > 0) : null;
  // The daily file is newer, so it can know of a split that the monthly one doesn't.
  const splits = realSplits(month ?? load("splits")), known = (s: Split) => splits.some((o) => Math.abs(Date.parse(o.date) - Date.parse(s.date)) < 6 * 86400e3);
  splits.push(...realSplits(day).filter((s) => !known(s)));
  const mended = daily?.length ? mendSplits(daily, monthly, splits) : { daily: null, monthly };
  return {
    splits, monthly: mended.monthly?.length ? mended.monthly : null, daily: mended.daily,
    dividends: monthly?.length ? (Object.values(m.events?.dividends ?? {}) as any[]).map((x) => ({ date: isoDay(x.date), amount: x.amount })) : null,
  };
}
