// Downloads and builds the ETF pages: the list of US-listed ETFs, what each one holds
// (SEC Form N-PORT-P) and its price history (Yahoo). Everything is cached in data/raw/etf,
// so it can be stopped and started again.
//   node --env-file=.env pipeline/etfs.ts           download what is missing, then build
//   node --env-file=.env pipeline/etfs.ts --build   only rebuild data/site/etfs* from the cache
import { pricesFinal } from "../shared/days.ts";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync, inflateRawSync } from "node:zlib";
import { buildEtfs } from "./etf-build.ts";
import { parseReport } from "./etf-nport.ts";
import { matchKey, plainFundName } from "./etf-classify.ts";
import { askSec, checkTime, YahooOff, yahooAt } from "./update.ts";

export const RAW = "data/raw/etf";
const MAX_AGE = Number(process.env.MAX_AGE_HOURS || 20) * 3600e3;
const WEEK = 7 * 86400e3;
for (const d of ["feed", "nport", "prices", "trust"]) mkdirSync(`${RAW}/${d}`, { recursive: true });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function throttle(perSecond: number) {
  let next = 0;
  return async () => { const now = Date.now(), at = Math.max(now, next); next = at + 1000 / perSecond; await sleep(at - now); };
}
// The SEC's limit is shared with the company download, so by itself this stays well below it.
const secTurn = throttle(Math.min(7, Number(process.env.SEC_RATE || 2))), otherTurn = throttle(1), yahoo = yahooAt(Number(process.env.YAHOO_RATE || 1));
async function askOther(url: string): Promise<Response> {
  await otherTurn(); checkTime();
  return fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(120_000) });
}

async function get(url: string): Promise<Buffer | null> {
  const sec = url.includes("sec.gov"), ask = sec ? askSec : url.includes("yahoo") ? yahoo.ask : askOther;
  if (sec && !process.env.SEC_CONTACT) throw new Error("Set SEC_CONTACT in .env (see .env.example)");
  for (let attempt = 1; ; attempt++) {
    if (sec) await secTurn();
    try {
      const res = await ask(url, 120_000);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (attempt === 4 || e instanceof YahooOff) throw new Error(`${url}: ${(e as Error).message}`);
      await sleep(attempt * 4000);
    }
  }
}
const save = (file: string, data: string | Buffer) => { writeFileSync(`${file}.tmp`, data); renameSync(`${file}.tmp`, file); };
const fresh = (file: string, age: number) => existsSync(file) && Date.now() - statSync(file).mtimeMs < age;
async function cached(file: string, url: string, age: number): Promise<string> {
  if (fresh(file, age)) return gunzipSync(readFileSync(file)).toString();
  const body = await get(url).catch((e: Error) => { if (!existsSync(file)) throw e; console.log(`Warning: ${e.message}, so the saved copy is used`); });
  if (!body && existsSync(file)) return gunzipSync(readFileSync(file)).toString();
  if (!body) throw new Error(`${url}: not found`);
  save(file, gzipSync(body));
  return body.toString();
}
async function pool<T>(items: T[], size: number, run: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => { for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item); }));
}

/** One listed ETF. `filer` is what EDGAR knows it by: a fund series (S000…) or, for stand-alone trusts, a company number. */
export type Listed = { symbol: string; name: string; exchange: string; cik?: number; filer?: string; trust?: boolean };

const EXCHANGES: Record<string, string> = { A: "NYSE American", F: "NYSE Texas", N: "NYSE", P: "NYSE Arca", Z: "Cboe BZX", V: "IEX", Q: "Nasdaq" };
// Asked for first, so the largest funds are ready early.
const BIG = [/^vanguard/i, /^ishares/i, /spdr|^state street/i, /^invesco/i, /^schwab/i, /^jpmorgan|^dimensional|^first trust|^proshares|^vaneck|^wisdomtree|^global x|^fidelity|^capital group|^ark |^avantis|^pacer|^pimco|^janus/i];

