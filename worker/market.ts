// Live prices and price history. Finnhub is the main price source and Yahoo the backup.
import { closeOf } from "../shared/days.ts";
import { olderWeeks, withOlder } from "../shared/older.ts";
import { jumpy, mendDays, withDays } from "../shared/splits.ts";
import type { Candles, Chart, MiniQuote, Quote, Range, Step } from "../shared/types.ts";
import { cached, getJson, Plain } from "./http.ts";

export type Env = {
  APP_PASSWORD?: string; FINNHUB_KEY?: string; SEC_CONTACT?: string; ASSETS: { fetch(r: Request | string): Promise<Response> };
  LOGIN_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** Accounts and saved data (see store.ts). Without it the Worker only says it's missing. */
  STORE?: { idFromName(name: string): unknown; get(id: any): { fetch(url: string, init?: RequestInit): Promise<Response> } };
};

const yahoo = (symbol: string, query: string) =>
  getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`, { "User-Agent": "Mozilla/5.0" })
    .then((j) => {
      const r = j.chart?.result?.[0];
      if (!r?.meta?.regularMarketPrice) throw new Plain("no price returned");
      return r;
    });

/** Everything there is, by month. Old listings need a second request. The chart still works if that one fails. */
async function allMonths(symbol: string, query: string) {
  const r = await yahoo(symbol, query), older = olderWeeks(r);
  return older ? withOlder(r, await yahoo(symbol, older).catch(() => null)) : r;
}

/** Five years of days with missed splits put right, or null if none was missed. */
const mended = (symbol: string) => cached(`m:${symbol}`, 900, async () => ({ days: mendDays(await yahoo(symbol, "range=5y&interval=1d&events=div%2Csplits")) }));
/** After a split Yahoo now and then leaves older prices as they were. The screener repairs that, so the charts must too. */
async function repaired(symbol: string, step: Step, answer: Promise<any>) {
  const r = await answer;
  const first = r.indicators.quote[0]?.close?.find((c: number | null) => c != null), before = r.meta.chartPreviousClose;
  if (!jumpy(r, step) && !(step === "1d" && before && first && (first / before >= 4 || first / before <= 0.3))) return r;
  const { days } = await mended(symbol).catch(() => ({ days: null }));
  if (!days) return r;
  const out = withDays(r, days, step), year = days.timestamp!.findIndex((t) => t > (r.meta.regularMarketTime ?? Date.now() / 1000) - 365 * 86400), q = days.indicators.quote[0];
  // The close before the first bar isn't in the answer's own bars, so it comes from the repaired days too.
  const prior = days.timestamp!.findLastIndex((t) => t < out.timestamp![0] - 43200);
  return { ...out, meta: { ...r.meta, ...(before && prior >= 0 && { chartPreviousClose: q.close[prior] }), fiftyTwoWeekHigh: Math.max(...(q.high.slice(year) as number[])), fiftyTwoWeekLow: Math.min(...(q.low.slice(year) as number[])) } };
}

async function fromFinnhub(symbol: string, key?: string): Promise<Quote> {
  if (!key) throw new Plain("no key set");
  const q = await getJson(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol.replace("-", "."))}`, { "X-Finnhub-Token": key });
  if (!q.c) throw new Plain("no price returned");
  return { source: "Finnhub", price: q.c, previousClose: q.pc, time: q.t * 1000, checkedAt: Date.now() };
}

export const quote = (symbol: string, env: Env) => cached(`q:${symbol}`, 4, async (): Promise<Quote> => {
  try {
    return await fromFinnhub(symbol, env.FINNHUB_KEY);
  } catch (e) {
    const m = (await yahoo(symbol, "range=1d&interval=1d")).meta;
    return { source: "Yahoo", price: m.regularMarketPrice, previousClose: m.chartPreviousClose, time: m.regularMarketTime * 1000, checkedAt: Date.now(), backup: `Finnhub: ${(e as Error).message}` };
  }
});

