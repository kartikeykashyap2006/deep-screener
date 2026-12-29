// Reads the saved Yahoo price files.
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { withOlder } from "../shared/older.ts";
import { mendSplits, realSplits } from "../shared/splits.ts";
import type { Bar, DayBar, Dividend } from "./metrics.ts";
import type { Split } from "./statements.ts";

export const readGz = (f: string) => JSON.parse(gunzipSync(readFileSync(f)).toString());
const isoDay = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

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