async function list(): Promise<Listed[]> {
  const rows: Listed[] = [];
  for (const file of ["nasdaqlisted", "otherlisted"]) {
    const [head, ...lines] = (await cached(`${RAW}/${file}.txt.gz`, `https://www.nasdaqtrader.com/dynamic/SymDir/${file}.txt`, MAX_AGE)).split(/\r?\n/).map((l) => l.split("|"));
    const col = (n: string) => head.indexOf(n);
    for (const l of lines) {
      if (l[col("ETF")] !== "Y" || l[col("Test Issue")] !== "N") continue;
      rows.push({ symbol: l[0].replace(".", "-"), name: plainFundName(l[1]), exchange: file === "nasdaqlisted" ? "Nasdaq" : EXCHANGES[l[col("Exchange")]] ?? l[col("Exchange")] });
    }
  }
  const byTicker = new Map<string, [number, string]>(JSON.parse(await cached(`${RAW}/mf.json.gz`, "https://www.sec.gov/files/company_tickers_mf.json", WEEK)).data.map((r: any) => [r[3], [r[0], r[1]]]));
  const companies = new Map<string, number>(JSON.parse(await cached(`${RAW}/companies.json.gz`, "https://www.sec.gov/files/company_tickers_exchange.json", WEEK)).data.map((r: any) => [r[2], r[0]]));
  // The ticker file misses newer funds. The yearly list of fund series has most of them, by name.
  const year = new Date().getUTCFullYear(), series = (y: number) => cached(`${RAW}/series.xml.gz`, `https://www.sec.gov/files/investment/data/other/investment-company-series-class-information/investment-company-series-class-${y}-xml.xml`, 60 * 86400e3);
  // Early in a year its list isn't out yet.
  const all = await series(year).catch(() => series(year - 1));
  const byName = new Map<string, Map<string, number>>();
  for (const block of all.split("<company>").slice(1)) {
    const part = (k: string) => block.match(new RegExp(`<${k}>([^<]*)`))?.[1] ?? "";
    const series = part("series_id"), cik = Number(part("cik"));
    if (!series) continue;
    if (part("class_ticker") && !byTicker.has(part("class_ticker"))) byTicker.set(part("class_ticker"), [cik, series]);
    // Only names that say ETF: a mutual fund often has a sister ETF with almost the same name.
    for (const key of new Set([part("series_name"), part("class_name")].filter((n) => /\betfs?\b/i.test(n)).map(matchKey))) if (key.length > 5) byName.set(key, (byName.get(key) ?? new Map()).set(series, cik));
  }
  for (const r of rows) {
    const named = /\betfs?\b/i.test(r.name) ? byName.get(matchKey(r.name)) : undefined, hit = byTicker.get(r.symbol);
    if (hit) [r.cik, r.filer] = hit;
    else if (companies.has(r.symbol)) { r.cik = companies.get(r.symbol)!; r.filer = String(r.cik).padStart(10, "0"); r.trust = true; }
    // Two series with the same name can't be told apart, so leave those out.
    else if (named?.size === 1) [[r.filer, r.cik]] = named;
  }
  // The exchange's list calls a fund just "ETF" now and then.
  const official = new Map<string, string>();
  for (const [, id, name] of all.matchAll(/<series_id>([^<]*)<\/series_id>\s*<series_name>([^<]*)/g)) official.set(id, name);
  for (const r of rows) if (/^(etf|fund|etn)?$/i.test(r.name) && r.filer && official.get(r.filer)) r.name = plainFundName(official.get(r.filer)!.replaceAll("&amp;", "&"));
  const rank = (r: Listed) => { const i = BIG.findIndex((b) => b.test(r.name)); return (i < 0 ? BIG.length : i) + (/\b(2x|3x|ultra|bull|bear|buffer)\b/i.test(r.name) ? 10 : 0); };
  rows.sort((a, b) => rank(a) - rank(b) || a.symbol.localeCompare(b.symbol));
  save(`${RAW}/list.json`, JSON.stringify(rows));
  return rows;
}

