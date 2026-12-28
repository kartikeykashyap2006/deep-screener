// Calendar days as "2026-12-28" text, which sorts and compares correctly without time zones getting in the way.
const DAY = 86_400_000;
const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => isoOf(at(iso) + n * DAY);
export const daysBetween = (a: string, b: string) => Math.round((at(b) - at(a)) / DAY);
/** Today where the market is. */
export const today = (now = Date.now()) => new Date(now).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
export const monday = (iso: string) => addDays(iso, -((new Date(at(iso)).getUTCDay() + 6) % 7));
/** The week worth looking at: at the weekend, that's the one about to start. */
export const currentWeek = (iso: string) => { const d = new Date(at(iso)).getUTCDay(); return monday(d === 6 ? addDays(iso, 2) : d === 0 ? addDays(iso, 1) : iso); };
export const dayName = (iso: string, style: "short" | "long" = "long") => new Date(at(iso)).toLocaleDateString("en-US", { weekday: style, month: "short", day: "numeric", timeZone: "UTC" });
export const isDate = (s: string | null): s is string => !!s && /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(at(s));
const weekday = (iso: string) => { const d = new Date(at(iso)).getUTCDay(); return d === 6 ? addDays(iso, 2) : d === 0 ? addDays(iso, 1) : iso; };

/** The end of the quarter three months on. Quarters that end on a month's last day keep doing so. */
export function nextQuarterEnd(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number), last = new Date(Date.UTC(y, m, 0)).getUTCDate(), target = new Date(Date.UTC(y, m + 3, 0));
  return d >= last - 1 ? isoOf(target.getTime()) : isoOf(Date.UTC(y, m + 2, Math.min(d, target.getUTCDate())));
}
/** Companies usually report about a month after a quarter ends. Smaller ones tend to take longer. */
export const usualWait = (cap: number | null | undefined) => (cap != null && cap >= 1e10 ? 30 : 38);

/** Rough next results date from the last reported period, or null when that period is too old to go by. */
export function estimateReport(updated: string | undefined, now: string, wait: number): { date: string; quarter: string } | null {
  if (!isDate(updated ?? null)) return null;
  const quarter = nextQuarterEnd(updated!), date = weekday(addDays(quarter, wait));
  // Already well past due: the company reports twice a year, stopped reporting, or our copy is behind.
  return daysBetween(date, now) > 14 ? null : { date, quarter };
}

/** The first of the days to expect that isn't well past, from "2027-01-12b 2027-04-13b". */
export function nextExpected(results: string | undefined, now: string): { date: string; when: "before" | "after" | "" } | null {
  const next = (results ?? "").split(" ").find((r) => isDate(r.slice(0, 10)) && daysBetween(r.slice(0, 10), now) <= 7);
  return next ? { date: next.slice(0, 10), when: next[10] === "b" ? "before" : next[10] === "a" ? "after" : "" } : null;
}