const QUERY: Record<Range, [string, number]> = {
  "1D": ["range=1d&interval=2m", 30],
  "5D": ["range=5d&interval=15m", 120],
  "1M": ["range=1mo&interval=1d", 900],
  "6M": ["range=6mo&interval=1d", 900],
  YTD: ["range=ytd&interval=1d", 900],
  "1Y": ["range=1y&interval=1d&events=div", 900],
  "5Y": ["range=5y&interval=1wk&events=div", 3600],
  MAX: ["interval=1mo&period1=-2300000000&period2=9999999999&events=div", 3600],
};

const STEP: Partial<Record<Range, Step>> = { "5Y": "1wk", MAX: "1mo" }, MINUTES: Partial<Record<Range, number>> = { "1D": 2, "5D": 15 };
export function toChart(range: Range, r: any, step = STEP[range]): Chart {
  const m = r.meta, q = r.indicators.quote[0] ?? {}, now = m.regularMarketTime ?? Infinity;
  // Yahoo stamps every price at the start of its minutes, week or month, but it is the price at the end of them.
  const when = (t: number, i: number) => r.ends?.[i] ?? (step === "1wk" || step === "1mo" ? closeOf(t, step, now) : MINUTES[range] && t < now ? Math.min(now, t + MINUTES[range]! * 60) : t);
  const points: [number, number][] = [];
  (r.timestamp ?? []).forEach((t: number, i: number) => {
    const c = q.close?.[i], at = when(t, i), before = points.at(-1)?.[0] ?? -Infinity;
    if (c == null || at < before) return;
    // The extra bar for "now" has the same end as the week or month it belongs to, and the newer price.
    if (at === before) points.pop();
    points.push([at, Math.round(c * 1e4) / 1e4]);
  });
  // The year is measured from the last close of the year before, as in the tables.
  const begin = points[0] && Date.UTC(new Date(points[0][0] * 1000).getUTCFullYear(), 0, 1) / 1000;
  if (range === "YTD" && begin && !(m.firstTradeDate >= begin) && m.chartPreviousClose > 0 && points[0][0] - begin < 12 * 86400) points.unshift([begin - 12600, Math.round(m.chartPreviousClose * 1e4) / 1e4]);
  // The last bar of the day stops just short of the closing auction. End on the price shown at the top of the page.
  const last = points.at(-1);
  if (last && (range === "1D" || range === "5D") && m.regularMarketPrice && Math.abs((m.regularMarketTime ?? 0) - last[0]) < 1800) last[1] = m.regularMarketPrice;
  const opened = (q.open ?? []).find((v: number | null) => v != null) ?? null;
  return {
    range, points, previousClose: range === "1D" ? m.chartPreviousClose ?? null : null,
    market: {
      dayHigh: m.regularMarketDayHigh ?? null, dayLow: m.regularMarketDayLow ?? null, volume: m.regularMarketVolume ?? null,
      yearHigh: m.fiftyTwoWeekHigh ?? null, yearLow: m.fiftyTwoWeekLow ?? null, open: range === "1D" ? opened : null,
    },
    dividends: Object.values(r.events?.dividends ?? {}).map((d: any) => [d.date, d.amount] as [number, number]).sort((a, b) => a[0] - b[0]),
  };
}

export const chart = (symbol: string, range: Range) =>
  cached(`c:${symbol}:${range}`, QUERY[range][1], async () => {
    const answer = (range === "MAX" ? allMonths : yahoo)(symbol, QUERY[range][0]);
    return toChart(range, await (range === "1D" || range === "5D" ? answer : repaired(symbol, STEP[range] ?? "1d", answer)));
  });
/** The last five years in smaller steps, for shares so new that weeks or months would leave only a few points. */
export const closer = (symbol: string, range: Range, step: Step) =>
  cached(`c:${symbol}:${range}:${step}`, 900, async () => toChart(range, await repaired(symbol, step, yahoo(symbol, `range=5y&interval=${step}&events=div`)), step));

