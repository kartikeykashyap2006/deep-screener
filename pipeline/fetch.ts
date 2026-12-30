// Downloads raw SEC filings data and split and price history for every company on the main US exchanges.
// Files are cached in data/raw; anything newer than MAX_AGE_HOURS is reused, but daily
// prices only until the market has closed again. With CHANGED_ONLY=1 a company's reports are
// only downloaded again when it has filed something since. When a file can't be refreshed, the saved copy stays in use.
import { filedLately, stillGood } from "./changed.ts";
import { pricesFinal } from "../shared/days.ts";
import { olderWeeks } from "../shared/older.ts";
import { existsSync, mkdirSync, statSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { formOf, isCommodityFund, joinFilings, NO_REPORTS } from "./listed.ts";
import { hasOwnDebt, hasOwnLabels } from "./ownlabels.ts";
import { PREDECESSORS } from "./predecessors.ts";
import { saveReports } from "./reports.ts";
import { mainTicker } from "./tickers.ts";
import { askSec, YahooOff, yahooAt } from "./update.ts";

const COUNT = Number(process.env.COMPANY_COUNT || 10000);
const MAX_AGE = Number(process.env.MAX_AGE_HOURS || 20) * 3600e3;
if (!process.env.SEC_CONTACT) throw new Error("Set SEC_CONTACT in .env (see .env.example)");
const RAW = "data/raw";
for (const d of ["submissions", "facts", "monthly", "older", "daily", "reports"]) mkdirSync(`${RAW}/${d}`, { recursive: true });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const yahoo = yahooAt(3);
/** Saved copies in use because a newer one couldn't be had. */
let kept = 0;
/** Whether prices saved at this moment include the latest close. */
const closed = pricesFinal(Date.now()), upToDate = (at: number) => at >= closed && Date.now() - at < MAX_AGE;

/** The saved copy, or undefined when there is none or it is damaged. */
function saved(file: string) {
  try { return existsSync(file) ? JSON.parse(gunzipSync(readFileSync(file)).toString()) : undefined; } catch { return undefined; }
}

async function getJson(file: string, url: string, ask: (url: string) => Promise<Response>, good = (at: number) => Date.now() - at < MAX_AGE) {
  if (existsSync(file) && good(statSync(file).mtimeMs)) {
    const json = saved(file);
    if (json !== undefined) return json;
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await ask(url);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const json = JSON.parse(text);
      writeFileSync(`${file}.tmp`, gzipSync(text));
      renameSync(`${file}.tmp`, file);
      return json;
    } catch (e) {
      if (attempt === 4 || e instanceof YahooOff) {
        // It keeps its old date, so the next run tries again.
        const json = saved(file);
        if (json !== undefined) { kept++; return json; }
        throw new Error(`${url}: ${(e as Error).message}`);
      }
      await sleep(attempt * 5000);
    }
  }
}

async function getText(file: string, url: string) {
  if (existsSync(file)) return; // a filed report never changes
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await askSec(url, 90000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      writeFileSync(`${file}.tmp`, gzipSync(await res.text()));
      renameSync(`${file}.tmp`, file);
      return;
    } catch (e) {
      if (attempt === 3 || /HTTP 404/.test((e as Error).message)) throw new Error(`${url}: ${(e as Error).message}`);
      await sleep(attempt * 5000);
    }
  }
}

async function pool<T>(items: T[], size: number, run: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
  }));
}

const filed = process.env.CHANGED_ONLY ? await filedLately(async (url) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await askSec(url, 90000);
      // In the first days of a quarter it has no list of days yet.
      if (res.status === 404 && url.endsWith("/index.json")) return JSON.stringify({ directory: { item: [] } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      if (attempt === 4) throw new Error(`${url}: ${(e as Error).message}`);
      await sleep(attempt * 5000);
    }
  }
}) : null;
if (filed) console.log(`${filed.size} companies and funds filed something lately`);
/** For a company's own files: whether the saved copy can stay. */
const unchanged = (cik: number) => (filed ? (saved: number) => Date.now() - saved < MAX_AGE || stillGood(saved, filed.get(cik)) : undefined);
const week = filed ? (saved: number) => Date.now() - saved < 7 * 864e5 : undefined;

type Row = { cik: number; name: string; symbol: string; exchange: string; aliases: string[] };
const list = await getJson(`${RAW}/tickers.json.gz`, "https://www.sec.gov/files/company_tickers_exchange.json", askSec);
const byCik = new Map<number, Row>();
for (const [cik, name, symbol, exchange] of list.data) {
  if (!["Nasdaq", "NYSE", "CBOE", "TXSE"].includes(exchange)) continue;
  const seen = byCik.get(cik);
  if (seen) seen.aliases.push(symbol);
  else byCik.set(cik, { cik, name, symbol, exchange, aliases: [] });
}
// Show the common share, not a unit or preferred share that happens to be listed first.
for (const [cik, row] of byCik) {
  const listed = [row.symbol, ...row.aliases], symbol = mainTicker(listed);
  if (symbol) Object.assign(row, { symbol, aliases: listed.filter((s) => s !== symbol) });
  else byCik.delete(cik);
}

