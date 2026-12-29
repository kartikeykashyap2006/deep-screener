// Repairs prices around share splits, for the saved tables and the live charts alike.
import type { Bar, DayBar } from "../pipeline/metrics.ts";
import type { Split } from "../pipeline/statements.ts";
import { closeOf } from "./days.ts";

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
    // The split of those very days comes first, as a price can fall by a good part on the day too. Then the one closest in size.
    const off = (s: Split) => Math.abs(Math.log(jump * s.ratio)), then = Date.parse(daily[i].date);
    const best = (list: Split[], most: number) => list.filter((s) => off(s) < most).sort((a, b) => off(a) - off(b))[0];
    const split = best(splits.filter((s) => Math.abs(Date.parse(s.date) - then) < 8 * 864e5), 0.7) ?? best(splits, 0.35), listed = split && 1 / split.ratio;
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

// ---- The same for Yahoo's raw answers, as the live charts use them
type Raw = { meta: any; timestamp?: number[]; ends?: number[]; events?: any; indicators: { quote: Record<string, (number | null)[]>[] } };
type Row = { t: number; end?: number; open: number; high: number; low: number; close: number; volume: number };
const rowsOf = (r: Raw): Row[] => (r.timestamp ?? []).flatMap((t, i) => {
  const q = r.indicators.quote[0] ?? {}, close = q.close?.[i];
  return close == null || close <= 0 ? [] : [{ t, end: r.ends?.[i], close, open: q.open?.[i] || close, high: q.high?.[i] || close, low: q.low?.[i] || close, volume: q.volume?.[i] ?? 0 }];
});
const rawOf = (r: Raw, rows: Row[]): Raw => ({
  ...r, timestamp: rows.map((x) => x.t), ends: rows.map((x) => x.end) as number[],
  indicators: { quote: [Object.fromEntries((["open", "high", "low", "close", "volume"] as const).map((k) => [k, rows.map((x) => x[k])]))] },
});
const scaled = (x: Row, by: number): Row => ({ ...x, open: x.open * by, high: x.high * by, low: x.low * by, close: x.close * by, volume: x.volume / by });

/** Whether prices jump so far that a split may have been missed. Weeks and months add their own moves to it, so they are looked at sooner. */
export function jumpy(r: Raw, step: "1d" | "1wk" | "1mo"): boolean {
  const rows = rowsOf(r), up = step === "1d" ? 4 : 2.2;
  return rows.some((x, i) => i > 0 && (x.close / rows[i - 1].close >= up || x.close / rows[i - 1].close <= (step === "1d" ? 0.3 : 0.45)));
}
/** Daily prices with missed splits put right, or null if there is nothing to repair. */
export function mendDays(r: Raw): Raw | null {
  const rows = rowsOf(r), days = rows.map((x): DayBar => ({ date: isoDay(x.t), close: x.close, high: x.high, low: x.low, volume: x.volume }));
  const { daily } = mendSplits(days, null, realSplits({ chart: { result: [r] } })), by = daily.map((d, i) => d.close / days[i].close);
  return by.some((f) => Math.abs(f - 1) > 1e-6) ? rawOf(r, rows.map((x, i) => scaled(x, by[i]))) : null;
}
/** Puts repaired days into another answer for the same share: as they are, or added up to weeks or months. What is older than the days is scaled to fit. */
export function withDays(r: Raw, days: Raw, step: "1d" | "1wk" | "1mo"): Raw {
  const now = r.meta.regularMarketTime ?? Infinity, endOf = (x: Row) => (step === "1d" ? Math.floor((x.t + 6 * 3600) / 86400) : x.end ?? closeOf(x.t, step, now));
  const bars: Row[] = [];
  for (const d of rowsOf(days)) {
    const last = bars.at(-1), end = endOf(d);
    if (last && endOf(last) === end) { last.high = Math.max(last.high, d.high); last.low = Math.min(last.low, d.low); last.close = d.close; last.volume += d.volume; } else bars.push({ ...d });
  }
  const old = rowsOf(r), starts = new Map(old.map((x) => [endOf(x), x]).reverse() as [number, Row][]);
  // The first week or month of the days may have begun before them, so it only shows the scale.
  const fits = bars.slice(step === "1d" ? 0 : 1).filter((b) => starts.has(endOf(b)));
  if (!fits.length) return r;
  const from = endOf(fits[0]), first = starts.get(from)!, by = fits[0].close / first.close;
  const older = old.filter((x) => endOf(x) < from).map((x) => scaled(x, by));
  return rawOf(r, [...older, ...fits.map((b) => ({ ...b, t: starts.get(endOf(b))!.t }))]);
}
