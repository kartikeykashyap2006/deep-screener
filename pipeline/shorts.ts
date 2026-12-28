// Shares sold short: FINRA's official count, published twice a month for every US-listed share since June 2021.
// `node pipeline/shorts.ts` downloads what is new. No key is needed.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Shorts, Value } from "../shared/types.ts";
import type { Split } from "./statements.ts";
import { checkTime } from "./update.ts";

const DIR = "data/raw/shorts", FROM = "2021-06";
const iso = (t: number) => new Date(t).toISOString().slice(0, 10), DAY = 864e5;
/** FINRA writes Berkshire's B shares as BRKB, we write BRK-B. */
const key = (symbol: string) => symbol.replace(/[^A-Z]/gi, "").toUpperCase();

/** The days a count is taken: the 15th and the last day of each month, or the trading day before. Each comes with the days to try. */
export function countDays(from: string, now: number): string[][] {
  const out: string[][] = [];
  for (let [y, m] = from.split("-").map(Number); Date.UTC(y, m - 1, 1) < now; m === 12 ? (y++, m = 1) : m++) {
    for (const at of [Date.UTC(y, m - 1, 15), Date.UTC(y, m, 0)]) {
      const tries = Array.from({ length: 5 }, (_, i) => at - i * DAY).filter((t) => ![0, 6].includes(new Date(t).getUTCDay())).map(iso);
      // It takes about two weeks to be published.
      if (at < now - 8 * DAY) out.push(tries);
    }
  }
  return out;
}

/** One file, down to [shares short, average daily volume] for shares on an exchange. */
export function readCount(text: string): Record<string, [number, number]> {
  const [head, ...lines] = text.split(/\r?\n/), names = head.split("|").map((s) => s.replaceAll('"', "")), at = (n: string) => names.indexOf(n);
  const [sym, market, short, volume] = [at("symbolCode"), at("marketClassCode"), at("currentShortPositionQuantity"), at("averageDailyVolumeQuantity")], out: Record<string, [number, number]> = {};
  if ([sym, market, short, volume].includes(-1)) throw new Error("FINRA changed the layout of its file");
  for (const line of lines) {
    const c = line.split("|").map((s) => s.replaceAll('"', ""));
    if (c.length < names.length || /OTC/i.test(c[market])) continue;
    out[key(c[sym])] = [Number(c[short]), Number(c[volume])];
  }
  return out;
}

/** Three tries, as one hiccup in over a hundred files shouldn't end the download. */
async function ask(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    checkTime();
    const res = await fetch(url, { signal: AbortSignal.timeout(120000) }).catch((e: Error) => e);
    if (res instanceof Response && res.status < 500 && res.status !== 429) return res;
    if (attempt === 3) { if (res instanceof Error) throw res; return res; }
    await new Promise((r) => setTimeout(r, attempt * 5000));
  }
}

async function download() {
  mkdirSync(DIR, { recursive: true });
  const have = new Set(readdirSync(DIR).map((f) => f.slice(0, 10))), wanted = countDays(FROM, Date.now()).filter((tries) => !tries.some((d) => have.has(d)));
  let next = 0, got = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < wanted.length) {
      for (const day of wanted[next++]) {
        const res = await ask(`https://cdn.finra.org/equity/otcmarket/biweekly/shrt${day.replaceAll("-", "")}.csv`);
        if (res.status === 403 || res.status === 404) continue;
        if (!res.ok) throw new Error(`FINRA answered ${res.status} for ${day}`);
        const rows = readCount(await res.text());
        if (Object.keys(rows).length > 1000) { writeFileSync(`${DIR}/${day}.json.gz`, gzipSync(JSON.stringify(rows))); got++; }
        break;
      }
    }
  }));
  // A day without a count and a site that refuses us look the same, but not all days can be without one.
  if (!readdirSync(DIR).length) throw new Error("FINRA gave no counts at all");
  console.log(`Short interest: ${got} new counts, ${readdirSync(DIR).length} in all`);
}

let all: { day: string; rows: Record<string, [number, number]> }[] | undefined;
const counts = () => (all ??= (existsSync(DIR) ? readdirSync(DIR).sort() : []).map((f) => ({ day: f.slice(0, 10), rows: JSON.parse(gunzipSync(readFileSync(`${DIR}/${f}`)).toString()) })));

/** Every count for one company, its classes of shares together, in today's shares after splits. */
export function shortsOf(symbols: string[], splits: Split[], list = counts()): Shorts | undefined {
  const keys = [...new Set(symbols.map(key))], out: Shorts = { days: [], shares: [], cover: [] };
  for (const { day, rows } of list) {
    const found = keys.map((k) => rows[k]).filter(Boolean);
    if (!found.length) continue;
    const short = found.reduce((s, f) => s + f[0], 0), volume = found.reduce((s, f) => s + f[1], 0);
    const later = splits.reduce((r, s) => (s.date > day ? r * s.ratio : r), 1);
    out.days.push(day); out.shares.push(Math.round(short * later)); out.cover.push(volume > 0 ? Number(Math.max(1, short / volume).toFixed(1)) : null);
  }
  // A share that has left the newest count is no longer traded under this ticker.
  return out.days.at(-1) === list.at(-1)?.day && out.days.length ? out : undefined;
}

/** For the screener. `total` is every share of the company, counted as US-listed ones. */
export function shortValues(s: Shorts | undefined, total: Value): Record<"shortShare" | "shortCover" | "shortChange", Value> {
  const now = s?.shares.at(-1), before = s && s.days.length > 1 ? s.shares.at(-2)! : null, share = now != null && total ? now / total : null;
  return { shortShare: share !== null && share < 1 ? share : null, shortCover: s?.cover.at(-1) ?? null, shortChange: now != null && before ? now / before - 1 : null };
}

if (import.meta.main) await download();
