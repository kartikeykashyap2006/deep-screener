// The arithmetic behind the charts, kept apart from drawing so it can be tested.
import type { Candles, Chart, Range, Step, Value } from "../../../shared/types.ts";

/** Plain average of the last n values. Empty until there are n of them. */
export function sma(values: Value[], n: number): Value[] {
  let sum = 0, held = 0;
  return values.map((v, i) => {
    if (v !== null) { sum += v; held++; }
    const gone = i >= n ? values[i - n] : null;
    if (gone !== null) { sum -= gone; held--; }
    return i >= n - 1 && held === n ? sum / n : null;
  });
}

/** Relative strength index with Wilder's smoothing, 0 to 100. */
export function rsi(values: number[], n = 14): Value[] {
  let up = 0, down = 0;
  return values.map((v, i) => {
    if (!i) return null;
    const step = v - values[i - 1], u = Math.max(0, step), d = Math.max(0, -step);
    if (i <= n) { up += u / n; down += d / n; } else { up = (up * (n - 1) + u) / n; down = (down * (n - 1) + d) / n; }
    return i < n ? null : up + down === 0 ? 50 : (100 * up) / (up + down);
  });
}

/** Another series' value at each time: the last one known by then, or a little later in the same step, as two closes on one day can differ by minutes. Both lists run oldest first. */
export function alignTo(times: number[], t: number[], values: Value[]): Value[] {
  let j = -1;
  return times.map((_, i) => {
    const next = times[i + 1] ?? Infinity, end = Math.min(next === Infinity ? next : (times[i] + next) / 2, next === Infinity ? next : times[i] + 43200);
    while (j + 1 < t.length && t[j + 1] < end) j++;
    return j < 0 ? null : values[j];
  });
}

/** First position where every series has a value, or -1. */
export const commonStart = (series: Value[][]) => (series[0] ?? []).findIndex((_, i) => series.every((s) => (s[i] ?? 0) > 0));
/** Change since the first value: 0.25 is 25% up. */
export const rebase = (values: Value[]): Value[] => { const base = values[0]; return values.map((v) => (v === null || !base ? null : v / base - 1)); };

/** Bars dated by when they closed, like the prices of a line. */
export const byClose = (c: Candles): Candles => { const { e, ...rest } = c; return e ? { ...rest, t: e } : c; };

/**
 * Shares listed a short while ago need smaller steps on the long ranges, or a week or month swallows most of their history.
 * Then every range also starts on the same day at the same price. With several, the newest decides: they start together.
 */
export function stepFor(range: Range, charts: (Chart | undefined)[], now = Date.now() / 1000): Step | undefined {
  if (range !== "5Y" && range !== "MAX") return undefined;
  const days = (now - Math.max(...charts.map((c) => c?.points[0]?.[0] ?? -Infinity))) / 86400;
  return days < 400 ? "1d" : range === "MAX" && days < 1800 ? "1wk" : undefined;
}

/** Joins every k bars into one, so candles stay wide enough to see. Dated by its last bar, whose close it has. */
export function bundle(c: Candles, k: number): Candles {
  if (k <= 1) return c;
  const out: Candles = { symbol: c.symbol, interval: c.interval, t: [], o: [], h: [], l: [], c: [], v: [] };
  for (let i = 0; i < c.t.length; i += k) {
    const end = Math.min(i + k, c.t.length);
    out.t.push(c.t[end - 1]); out.o.push(c.o[i]); out.c.push(c.c[end - 1]);
    out.h.push(Math.max(...c.h.slice(i, end))); out.l.push(Math.min(...c.l.slice(i, end)));
    out.v.push(c.v.slice(i, end).reduce((a, b) => a + (b ?? 0), 0));
  }
  return out;
}

export function logTicks(low: number, high: number, most = 6): number[] {
  let marks: number[] = [];
  for (let p = Math.floor(Math.log10(low)); p <= Math.log10(high); p++) for (const n of [1, 2, 5]) { const v = Number((n * 10 ** p).toPrecision(3)); if (v >= low && v <= high) marks.push(v); }
  while (marks.length > most) marks = marks.filter((_, i) => i % 2 === 0);
  return marks;
}

/** Moves labels apart so they don't overlap, keeping their order and staying between top and bottom. */
export function spread(at: number[], gap: number, top: number, bottom: number): number[] {
  const order = at.map((_, i) => i).sort((a, b) => at[a] - at[b]), out = [...at];
  let edge = top;
  for (const i of order) { out[i] = Math.max(out[i], edge); edge = out[i] + gap; }
  edge = bottom;
  for (const i of [...order].reverse()) { out[i] = Math.min(out[i], edge); edge = out[i] - gap; }
  return out;
}

/**
 * Writes a time the way a range needs it: short for the axis, full for the readout. Always New York time.
 * `days` is how long the prices really run: a company listed last month would get the same month under every mark.
 */
export function dateLabel(range: Range, days = Infinity) {
  const intraday = range === "1D" || range === "5D";
  const format = (o: Intl.DateTimeFormatOptions) => { const f = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", ...o }); return (t: number) => f.format(t * 1000); };
  const full = format({ month: "short", year: "numeric", day: "numeric", ...(intraday && { hour: "numeric", minute: "2-digit" }) });
  if (range === "1D") { const time = format({ hour: "numeric", minute: "2-digit" }); return (t: number, long = false) => (long ? full(t) : time(t)); }
  const months = range === "1Y" || range === "5Y" || range === "MAX", years = range === "MAX" && days > 2 * 366;
  const brief = format(years ? { year: "numeric" } : months && days > 150 ? { month: "short", year: "2-digit" } : { month: "short", day: "numeric" });
  // "Jan 26" could be a day, so a year gets an apostrophe.
  return (t: number, long = false) => (long ? full(t) : months && !years && days > 150 ? brief(t).replace(" ", " '") : brief(t));
}
