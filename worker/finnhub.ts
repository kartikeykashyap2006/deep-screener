// Earnings, analyst opinions and the calendar. All of it needs a Finnhub key.
import type { AnalystTrend, EarningsEvent, Maybe } from "../shared/types.ts";
import { cached, getJson, number } from "./http.ts";
import type { Env } from "./market.ts";

const HOUR = 3600;
export const NO_KEY = { available: false, reason: "This needs the Finnhub key, which is set online." } as const;
export const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const theirs = (symbol: string) => symbol.replace("-", "."), ours = (symbol: string) => symbol.replace(".", "-");
export const finnhub = (path: string, query: Record<string, string>, key: string) =>
  getJson(`https://finnhub.io/api/v1/${path}?${new URLSearchParams(query)}`, { "X-Finnhub-Token": key });

/** `period` is the end of the quarter. `date` is the report date when known, otherwise the same as `period`. */
export type Report = EarningsEvent & { period?: string; quarter?: number; year?: number };
/** Berkshire's figures come per A share, which is 1,500 of the B shares. */
const perShare = (symbol: string, v: unknown) => { const n = number(v); return n !== null && symbol === "BRK-B" && Math.abs(n) > 300 ? n / 1500 : n; };
const WHEN: Record<string, "before" | "after"> = { bmo: "before", amc: "after" };
export function toEvents(j: any): Report[] {
  return (Array.isArray(j?.earningsCalendar) ? j.earningsCalendar : []).flatMap((e: any): Report[] =>
    typeof e?.symbol === "string" && /^\d{4}-\d\d-\d\d$/.test(e.date) ? [{
      symbol: ours(e.symbol), date: e.date, when: WHEN[e.hour] ?? "",
      epsEstimate: perShare(ours(e.symbol), e.epsEstimate), epsActual: perShare(ours(e.symbol), e.epsActual), revenueEstimate: number(e.revenueEstimate), revenueActual: number(e.revenueActual),
      ...(number(e.quarter) !== null && { quarter: e.quarter }), ...(number(e.year) !== null && { year: e.year }),
    }] : []);
}
/** Puts the calendar's report dates together with the longer list of estimates and results. */
export function mergeReports(symbol: string, calendar: Report[], past: any): Report[] {
  const events = calendar.filter((e) => e.symbol === symbol);
  for (const p of Array.isArray(past) ? past : []) {
    if (!/^\d{4}-\d\d-\d\d$/.test(p?.period)) continue;
    const same = events.find((e) => e.year === p.year && e.quarter === p.quarter && e.quarter !== undefined);
    if (same) { same.period = p.period; same.epsActual ??= perShare(symbol, p.actual); same.epsEstimate ??= perShare(symbol, p.estimate); }
    else events.push({ symbol, date: p.period, period: p.period, when: "", epsEstimate: perShare(symbol, p.estimate), epsActual: perShare(symbol, p.actual), revenueEstimate: null, revenueActual: null, quarter: p.quarter, year: p.year });
  }
  return events.sort((a, b) => a.date.localeCompare(b.date));
}
export async function earnings(symbol: string, env: Env): Promise<Maybe<Report[]>> {
  const key = env.FINNHUB_KEY;
  if (!key) return NO_KEY;
  const data = await cached(`fe:${symbol}`, 6 * HOUR, async () => {
    const now = Date.now(), ask = theirs(symbol);
    const [calendar, past] = await Promise.allSettled([
      finnhub("calendar/earnings", { symbol: ask, from: day(now - 370 * 864e5), to: day(now + 120 * 864e5) }, key),
      finnhub("stock/earnings", { symbol: ask }, key),
    ]);
    // The free plan may refuse one of the two. Show what the other has.
    if (calendar.status === "rejected" && past.status === "rejected") throw past.reason;
    return mergeReports(symbol, calendar.status === "fulfilled" ? toEvents(calendar.value) : [], past.status === "fulfilled" ? past.value : []);
  });
  return { available: true, data, source: "Finnhub" };
}
export async function calendar(from: string, to: string, env: Env): Promise<Maybe<EarningsEvent[]>> {
  const key = env.FINNHUB_KEY;
  if (!key) return NO_KEY;
  const data = await cached(`fc:${from}:${to}`, HOUR, async () => toEvents(await finnhub("calendar/earnings", { from, to }, key)).sort((a, b) => a.date.localeCompare(b.date)));
  return { available: true, data, source: "Finnhub" };
}
const COUNTS = ["strongBuy", "buy", "hold", "sell", "strongSell"] as const;
export const toTrend = (j: any): AnalystTrend[] =>
  (Array.isArray(j) ? j : []).filter((r) => /^\d{4}-\d\d-\d\d$/.test(r?.period))
    .map((r) => ({ period: r.period, ...Object.fromEntries(COUNTS.map((k) => [k, number(r[k]) ?? 0])) }) as AnalystTrend)
    .sort((a, b) => b.period.localeCompare(a.period)).slice(0, 12);
export async function analysts(symbol: string, env: Env): Promise<Maybe<AnalystTrend[]>> {
  const key = env.FINNHUB_KEY;
  if (!key) return NO_KEY;
  const data = await cached(`fa:${symbol}`, 12 * HOUR, async () => toTrend(await finnhub("stock/recommendation", { symbol: theirs(symbol) }, key)));
  return { available: true, data, source: "Finnhub" };
}
