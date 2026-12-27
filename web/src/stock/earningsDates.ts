// Works out when results came out and how the price moved, from SEC filings and daily prices.
import type { Candles } from "../../../shared/types.ts";
import type { FilingRow } from "../../../worker/sec.ts";

const DAY = 864e5, at = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
export const addDays = (iso: string, n: number) => new Date(at(iso) + n * DAY).toISOString().slice(0, 10);

/** The first "quarterly results" announcement after each quarter ended, or null. */
export function announcements(ends: string[], filings: FilingRow[]): (FilingRow | null)[] {
  const results = filings.filter((f) => f.form === "8-K" && f.items?.includes("2.02")).sort((a, b) => a.date.localeCompare(b.date));
  return ends.map((end) => results.find((f) => f.date > end && f.date <= addDays(end, 100)) ?? null);
}
const clock = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** Day and hour in New York. */
export function newYork(iso: string): { day: string; hour: number } {
  const p = Object.fromEntries(clock.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) + Number(p.minute) / 60 };
}
/** Change over the first full trading session that could react. Results after 4 pm count for the next day. */
export function reaction(accepted: string | undefined, days: Pick<Candles, "t" | "c">): { day: string; change: number } | null {
  if (!accepted || !Number.isFinite(Date.parse(accepted))) return null;
  const { day, hour } = newYork(accepted), dates = days.t.map((t) => new Date(t * 1000).toISOString().slice(0, 10));
  const i = dates.findIndex((d) => (hour >= 16 ? d > day : d >= day));
  return i < 1 || !days.c[i - 1] ? null : { day: dates[i], change: days.c[i] / days.c[i - 1] - 1 };
}
/** Companies report at about the same time each year, so next year's date is close to 52 weeks later. */
export function guessNext(ends: string[], filings: FilingRow[], today: string): string | null {
  const last = ends.at(-1);
  if (!last || ends.length < 4) return null;
  // The coming quarter may be out already, before its figures reach us.
  const coming = [1, 2].map((n) => addDays(last, 91 * n));
  for (let n = 0; n < 2; n++) {
    if (announcements([addDays(coming[n], -7)], filings)[0]) continue;
    const yearBefore = announcements([ends[ends.length - 4 + n]], filings)[0];
    if (!yearBefore) return null;
    const guess = addDays(yearBefore.date, 364);
    return guess >= addDays(today, -14) ? guess : null;
  }
  return null;
}