// ---- Open, high, low, close and volume
const DAY = 86400;
/** Seconds in one bar, how long to keep the answer, and the ranges Yahoo has it for. */
const BARS: Record<Candles["interval"], [number, number, Range[]]> = {
  "1m": [60, 30, ["1D", "5D"]],
  "5m": [300, 60, ["1D", "5D", "1M"]],
  "15m": [900, 120, ["1D", "5D", "1M"]],
  "1h": [3600, 300, ["1D", "5D", "1M", "6M", "YTD", "1Y"]],
  "1d": [DAY, 300, ["5D", "1M", "6M", "YTD", "1Y", "5Y", "MAX"]],
  "1wk": [7 * DAY, 900, ["6M", "YTD", "1Y", "5Y", "MAX"]],
  "1mo": [30 * DAY, 900, ["6M", "YTD", "1Y", "5Y", "MAX"]],
};
const SPAN: Record<Range, string> = { "1D": "range=1d", "5D": "range=5d", "1M": "range=1mo", "6M": "range=6mo", YTD: "range=ytd", "1Y": "range=1y", "5Y": "range=5y", MAX: "period1=-2300000000&period2=9999999999" };
export const isInterval = (v: string | null): v is Candles["interval"] => v !== null && Object.hasOwn(BARS, v);
export const rangesFor = (interval: Candles["interval"]) => BARS[interval][2];

const round = (v: number) => (Math.abs(v) < 1 ? Math.round(v * 1e6) / 1e6 : Math.round(v * 1e4) / 1e4);
export function toCandles(symbol: string, interval: Candles["interval"], r: any): Candles {
  const q = r.indicators?.quote?.[0] ?? {}, out: Candles = { symbol, interval, t: [], ...(interval !== "1d" && { e: [] }), o: [], h: [], l: [], c: [], v: [] };
  const step = BARS[interval][0], close = interval === "1d" ? DAY / 2 : step, long = interval === "1wk" || interval === "1mo";
  const times: number[] = r.timestamp ?? [], now = r.meta?.regularMarketTime ?? Infinity;
  for (let i = 0; i < times.length; i++) {
    const t = times[i], o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], n = out.t.length - 1, end = long ? r.ends?.[i] ?? closeOf(t, interval, now) : Math.min(Math.max(t, now), t + step);
    if (o == null || h == null || l == null || c == null || t <= (out.t[n] ?? -Infinity)) continue;
    // Yahoo ends with an extra bar for "now" that belongs to the bar before it.
    if (i === times.length - 1 && n >= 0 && (long ? end === out.e![n] : t - out.t[n] < close)) {
      out.h[n] = Math.max(out.h[n], round(h)); out.l[n] = Math.min(out.l[n], round(l)); out.c[n] = round(c);
      continue;
    }
    out.t.push(t); out.e?.push(end); out.o.push(round(o)); out.h.push(round(h)); out.l.push(round(l)); out.c.push(round(c)); out.v.push(q.volume?.[i] ?? 0);
  }
  return out;
}
export const candles = (symbol: string, interval: Candles["interval"], range: Range) =>
  cached(`k:${symbol}:${interval}:${range}`, BARS[interval][1], async () => {
    const answer = (interval === "1mo" && range === "MAX" ? allMonths : yahoo)(symbol, `interval=${interval}&${SPAN[range]}`);
    return toCandles(symbol, interval, await (interval === "1d" || interval === "1wk" || interval === "1mo" ? repaired(symbol, interval, answer) : answer));
  });

