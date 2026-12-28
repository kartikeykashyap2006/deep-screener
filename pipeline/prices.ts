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

export type Prices = { splits: Split[]; monthly: Bar[] | null; daily: DayBar[] | null; dividends: Dividend[] | null };
export function readPrices(raw: string, symbol: string): Prices {
  const load = (folder: string) => { const f = `${raw}/${folder}/${symbol}.json.gz`; try { return existsSync(f) ? readGz(f) : null; } catch { return null; } };
  const month = load("monthly"), day = load("daily"), m = month?.chart?.result?.[0] && withOlder(month.chart.result[0], load("older")?.chart?.result?.[0]), d = day?.chart?.result?.[0];
  // Every US listing is quoted in dollars; anything else is the wrong share.
  const usable = (r: any) => r?.timestamp?.length && r.meta?.currency === "USD";
  const monthly: Bar[] | null = usable(m) ? m.timestamp.map((t: number, i: number) => ({ date: isoDay(t), close: m.indicators.quote[0].close[i] })).filter((b: Bar) => b.close > 0) : null;
  const bars = d?.indicators?.quote?.[0];
  const daily: DayBar[] | null = usable(d) ? d.timestamp.map((t: number, i: number) => ({ date: isoDay(t), close: bars.close[i], high: Math.max(bars.high[i] ?? 0, bars.close[i]), low: Math.min(bars.low[i] || Infinity, bars.close[i]), volume: bars.volume[i] ?? 0 })).filter((b: DayBar) => b.close > 0) : null;
  return {
    splits: realSplits(month ?? load("splits")), monthly: monthly?.length ? monthly : null, daily: daily?.length ? daily : null,
    dividends: monthly?.length ? (Object.values(m.events?.dividends ?? {}) as any[]).map((x) => ({ date: isoDay(x.date), amount: x.amount })) : null,
  };
}
