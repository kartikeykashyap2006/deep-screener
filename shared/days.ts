// Which days the US stock market is open, to know the day a week's or a month's closing price is from.
const DAY = 86400e3;
const at = (y: number, month: number, day: number) => Date.UTC(y, month - 1, day), weekday = (t: number) => new Date(t).getUTCDay();
/** The nth given weekday of a month (0 is Sunday). Counted from the end if n is -1. */
const nth = (y: number, month: number, day: number, n: number) => {
  if (n < 0) { const end = at(y, month + 1, 1) - DAY; return end - ((weekday(end) - day + 7) % 7) * DAY; }
  const first = at(y, month, 1);
  return first + (((day - weekday(first) + 7) % 7) + (n - 1) * 7) * DAY;
};
function easter(y: number): number {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return at(y, Math.floor(m / 31), (m % 31) + 1);
}
/** A holiday on a Sunday moves to Monday, one on a Saturday to Friday. */
const moved = (t: number) => t + (weekday(t) === 0 ? DAY : weekday(t) === 6 ? -DAY : 0);
/** Closed for a storm, a mourning or an attack, on a day that a week or month would have ended. */
const RARE = new Set([[1968, 7, 5], [1968, 7, 31], [1969, 3, 31], [1985, 9, 27], [2001, 9, 11], [2001, 9, 12], [2001, 9, 13], [2001, 9, 14], [2004, 6, 11]].map(([y, m, d]) => at(y, m, d)));
const closed = new Map<number, Set<number>>();
function holidays(y: number): Set<number> {
  let set = closed.get(y);
  if (set) return set;
  const newYear = at(y, 1, 1);
  set = new Set([
    weekday(newYear) === 6 ? 0 : moved(newYear), // a Saturday New Year isn't made up for: the books close on December 31
    y >= 1998 ? nth(y, 1, 1, 3) : 0, y >= 1971 ? nth(y, 2, 1, 3) : moved(at(y, 2, 22)), easter(y) - 2 * DAY,
    y >= 1971 ? nth(y, 5, 1, -1) : y === 1970 ? 0 : moved(at(y, 5, 30)), y >= 2022 ? moved(at(y, 6, 19)) : 0, moved(at(y, 7, 4)), nth(y, 9, 1, 1), nth(y, 11, 4, 4), moved(at(y, 12, 25)),
  ]);
  closed.set(y, set);
  return set;
}
const isOpen = (t: number) => weekday(t) % 6 !== 0 && !RARE.has(t) && !holidays(new Date(t).getUTCFullYear()).has(t);

const DAYS = /^\d{4}-\d\d-\d\d$/, ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
/** Whether New York trades on a day such as "2027-01-18". */
export const isTradingDay = (iso: string) => DAYS.test(iso) && isOpen(ms(iso));
/** The day itself, or the next one the market is open. */
export function openDay(iso: string): string {
  let t = ms(iso);
  for (let i = 0; i < 10 && !isOpen(t); i++) t += DAY;
  return new Date(t).toISOString().slice(0, 10);
}
/** Trading days after the first day and before the second. */
export function daysMissed(from: string, to: string): number {
  let n = 0;
  for (let t = ms(from) + DAY; t < ms(to) && n < 400; t += DAY) if (isOpen(t)) n++;
  return n;
}

const HOUR = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" });
/** When the newest closing prices were final, in milliseconds: half an hour after New York closed on its last trading day. */
export function pricesFinal(now: number): number {
  for (let day = Math.floor(now / DAY) * DAY, i = 0; i < 12; day -= DAY, i++) {
    // Four in the afternoon in New York is 21:00 UTC in winter and 20:00 in summer.
    const four = day + (Number(HOUR.format(day + 21 * 3600e3)) === 16 ? 21 : 20) * 3600e3;
    if (isOpen(day) && four + 1800e3 <= now) return four + 1800e3;
  }
  return 0;
}

/** Yahoo stamps a week or month at its start, but gives its closing price. This is when that close was, in seconds, never later than `last`. */
export function closeOf(start: number, step: "1wk" | "1mo", last = Infinity): number {
  // Bars begin at midnight in New York, so a few hours later is safely the same date everywhere it matters.
  const d = new Date((start + 6 * 3600) * 1000), y = d.getUTCFullYear(), month = d.getUTCMonth(), day = Date.UTC(y, month, d.getUTCDate());
  let end = step === "1mo" ? Date.UTC(y, month + 1, 0) : day + ((12 - weekday(day)) % 7) * DAY;
  while (end > day && !isOpen(end)) end -= DAY;
  return Math.min(last, end / 1000 + 21 * 3600);
}
