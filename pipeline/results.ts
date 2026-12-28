// When a company is likely to report next, from the days it announced its results a year ago.
const DAY = 864e5, plus = (iso: string, n: number) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10), apart = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
export type Recent = { form: string[]; filingDate: string[]; reportDate: string[]; items?: string[]; acceptanceDateTime?: string[] };

const clock = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** "b" before the market opens, "a" after it closes, or nothing. */
function time(accepted: string | undefined): string {
  if (!accepted || !Number.isFinite(Date.parse(accepted))) return "";
  const [h, m] = clock.format(new Date(accepted)).split(":").map(Number), at = h + m / 60;
  return at < 9.5 ? "b" : at >= 16 ? "a" : "";
}

/** The day each quarter's results came out: the last announcement up to the day after the full report was filed, or else that report. */
export function resultDays(r: Recent): { end: string; day: string; time: string }[] {
  const news = r.form.flatMap((f, i) => (f === "8-K" && r.items?.[i]?.includes("2.02") ? [{ day: r.filingDate[i], time: time(r.acceptanceDateTime?.[i]) }] : [])).sort((a, b) => a.day.localeCompare(b.day));
  const by = new Map<string, { end: string; day: string; time: string }>();
  r.form.forEach((f, i) => {
    const end = r.reportDate[i], filed = r.filingDate[i];
    if ((f !== "10-Q" && f !== "10-K") || !end || by.has(end) || apart(end, filed) > 120 || apart(end, filed) < 1) return;
    by.set(end, { end, ...(news.findLast((n) => n.day > end && n.day <= plus(filed, 1)) ?? { day: filed, time: time(r.acceptanceDateTime?.[i]) }) });
  });
  return [...by.values()].sort((a, b) => a.end.localeCompare(b.end));
}

/** The next two dates to expect, such as "2027-01-12b": 52 weeks after the same quarter a year earlier, so on the same weekday. */
export function nextResults(r: Recent, today: string): string[] {
  const done = resultDays(r), last = done.at(-1);
  if (!last || apart(last.end, today) > 220) return [];
  // An announcement can be out before the full report. It then belongs to the quarter after the last one filed.
  const out = r.form.flatMap((f, i) => (f === "8-K" && r.items?.[i]?.includes("2.02") ? [r.filingDate[i]] : [])).some((d) => d > plus(last.end, 91) && d > plus(last.day, 40));
  // The three quarters before the last one come round again next, unless a new company has no such quarter yet.
  const due = (n: number) => done.find((q) => Math.abs(apart(q.end, last.end) - 91 * (4 - n)) < 30), next = (out ? [2, 3] : [1, 2]).map(due);
  return next[0] ? next.flatMap((q) => (q ? [plus(q.day, 364) + q.time] : [])) : [];
}