const id = (cik: number) => String(cik).padStart(10, "0");
const getSubmissions = (cik: number) => getJson(`${RAW}/submissions/${cik}.json.gz`, `https://data.sec.gov/submissions/CIK${id(cik)}.json`, askSec, unchanged(cik));
/** A company that moved to a new legal entity carries on with the reports of the old one. */
async function submissionsOf(cik: number) {
  const s = await getSubmissions(cik), since = new Date(Date.now() - 3 * 365 * 864e5).toISOString().slice(0, 10);
  for (const old of s ? PREDECESSORS[cik] ?? [] : []) {
    if (joinFilings(s.filings.recent, (await getSubmissions(old))?.filings?.recent, since, old)) writeFileSync(`${RAW}/submissions/${cik}.json.gz`, gzipSync(JSON.stringify(s)));
  }
  return s;
}

// The SEC list runs roughly from largest to smallest company. Keep the operating companies, also those
// too new on the market to have filed an annual report, and skip commodity funds.
const ranked = [...byCik.values()].slice(0, COUNT * 2);
const usable = new Map<number, Row & { sic: string; industry: string; form: string }>(), failed: string[] = [];
await pool(ranked, 16, async (row) => {
  const s = await submissionsOf(row.cik).catch((e) => { failed.push(`${row.symbol}: ${(e as Error).message}`); }), form = s && (formOf(s.filings.recent.form) ?? (NO_REPORTS.has(row.cik) ? "10-K" : null));
  if (form && !isCommodityFund(s.sic, row.name ?? s.name)) usable.set(row.cik, { ...row, sic: s.sic, industry: s.sicDescription, form });
});
// Without them the list of companies would shrink, and the site with it.
if (failed.length > Math.max(3, ranked.length / 100)) {
  console.log(`Warning: ${failed.length} of ${ranked.length} companies couldn't be looked up at the SEC, too many to go on. The first: ${failed[0]}`);
  process.exit(1);
}
const chosen = ranked.filter((r) => usable.has(r.cik)).slice(0, COUNT).map((r) => usable.get(r.cik)!);
writeFileSync(`${RAW}/universe.json`, JSON.stringify(chosen, null, 1));
console.log(`${chosen.length} companies chosen`);

let done = 0;
const factsFile = (cik: number) => `${RAW}/facts/${cik}.json.gz`;
const getFacts = (cik: number) => getJson(factsFile(cik), `https://data.sec.gov/api/xbrl/companyfacts/CIK${id(cik)}.json`, askSec, unchanged(cik));

const reportGet = {
  text: getText,
  json: async (url: string) => {
    const res = await askSec(url, 60000);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  },
};

await Promise.all([
  pool(chosen, 16, async ({ cik, symbol }) => {
    try {
      const json = await getFacts(cik);
      if (!json) { failed.push(`${symbol}: no SEC facts`); return; }
      const submissions = await submissionsOf(cik);
      if (submissions) for (const p of await saveReports(RAW, cik, submissions.filings.recent, json.facts ?? {}, reportGet, hasOwnLabels(symbol), hasOwnDebt(symbol))) failed.push(`${symbol}: ${p}`);
      for (const old of PREDECESSORS[cik] ?? []) await getFacts(old);
    } catch (e) { failed.push(`${symbol}: ${(e as Error).message}`); }
    if (++done % 50 === 0) console.log(`facts ${done}/${chosen.length}`);
  }),
  // Monthly history gives splits, dividends and old valuations; daily gives recent price behaviour.
  (async () => {
    // SPY, a fund and so not in the list, stands for the market: the build measures how far shares move with it, and takes the date of the prices from it.
    const priceable = ["SPY", ...chosen.map((c) => c.symbol)];
    // The daily prices come first: a split since the monthly ones were saved means those have to be read again, too.
    const split = (chart: any) => Math.max(0, ...Object.values(chart?.chart?.result?.[0]?.events?.splits ?? {}).map((s: any) => s.date));
    for (const [folder, query] of [["daily", "interval=1d&range=1y&events=split"], ["monthly", "interval=1mo&period1=-2300000000&period2=9999999999&events=split%7Cdiv"]]) {
      let priced = 0;
      await pool(priceable, 4, async (symbol) => {
        try {
          const latest = folder === "monthly" ? split(saved(`${RAW}/daily/${symbol}.json.gz`)) * 1000 : 0;
          const fresh = (at: number) => at > latest + 864e5 && (week ? week(at) : Date.now() - at < MAX_AGE);
          const get = (to: string, q: string) => getJson(`${RAW}/${to}/${symbol}.json.gz`, `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?${q}`, yahoo.ask, to === "daily" ? upToDate : fresh);
          const r = (await get(folder, query))?.chart?.result?.[0], older = folder === "monthly" && r ? olderWeeks(r) : null;
          if (older) await get("older", older);
        } catch (e) { if (!yahoo.off) failed.push(`${symbol} ${folder}: ${(e as Error).message}`); }
        if (++priced % 250 === 0) console.log(`${folder} ${priced}/${priceable.length}`);
      });
    }
  })(),
]);
// A few companies always lack something. The build copes, so list them and finish normally.
console.log(failed.length ? `Finished. Problems (${failed.length}), left out or built without:\n${failed.sort().join("\n")}` : "All downloaded");
if (kept) console.log(`Warning: ${kept} files couldn't be refreshed, so the copies saved earlier are used`);
const priceless = chosen.filter(({ symbol }) => !["monthly", "daily"].some((d) => existsSync(`${RAW}/${d}/${symbol}.json.gz`)));
if (priceless.length) console.log(`Warning: ${priceless.length} of ${chosen.length} companies have no prices at all (${priceless.slice(0, 10).map((c) => c.symbol).join(", ")})`);
if (priceless.length > Math.max(1, chosen.length / 10)) process.exitCode = 1;
