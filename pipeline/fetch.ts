// Downloads raw SEC filings data and split and price history for every company on the main US exchanges.
// Files are cached in data/raw; anything newer than MAX_AGE_HOURS is reused. With CHANGED_ONLY=1 a company's reports are
// only downloaded again when it has filed something since.
import { filedLately, stillGood } from "./changed.ts";
import { olderWeeks } from "../shared/older.ts";
import { existsSync, mkdirSync, statSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { formOf, isCommodityFund, joinFilings, NO_REPORTS } from "./listed.ts";
import { hasOwnLabels } from "./ownlabels.ts";
import { PREDECESSORS } from "./predecessors.ts";
import { saveReports } from "./reports.ts";
import { mainTicker } from "./tickers.ts";

const COUNT = Number(process.env.COMPANY_COUNT || 10000);
const MAX_AGE = Number(process.env.MAX_AGE_HOURS || 20) * 3600e3;
const contact = process.env.SEC_CONTACT;
if (!contact) throw new Error("Set SEC_CONTACT in .env (see .env.example)");
const SEC = { "User-Agent": `Deep Screener ${contact}` };
const RAW = "data/raw";
for (const d of ["submissions", "facts", "monthly", "older", "daily", "reports"]) mkdirSync(`${RAW}/${d}`, { recursive: true });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// One queue per site, so each stays under its own request limit.
function throttle(perSecond: number) {
  let next = 0;
  return async () => {
    const now = Date.now();
    const at = Math.max(now, next);
    next = at + 1000 / perSecond;
    await sleep(at - now);
  };
}
const secTurn = throttle(Number(process.env.SEC_RATE || 7)); // the SEC allows 10 a second
const yahooTurn = throttle(3);

async function getJson(file: string, url: string, headers: Record<string, string>, turn: () => Promise<void>, good = (saved: number) => Date.now() - saved < MAX_AGE) {
  if (existsSync(file) && good(statSync(file).mtimeMs)) {
    return JSON.parse(gunzipSync(readFileSync(file)).toString());
  }
  for (let attempt = 1; ; attempt++) {
    await turn();
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(60000) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const json = JSON.parse(text);
      writeFileSync(`${file}.tmp`, gzipSync(text));
      renameSync(`${file}.tmp`, file);
      return json;
    } catch (e) {
      if (attempt === 4) throw new Error(`${url}: ${(e as Error).message}`);
      await sleep(attempt * 5000);
    }
  }
}

async function getText(file: string, url: string) {
  if (existsSync(file)) return; // a filed report never changes
  for (let attempt = 1; ; attempt++) {
    await secTurn();
    try {
      const res = await fetch(url, { headers: SEC, signal: AbortSignal.timeout(90000) });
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
  await secTurn();
  const res = await fetch(url, { headers: SEC, signal: AbortSignal.timeout(90000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}) : null;
if (filed) console.log(`${filed.size} companies and funds filed something lately`);
/** For a company's own files: whether the saved copy can stay. */
const unchanged = (cik: number) => (filed ? (saved: number) => Date.now() - saved < MAX_AGE || stillGood(saved, filed.get(cik)) : undefined);
const week = filed ? (saved: number) => Date.now() - saved < 7 * 864e5 : undefined;

type Row = { cik: number; name: string; symbol: string; exchange: string; aliases: string[] };
const list = await getJson(`${RAW}/tickers.json.gz`, "https://www.sec.gov/files/company_tickers_exchange.json", SEC, secTurn);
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
const getSubmissions = (cik: number) => getJson(`${RAW}/submissions/${cik}.json.gz`, `https://data.sec.gov/submissions/CIK${id(cik)}.json`, SEC, secTurn, unchanged(cik));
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
const usable = new Map<number, Row & { sic: string; industry: string; form: string }>();
await pool(ranked, 16, async (row) => {
  const s = await submissionsOf(row.cik), form = s && (formOf(s.filings.recent.form) ?? (NO_REPORTS.has(row.cik) ? "10-K" : null));
  if (form && !isCommodityFund(s.sic, row.name ?? s.name)) usable.set(row.cik, { ...row, sic: s.sic, industry: s.sicDescription, form });
});
const chosen = ranked.filter((r) => usable.has(r.cik)).slice(0, COUNT).map((r) => usable.get(r.cik)!);
writeFileSync(`${RAW}/universe.json`, JSON.stringify(chosen, null, 1));
console.log(`${chosen.length} companies chosen`);

const failed: string[] = [];
let done = 0;
const factsFile = (cik: number) => `${RAW}/facts/${cik}.json.gz`;
const getFacts = (cik: number) => getJson(factsFile(cik), `https://data.sec.gov/api/xbrl/companyfacts/CIK${id(cik)}.json`, SEC, secTurn, unchanged(cik));

const reportGet = {
  text: getText,
  json: async (url: string) => {
    await secTurn();
    const res = await fetch(url, { headers: SEC, signal: AbortSignal.timeout(60000) });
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
      if (submissions) for (const p of await saveReports(RAW, cik, submissions.filings.recent, json.facts ?? {}, reportGet, hasOwnLabels(symbol))) failed.push(`${symbol}: ${p}`);
      for (const old of PREDECESSORS[cik] ?? []) await getFacts(old);
    } catch (e) { failed.push(`${symbol}: ${(e as Error).message}`); }
    if (++done % 50 === 0) console.log(`facts ${done}/${chosen.length}`);
  }),
  // Monthly history gives splits, dividends and old valuations; daily gives recent price behaviour.
  (async () => {
    for (const [folder, query] of [["monthly", "interval=1mo&period1=-2300000000&period2=9999999999&events=split%7Cdiv"], ["daily", "interval=1d&range=1y"]]) {
      let priced = 0;
      await pool(chosen, 4, async ({ symbol }) => {
        try {
          const get = (to: string, q: string) => getJson(`${RAW}/${to}/${symbol}.json.gz`, `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?${q}`, { "User-Agent": "Mozilla/5.0" }, yahooTurn, to === "daily" ? undefined : week);
          const r = (await get(folder, query))?.chart?.result?.[0], older = folder === "monthly" && r ? olderWeeks(r) : null;
          if (older) await get("older", older);
        } catch (e) { failed.push(`${symbol} ${folder}: ${(e as Error).message}`); }
        if (++priced % 250 === 0) console.log(`${folder} ${priced}/${chosen.length}`);
      });
    }
  })(),
]);
// A few companies always lack something. The build copes, so list them and finish normally.
console.log(failed.length ? `Finished. Problems (${failed.length}), left out or built without:\n${failed.sort().join("\n")}` : "All downloaded");
