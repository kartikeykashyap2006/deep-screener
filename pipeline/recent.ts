// The latest quarters of companies from outside the US. Most file figures a computer can read only once a year, so the
// SEC's data can be up to 16 months behind. Yahoo has their quarters. They are used for the price ratios and the Earnings
// page only, and only when Yahoo's yearly profit is the one in the company's own report.
// `node pipeline/recent.ts` downloads them; each company is asked for once a week.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Recent, Table, Value } from "../shared/types.ts";
import { checkTime, YahooOff, yahooAt } from "./update.ts";

const DIR = "data/raw/recent", DAY = 864e5, WEEK = 6.5 * DAY;
const TYPES = ["quarterlyOperatingRevenue", "quarterlyTotalRevenue", "quarterlyNetIncomeCommonStockholders", "quarterlyNetIncome", "annualOperatingRevenue", "annualTotalRevenue", "annualNetIncomeCommonStockholders", "annualNetIncome"];
const apart = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;
const near = (a: number, b: number) => a !== 0 && b !== 0 && Math.abs(a / b - 1) < 0.03;
type Point = { end: string; value: number };

/** Four or five quarters in a row, newer than the statements, in the same currency. Null when they can't be trusted. */
export function readRecent(raw: any, annual: Table, ttmEnd: string, currency: string, shares: Value): Recent | null {
  const lines = new Map<string, Point[]>();
  for (const r of raw?.timeseries?.result ?? []) {
    const type = r.meta?.type?.[0], list = (r[type] ?? []).filter((x: any) => x && x.currencyCode === currency && Number.isFinite(x.reportedValue?.raw));
    if (list.length) lines.set(type, list.map((x: any) => ({ end: x.asOfDate, value: x.reportedValue.raw })).sort((a: Point, b: Point) => a.end.localeCompare(b.end)));
  }
  const last = annual.ends.length - 1, yearEnd = annual.ends[last];
  if (!yearEnd) return null;
  /** The quarters of a line whose yearly figure is the one the company reported. */
  const checked = (names: string[], row: string) => {
    const own = annual.rows[row]?.[last] ?? null;
    for (const name of names) {
      const year = lines.get(`annual${name}`)?.find((p) => Math.abs(apart(p.end, yearEnd)) < 10), quarters = lines.get(`quarterly${name}`);
      if (own !== null && year && quarters && near(year.value, own)) return quarters;
    }
    return null;
  };
  const profit = checked(["NetIncomeCommonStockholders", "NetIncome"], "netIncome")?.slice(-5);
  if (!profit) return null;
  let from = profit.length - 1;
  while (from > 0 && Math.abs(apart(profit[from - 1].end, profit[from].end) - 91) < 12) from--;
  const run = profit.slice(from), ends = run.map((p) => p.end);
  if (run.length < 4 || apart(ttmEnd || yearEnd, ends.at(-1)!) < 25) return null;
  // The number of shares the report itself used, so that profit per share means the same as there.
  const net = annual.rows.netIncome![last]!, each = annual.rows.epsDiluted?.[last] ?? annual.rows.epsBasic?.[last] ?? null;
  const count = each && net / each > 0 ? net / each : annual.rows.sharesDiluted?.[last] ?? annual.rows.sharesBasic?.[last] ?? null;
  if (!count || (shares && (count / shares > 1.5 || shares / count > 1.5))) return null;
  const sales = checked(["OperatingRevenue", "TotalRevenue"], "revenue"), revenue = ends.map((e) => sales?.find((p) => p.end === e)?.value ?? null);
  return { ends, netIncome: run.map((p) => p.value), eps: run.map((p) => Math.round((p.value / count) * 1e4) / 1e4), ...(revenue.every((v) => v !== null) && { revenue }) };
}
export function recentOf(symbol: string, annual: Table, ttmEnd: string, currency: string, shares: Value): Recent | null {
  const file = `${DIR}/${symbol}.json.gz`;
  return existsSync(file) ? readRecent(JSON.parse(gunzipSync(readFileSync(file)).toString()), annual, ttmEnd, currency, shares) : null;
}

async function download() {
  mkdirSync(DIR, { recursive: true });
  const old = (s: string) => { const f = `${DIR}/${s}.json.gz`; return !existsSync(f) || Date.now() - statSync(f).mtimeMs > WEEK; };
  const all = (JSON.parse(readFileSync("data/raw/universe.json", "utf8")) as { symbol: string; form?: string }[]).filter((c) => c.form && c.form !== "10-K"), queue = all.filter((c) => old(c.symbol));
  const yahoo = yahooAt(3), failed: string[] = [];
  let read = 0;
  const work = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      checkTime();
      const { symbol } = c, url = `https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${symbol}?symbol=${symbol}&type=${TYPES.join(",")}&period1=1493590000&period2=${Math.floor(Date.now() / 1000)}`;
      try {
        const res = await yahoo.ask(url);
        if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
        const text = res.ok ? await res.text() : "{}";
        JSON.parse(text);
        writeFileSync(`${DIR}/${symbol}.tmp`, gzipSync(text)); renameSync(`${DIR}/${symbol}.tmp`, `${DIR}/${symbol}.json.gz`);
        if (++read % 200 === 0) console.log(`${read} read, ${queue.length} to go`);
      } catch (e) { if (e instanceof YahooOff) return; failed.push(`${symbol}: ${(e as Error).message}`); }
    }
  };
  await Promise.all(Array.from({ length: 8 }, work)); // still three a second at most: each answer takes a while
  console.log(`Recent quarters: ${read} read, ${all.length - read} kept or left out${failed.length ? `, ${failed.length} failed (${failed.slice(0, 5).join("; ")})` : ""}`);
}
if (import.meta.main) await download();