// ---- Many prices at once, each with a small line for the day
export function toMini(s: any): MiniQuote | null {
  const points: number[] = [], times: number[] = [];
  (s?.timestamp ?? []).forEach((t: number | null, i: number) => { const c = s.close?.[i]; if (t != null && c != null) { points.push(round(c)); times.push(t); } });
  if (!points.length) return null;
  // Asked for several days: keep the last one, and compare it with the close before it. Days split at about midnight in New York.
  const date = (t: number) => Math.floor((t - 5 * 3600) / DAY), last = date(times.at(-1)!), start = times.findIndex((t) => date(t) === last), several = times.at(-1)! - times[0] > DAY;
  const before = several ? points[start - 1] : s.previousClose ?? s.chartPreviousClose;
  if (!before) return null;
  return { price: points.at(-1)!, previousClose: round(before), time: times.at(-1)! * 1000, spark: several ? points.slice(start) : points };
}
const minis = new Map<string, { until: number; quote: MiniQuote }>();
/** Many small charts, by symbol. Ones Yahoo doesn't know are left out. */
async function sparks(symbols: string[], span: string): Promise<Record<string, any>> {
  const groups: string[][] = [];
  for (let i = 0; i < symbols.length; i += 20) groups.push(symbols.slice(i, i + 20));
  const answers = await Promise.allSettled(groups.map((g) => getJson(`https://query1.finance.yahoo.com/v8/finance/spark?symbols=${g.map(encodeURIComponent).join(",")}&${span}`)
    .catch((e) => { if ((e as Plain).status === 404) return {}; throw e; })));
  if (answers.length && answers.every((a) => a.status === "rejected")) throw (answers[0] as PromiseRejectedResult).reason;
  return Object.assign({}, ...answers.map((a) => (a.status === "fulfilled" ? a.value : {})));
}
/** The day's official close. The last five-minute price is a little off it, as the closing auction comes after. */
export function closeOn(s: any, time: number): number | null {
  const i = (s?.timestamp ?? []).findLastIndex((t: number | null, n: number) => t != null && s.close?.[n] != null), day = (t: number) => Math.floor((t - 5 * 3600) / DAY);
  return i >= 0 && day(s.timestamp[i]) === day(time) ? round(s.close[i]) : null;
}
/** Prices for up to 50 symbols. Ones Yahoo doesn't know are left out. */
export async function quotes(symbols: string[]): Promise<Record<string, MiniQuote>> {
  const found: Record<string, MiniQuote> = {}, ask: string[] = [];
  if (minis.size > 3000) minis.clear();
  for (const s of symbols) { const hit = minis.get(s); if (hit && hit.until > Date.now()) found[s] = hit.quote; else ask.push(s); }
  if (!ask.length) return found;
  const keep = (symbol: string, quote: MiniQuote, seconds: number) => { found[symbol] = quote; minis.set(symbol, { until: Date.now() + seconds * 1000, quote }); };
  const today = await sparks(ask, "range=1d&interval=5m"), over: string[] = [];
  for (const symbol of ask) {
    const m = toMini(today[symbol]);
    if (!m) continue;
    keep(symbol, m, 20);
    if (today[symbol].end && Date.now() / 1000 >= today[symbol].end) over.push(symbol);
  }
  if (over.length) {
    const days = await sparks(over, "range=5d&interval=1d").catch(() => ({}) as Record<string, any>);
    for (const symbol of over) { const price = closeOn(days[symbol], found[symbol].time / 1000); if (price) keep(symbol, { ...found[symbol], price }, 60); }
  }
  // Futures and indexes have an empty day before they open, so take their last day instead.
  const quiet = ask.filter((s) => !found[s]);
  if (quiet.length) { const week = await sparks(quiet, "range=5d&interval=15m").catch(() => ({}) as Record<string, any>); for (const symbol of quiet) { const m = toMini(week[symbol]); if (m) keep(symbol, m, 20); } }
  return found;
}

const MARKET: [string, string, "price" | "percent"][] = [
  ["SPY", "S&P 500", "price"], ["QQQ", "Nasdaq 100", "price"], ["DIA", "Dow 30", "price"], ["IWM", "Russell 2000", "price"], ["^VIX", "Volatility (VIX)", "price"],
  ["^TNX", "10-year Treasury yield", "percent"], ["GC=F", "Gold", "price"], ["CL=F", "Oil (US crude)", "price"], ["BTC-USD", "Bitcoin", "price"],
];
export type MarketRow = MiniQuote & { symbol: string; name: string; kind: "price" | "percent" };
export async function market(): Promise<MarketRow[]> {
  const found = await quotes(MARKET.map((m) => m[0]));
  return MARKET.flatMap(([symbol, name, kind]) => (found[symbol] ? [{ symbol, name, kind, ...found[symbol] }] : []));
}
