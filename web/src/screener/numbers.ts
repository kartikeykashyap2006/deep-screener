// Reading typed amounts and counting companies into bars.
import type { MetricKind } from "../../../shared/metrics.ts";
import type { Value } from "../../../shared/types.ts";

const SIZE: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, bn: 1e9, t: 1e12 };
/** "15%", "$2.5B", "300m" or "1,200". Empty is null; anything unreadable is NaN. */
export function parseAmount(text: string, kind: MetricKind): Value {
  const s = text.trim().toLowerCase().replaceAll("−", "-").replace(/[\s,$]/g, "");
  if (!s) return null;
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+))(k|m|bn|b|t)?(%)?$/.exec(s);
  if (!m) return NaN;
  const v = Number(m[1]) * (m[2] ? SIZE[m[2]] : 1);
  return kind === "percent" ? Number((v / 100).toPrecision(12)) : v;
}
/** How a saved limit appears in its box: 15 for 15%, 2B for two billion. */
export function editAmount(v: Value, kind: MetricKind): string {
  if (v === null) return "";
  if (kind === "percent") return String(Number((v * 100).toPrecision(10)));
  for (const [size, unit] of [[1e12, "T"], [1e9, "B"], [1e6, "M"]] as const) if (Math.abs(v) >= size) return `${Number((v / size).toPrecision(10))}${unit}`;
  return String(v);
}

export type Histogram = { bars: number[]; known: number; low: number; high: number; median: number; quarters: [number, number]; /** Where a value sits along the bars, from 0 to 1. */ at: (v: number) => number; /** The value where a bar starts. */ edge: (bar: number) => number };
/** Companies per bar. The most extreme 2% on each side share the end bars, and money is spread by powers of ten. */
export function histogram(values: Value[], kind: MetricKind, count = 44): Histogram | null {
  const known = values.filter((v): v is number => v !== null && Number.isFinite(v)).sort((a, b) => a - b), n = known.length;
  if (!n) return null;
  const at = (p: number) => { const i = p * (n - 1), k = Math.floor(i); return known[k] + ((known[k + 1] ?? known[k]) - known[k]) * (i - k); };
  const log = (kind === "money" || kind === "volume") && known[0] > 0, to = (v: number) => (log ? Math.log10(Math.max(v, 1e-9)) : v);
  const whole = (kind === "count" || kind === "year") && known[n - 1] - known[0] < count;
  let low = whole ? known[0] : n < 50 ? known[0] : at(0.02), high = whole ? known[n - 1] : n < 50 ? known[n - 1] : at(0.98);
  if (low === high) { low = known[0]; high = known[n - 1]; }
  const size = whole ? high - low + 1 : count, bars = Array<number>(size).fill(0), span = to(high) - to(low);
  const place = (v: number) => (span <= 0 ? 0.5 : whole ? (v - low + 0.5) / size : (to(v) - to(low)) / span), clamp = (x: number) => Math.max(0, Math.min(1, x));
  for (const v of known) bars[Math.min(size - 1, Math.floor(clamp(place(v)) * size))]++;
  return { bars, known: n, low, high, median: at(0.5), quarters: [at(0.25), at(0.75)], at: (v) => clamp(place(v)),
    edge: (i) => (whole ? low + i : log ? 10 ** (to(low) + (span * i) / size) : low + (span * i) / size) };
}
