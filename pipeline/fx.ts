// US dollars for one unit of each currency, now and month by month, from Yahoo.
// Cached in data/raw/fx for a day; an old copy is used when Yahoo can't be reached.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { threadId } from "node:worker_threads";
import { gunzipSync, gzipSync } from "node:zlib";

export type FxHistory = { latest: number; asOf: string; months: [string, number][] }; // [first day of month, rate], oldest first
const DIR = "data/raw/fx", MAX_AGE = 24 * 3600e3;
// Yahoo quotes these as dollars per unit. Everything else is units per dollar, which keeps more digits for the yen or won.
const DIRECT = new Set(["EUR", "GBP", "AUD", "NZD"]);
// Prices in pence, cents or agorot, and other names people use for the same money.
const MINOR: Record<string, [string, number]> = { GBp: ["GBP", 100], GBX: ["GBP", 100], ZAc: ["ZAR", 100], ZAC: ["ZAR", 100], ILA: ["ILS", 100], RMB: ["CNY", 1], CNH: ["CNY", 1], NTD: ["TWD", 1] };
const known = new Map<string, FxHistory | null>();

export function parseFx(chart: any, invert: boolean): FxHistory | null {
  const r = chart?.chart?.result?.[0], closes: (number | null)[] = r?.indicators?.quote?.[0]?.close ?? [];
  const turn = (v: number) => (invert ? 1 / v : v);
  const months: [string, number][] = [];
  (r?.timestamp ?? []).forEach((t: number, i: number) => {
    const v = closes[i];
    // Yahoo stamps a month at midnight in London, which in summer is still the last day of the month before in UTC.
    if (v && v > 0) months.push([new Date((t + 43200) * 1000).toISOString().slice(0, 10), turn(v)]);
  });
  const now = r?.meta?.regularMarketPrice;
  const latest = now > 0 ? turn(now) : months.at(-1)?.[1];
  return latest ? { latest, asOf: new Date((r?.meta?.regularMarketTime ?? Date.now() / 1000) * 1000).toISOString().slice(0, 10), months } : null;
}

const read = (code: string): FxHistory | null => {
  const file = `${DIR}/${code}.json.gz`;
  try { return existsSync(file) ? parseFx(JSON.parse(gunzipSync(readFileSync(file)).toString()), !DIRECT.has(code)) : null; } catch { return null; }
};

/** Gets a currency's rates ready, downloading them if the saved copy is over a day old. */
export async function loadFx(currency: string): Promise<FxHistory | null> {
  const code = MINOR[currency]?.[0] ?? currency;
  if (code === "USD" || !/^[A-Z]{3}$/.test(code)) return null;
  if (known.has(code)) return known.get(code)!;
  const file = `${DIR}/${code}.json.gz`;
  if (!existsSync(file) || Date.now() - statSync(file).mtimeMs > MAX_AGE) {
    const pair = DIRECT.has(code) ? `${code}USD=X` : `${code}=X`;
    for (let attempt = 1; ; attempt++) try {
      const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${pair}?interval=1mo&range=max`, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!parseFx(JSON.parse(text), false)) throw new Error("no rates");
      mkdirSync(DIR, { recursive: true });
      // Several threads of the build can be saving the same rates.
      const part = `${file}.${process.pid}-${threadId}.tmp`;
      writeFileSync(part, gzipSync(text));
      renameSync(part, file);
      break;
    } catch (e) {
      // Without a saved copy it is worth asking again: a company's figures can't be shown in dollars without the rate.
      if (existsSync(file) || attempt === 3) { console.log(`Warning: exchange rate for ${code}: ${(e as Error).message}${existsSync(file) ? "; using the saved copy" : ""}`); break; }
      await new Promise((r) => setTimeout(r, attempt * 3000));
    }
  }
  known.set(code, read(code));
  return known.get(code)!;
}

const lookup = (currency: string): { fx: FxHistory | null; per: number } => {
  const [code, per] = MINOR[currency] ?? [currency, 1];
  if (!known.has(code)) known.set(code, read(code));
  return { fx: known.get(code)!, per };
};

/** Latest US dollars per unit, or null if we have no rate. */
export async function usdRate(currency: string): Promise<number | null> {
  if (currency === "USD") return 1;
  await loadFx(currency);
  const { fx, per } = lookup(currency);
  return fx ? fx.latest / per : null;
}

/** US dollars per unit around a past date (closing rate of the month before, or that month at its end). Reads saved rates only: call loadFx or usdRate first. */
export function usdRateAt(currency: string, isoDate: string): number | null {
  if (currency === "USD") return 1;
  const { fx, per } = lookup(currency);
  if (!fx?.months.length) return null;
  // Each monthly figure is a month-END close, so a date early in a month is nearer the previous one.
  const day = Number(isoDate.slice(8, 10)), month = isoDate.slice(0, 7);
  let at = -1;
  for (let i = 0; i < fx.months.length && fx.months[i][0].slice(0, 7) <= month; i++) at = i;
  if (at < 0) return null;
  if (day <= 15 && at > 0 && fx.months[at][0].slice(0, 7) === month) at--;
  // A date long after the last saved month has no rate of its own.
  return (Date.parse(isoDate) - Date.parse(fx.months[at][0])) / 86400000 > 100 ? null : fx.months[at][1] / per;
}
