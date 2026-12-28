// What an investment became, with dividends put back in. Worked out from month-end prices.
import type { Chart, Value } from "../../../shared/types.ts";

export type Month = { time: number; price: number; worth: number };
/** One share bought at the start, month by month. Each dividend buys more at that month's closing price. */
export function withDividends(chart: Pick<Chart, "points" | "dividends">, now = Date.now()): Month[] {
  const out: Month[] = [], paid = [...chart.dividends].sort((a, b) => a[0] - b[0]);
  let shares = 1, next = 0;
  for (const [at, price] of chart.points) {
    // Yahoo stamps a month at its start but gives its closing price.
    const d = new Date(at * 1000 + 12 * 3600e3), time = Math.min(now, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - 1);
    if (out.length && out.at(-1)!.time === time) out.pop();
    let extra = 0;
    for (; next < paid.length && paid[next][0] * 1000 <= time; next++) if (out.length) extra += paid[next][1];
    if (price > 0) { shares *= 1 + extra / price; out.push({ time, price, worth: shares * price }); }
  }
  return out;
}

export type YearReturn = { year: number; value: number; whole: boolean };
/** The gain or loss of each calendar year. The first and the current one are usually not whole. */
export function yearReturns(months: Month[], now = Date.now()): YearReturn[] {
  const last = new Map<number, Month>();
  for (const m of months) last.set(new Date(m.time).getUTCFullYear(), m);
  const years = [...last.keys()], first = months[0];
  return years.flatMap((year, i) => {
    const from = i ? last.get(years[i - 1])! : first, to = last.get(year)!;
    if (from === to || (i && year - years[i - 1] > 1)) return [];
    return [{ year, value: to.worth / from.worth - 1, whole: i > 0 && year < new Date(now).getUTCFullYear() }];
  });
}

/** The biggest fall from a month-end high, and when it was made good again, if it was. */
export function biggestFall(months: Month[]): { depth: number; from: number; low: number; back: number | null } | null {
  let high = months[0], worst: { depth: number; high: Month; low: Month } | null = null;
  for (const m of months) {
    if (m.worth >= high.worth) high = m;
    const depth = m.worth / high.worth - 1;
    if (depth < (worst?.depth ?? 0)) worst = { depth, high, low: m };
  }
  if (!worst) return null;
  const { depth, high: top, low } = worst;
  return { depth, from: top.time, low: low.time, back: months.find((m) => m.time > low.time && m.worth >= top.worth)?.time ?? null };
}

/** Average yearly gain between two months. */
export const perYear = (from: Month, to: Month): Value => { const years = (to.time - from.time) / 3.15576e10; return years < 0.95 ? null : (to.worth / from.worth) ** (1 / years) - 1; };