/** Which N-PORT report is the newest public one, then the report itself, kept in a small form. */
async function holdings(r: Listed) {
  const file = `${RAW}/feed/${r.filer}.json`;
  if (!fresh(file, MAX_AGE)) {
    const xml = (await get(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${r.filer}&type=NPORT-P&count=10&output=atom`))?.toString() ?? "";
    const found = [...xml.matchAll(/<accession-number>([^<]+)[\s\S]*?<filing-date>([^<]+)[\s\S]*?<filing-href>([^<]+)[\s\S]*?<filing-type>([^<]+)/g)].map(([, accn, filed, href, type]) => ({ accn, filed, type, cik: Number(href.match(/data\/(\d+)\//)?.[1]) }));
    // Newest first. A correction (NPORT-P/A) can be for an older period, so also keep the report before it.
    const first = found.findIndex((f) => !f.type.endsWith("/A"));
    save(file, JSON.stringify(found.slice(0, first < 0 ? 1 : Math.min(first, 3) + 1)));
  }
  for (const f of JSON.parse(readFileSync(file, "utf8"))) {
    const report = `${RAW}/nport/${f.accn}.json.gz`;
    if (existsSync(report)) continue; // a filed report never changes
    const xml = await get(`https://www.sec.gov/Archives/edgar/data/${f.cik || r.cik}/${f.accn.replaceAll("-", "")}/primary_doc.xml`);
    if (xml) save(report, gzipSync(JSON.stringify(parseReport(xml.toString()))));
  }
}

/** Net assets of trusts that report like companies (gold, bitcoin, oil). */
async function trustAssets(r: Listed) {
  const file = `${RAW}/trust/${r.cik}-net.json`;
  if (fresh(file, WEEK)) return;
  const body = await get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(r.cik).padStart(10, "0")}.json`);
  const facts = body && JSON.parse(body.toString()).facts?.["us-gaap"];
  // Trusts tag the same figure in different ways, so take the newest, and the best match when dates tie.
  let best: { value: number; date: string } | null = null;
  for (const name of ["AssetsNet", "StockholdersEquity", "FairValueNetAssetLiability", "Assets"]) for (const f of facts?.[name]?.units?.USD ?? []) if (f.val > 0 && (!best || f.end > best.date)) best = { value: f.val, date: f.end };
  save(file, JSON.stringify(best));
}

async function prices(r: Listed) {
  const file = `${RAW}/prices/${r.symbol}.json.gz`;
  // Not when the market has closed since.
  if (fresh(file, Math.min(MAX_AGE, Date.now() - pricesFinal(Date.now())))) return;
  const now = Math.floor(Date.now() / 1000);
  // Weekly rather than monthly: a one-year return then starts within days of a year ago, not weeks.
  const body = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${r.symbol}?interval=1wk&period1=${now - Math.round(5.1 * 31557600)}&period2=${now}&events=div%7Csplit%7CcapitalGains`);
  if (body) save(file, gzipSync(body));
}

// CUSIP to ticker, from the SEC's twice-monthly lists of undelivered shares, oldest first so newer tickers win.
async function cusips() {
  const file = `${RAW}/cusips.json.gz`;
  if (fresh(file, WEEK)) return;
  const page = (await get("https://www.sec.gov/data-research/sec-markets-data/fails-deliver-data"))?.toString() ?? "";
  const zips = [...new Set([...page.matchAll(/href="([^"]*cnsfails\d{6}[ab]\.zip)"/g)].map((m) => m[1]))].slice(0, 8).reverse();
  const map: Record<string, string> = {};
  for (const path of zips) {
    const zip = await get(new URL(path, "https://www.sec.gov").href);
    if (!zip) continue;
    // One file per archive. Sizes come from the directory at the end, as the front may leave them out.
    const dir = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2])), start = zip.readUInt32LE(dir + 42);
    const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28), raw = zip.subarray(from, from + zip.readUInt32LE(dir + 20));
    const text = (zip.readUInt16LE(dir + 10) ? inflateRawSync(raw, { maxOutputLength: 200e6 }) : raw).toString("latin1");
    for (const line of text.split("\n")) { const [, cusip, symbol] = line.split("|"); if (cusip?.length === 9 && symbol) map[cusip] = symbol.trim(); }
  }
  if (Object.keys(map).length) save(file, gzipSync(JSON.stringify(map)));
}

if (!process.argv.includes("--build")) {
  const etfs = await list(), problems: string[] = [];
  console.log(`${etfs.length} ETFs listed, ${etfs.filter((e) => e.filer).length} found at the SEC`);
  await cusips().catch((e: Error) => { if (!existsSync(`${RAW}/cusips.json.gz`)) throw e; console.log(`Warning: ${e.message}, so the saved list of share numbers is used`); });
  const run = (what: string, items: Listed[], size: number, job: (r: Listed) => Promise<void>) => {
    let done = 0;
    return pool(items, size, async (r) => {
      try { await job(r); } catch (e) { problems.push(`${r.symbol} ${what}: ${(e as Error).message}`); }
      if (++done % 200 === 0) console.log(`${new Date().toISOString().slice(11, 19)} ${what} ${done}/${items.length}`);
    });
  };
  await Promise.all([
    run("holdings", etfs.filter((e) => e.filer), 3, async (r) => {
      await holdings(r);
      if (r.trust && !/\bETNs?\b/.test(r.name) && JSON.parse(readFileSync(`${RAW}/feed/${r.filer}.json`, "utf8")).length === 0) await trustAssets(r);
    }),
    run("prices", etfs, 3, prices),
  ]);
  save(`${RAW}/problems.txt`, problems.join("\n"));
  console.log(problems.length ? `Problems (${problems.length}), first 20:\n${problems.slice(0, 20).join("\n")}` : "All downloaded");
  const priceless = etfs.filter((e) => !existsSync(`${RAW}/prices/${e.symbol}.json.gz`)).length;
  if (yahoo.off && priceless > etfs.length / 10) { console.log(`Warning: ${priceless} of ${etfs.length} ETFs have no prices at all, too many to go on`); process.exit(1); }
}
buildEtfs();
