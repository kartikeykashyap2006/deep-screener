// Who owns each company: the shares that big investors report to the SEC every quarter (form 13F), since 2013.
// `node --env-file=.env pipeline/owners.ts` downloads what is new and boils it down to one small file per company.
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Investor, Owners, Value } from "../shared/types.ts";
import { companyName, tidyName } from "./names.ts";
import { readPrices } from "./prices.ts";
import type { Split } from "./statements.ts";
import { askSec } from "./update.ts";

const DIR = "data/raw/owners", PAGE = "https://www.sec.gov/data-research/sec-markets-data/form-13f-data-sets";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Holdings as [manager's CIK, shares, value] for each share, by its CUSIP number. */
export type Quarter = { period: string; names: Record<string, string>; held: Record<string, [number, number, number][]> };

/** The end of the quarter that a file is mostly about: reports are due 45 days after it. */
export function periodOf(file: string): string {
  const old = file.match(/(\d{4})q(\d)_/), now = file.match(/-(\d{2})([a-z]{3})(\d{4})_/);
  const [year, month] = old ? [Number(old[1]), Number(old[2]) * 3 - 3] : [Number(now![3]), MONTHS.indexOf(now![2]) - 1];
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

const isoOf = (sec: string) => { const [d, m, y] = sec.split("-"); return `${y}-${String(MONTHS.indexOf(m?.toLowerCase()) + 1).padStart(2, "0")}-${d}`; };
type Filing = { accn: string; cik: number; filed: string; adds: boolean; name: string };
/** Each investor's reports for the quarter that still count: the latest full one, and later ones that only add to it. */
export function inForce(filings: Filing[]): Map<string, Filing> {
  const by = new Map<number, Filing[]>(), out = new Map<string, Filing>();
  for (const f of filings) by.set(f.cik, [...(by.get(f.cik) ?? []), f]);
  for (const list of by.values()) {
    list.sort((a, b) => a.filed.localeCompare(b.filed) || a.accn.localeCompare(b.accn));
    const full = list.findLast((f) => !f.adds);
    for (const f of list) if (f === full || (f.adds && (!full || f.filed >= full.filed))) out.set(f.accn, f);
  }
  return out;
}

type Row = [cik: number, shares: number, value: number, adds?: boolean];
/** Adds up each investor's lines for one share, leaving out lines whose share count can't be right for their value. */
export function tally(rows: Row[]): [number, number, number][] {
  const prices = rows.filter((r) => r[1] > 0 && r[2] > 0).map((r) => r[2] / r[1]).sort((a, b) => a - b), usual = prices[prices.length >> 1];
  if (!usual) return [];
  // An amendment said to add holdings sometimes repeats the first report. The same count twice is one holding.
  const first = new Map<number, number>(), more = new Map<number, number>();
  for (const [cik, n, , adds] of rows) { const m = adds ? more : first; m.set(cik, (m.get(cik) ?? 0) + n); }
  const sums = new Map<number, [number, number, number]>();
  for (const [cik, shares, value, adds] of rows) {
    if (adds && first.get(cik) === more.get(cik)) continue;
    // Some report the value in thousands, others in dollars. Either way the share count is sound.
    const off = value / shares / usual, near = (x: number) => off > x / 3 && off < x * 3;
    if (!(shares > 0) || !(near(1) || near(1000) || near(0.001) || (rows.length < 4 && value === 0))) continue;
    const s = sums.get(cik) ?? sums.set(cik, [cik, 0, 0]).get(cik)!;
    s[1] += shares; s[2] += near(1000) ? value / 1000 : near(0.001) ? value * 1000 : value;
  }
  return [...sums.values()].sort((a, b) => b[1] - a[1]);
}

/** Runs over a table inside a zip file, line by line, without unpacking it to disk. */
async function eachLine(zip: string, table: string, use: (cells: string[], at: Record<string, number>) => void) {
  const inside = await new Promise<string>((ok) => { let s = ""; const p = spawn("unzip", ["-Z1", zip]); p.stdout.on("data", (d) => (s += d)); p.on("close", () => ok(s)); });
  const name = inside.split("\n").find((n) => n.endsWith(`${table}.tsv`));
  if (!name) throw new Error(`${zip} has no ${table}`);
  const p = spawn("unzip", ["-p", zip, name]);
  p.stdout.setEncoding("latin1");
  let rest = "", at: Record<string, number> | undefined;
  for await (const chunk of p.stdout) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      const cells = line.replace(/\r$/, "").split("\t");
      if (at) use(cells, at); else at = Object.fromEntries(cells.map((c, i) => [c, i]));
    }
  }
}

async function readQuarter(zip: string, period: string, known: Set<string>): Promise<Quarter> {
  const cover = new Map<string, { name: string; adds: boolean }>(), filings: Filing[] = [];
  await eachLine(zip, "COVERPAGE", (c, at) => { cover.set(c[at.ACCESSION_NUMBER], { name: c[at.FILINGMANAGER_NAME], adds: /NEW/i.test(c[at.AMENDMENTTYPE] ?? "") }); });
  await eachLine(zip, "SUBMISSION", (c, at) => {
    const accn = c[at.ACCESSION_NUMBER], about = cover.get(accn);
    if (about && c[at.SUBMISSIONTYPE].startsWith("13F-HR") && isoOf(c[at.PERIODOFREPORT]) === period) filings.push({ accn, cik: Number(c[at.CIK]), filed: isoOf(c[at.FILING_DATE]), ...about });
  });
  const use = inForce(filings), rows = new Map<string, Row[]>();
  await eachLine(zip, "INFOTABLE", (c, at) => {
    const from = use.get(c[at.ACCESSION_NUMBER]);
    if (!from || c[at.PUTCALL] || c[at.SSHPRNAMTTYPE] !== "SH") return;
    const cusip = c[at.CUSIP].toUpperCase().padStart(9, "0");
    if (!known.has(cusip)) return;
    const row: Row = [from.cik, Number(c[at.SSHPRNAMT]), Number(c[at.VALUE]), from.adds], list = rows.get(cusip);
    if (list) list.push(row); else rows.set(cusip, [row]);
  });
  const names: Record<string, string> = {};
  for (const f of use.values()) names[f.cik] = f.name;
  return { period, names, held: Object.fromEntries([...rows].map(([cusip, list]) => [cusip, tally(list)])) };
}

const gz = (f: string) => JSON.parse(gunzipSync(readFileSync(f)).toString());
/** Every quarter of the last two years and a bit, and before that the end of each year. */
export const wanted = (periods: string[]) => periods.filter((p, i) => i < 10 || p.endsWith("12-31"));

const FAILS = "https://www.sec.gov/data-research/sec-markets-data/fails-deliver-data", CUSIPS = `${DIR}/cusips.gz`;
const nameStart = (name: string) => name.toUpperCase().replace(/^THE /, "").replace(/[^A-Z0-9]/g, "").slice(0, 5);
/** CUSIP numbers by ticker, from the SEC's lists of undelivered shares, newest first. A company that moves its legal home gets a new number,
 *  so older lists fill in the old one, but only when the name still matches: tickers get handed on to other companies. */
export function mapCusips(lists: string[]): Record<string, string> {
  const map: Record<string, string> = {}, now = new Map<string, string>(), ended: [cusip: string, symbol: string, name: string][] = [];
  for (const [i, text] of lists.entries()) for (const line of text.split("\n")) {
    const [, cusip, symbol, , name] = line.split("|");
    if (cusip?.length !== 9 || !symbol || cusip in map) continue;
    // The old number of a share that got a new one is listed as XOMXXXX.
    if (/.XXXX$/.test(symbol)) { ended.push([cusip, symbol.slice(0, -4), nameStart(name ?? "")]); continue; }
    const known = now.get(symbol), start = nameStart(name ?? "");
    if (i > 7 && known && known !== start) continue;
    if (!known) now.set(symbol, start);
    map[cusip] = symbol.trim();
  }
  for (const [cusip, symbol, start] of ended) if (!(cusip in map) && now.get(symbol) === start) map[cusip] = symbol;
  return map;
}
async function cusips(): Promise<Record<string, string>> {
  const page = await (await askSec(FAILS)).text(), all = [...new Set([...page.matchAll(/href="([^"]*cnsfails(\d{6})[ab]\.zip)"/g)].map((m) => m[1]))];
  // The newest eight, then one every six months back to 2013.
  const files = [...all.slice(0, 8), ...all.slice(8).filter((f) => { const m = f.match(/cnsfails(20\d\d)(01|07)a\.zip/); return m && Number(m[1]) >= 2013; })], texts: string[] = [];
  for (const f of files) {
    const zip = `${DIR}/fails.zip`, res = await askSec(new URL(f, "https://www.sec.gov").href);
    if (!res.ok) continue;
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    texts.push(await new Promise<string>((ok) => { let s = ""; const p = spawn("unzip", ["-p", zip]); p.stdout.setEncoding("latin1"); p.stdout.on("data", (d) => (s += d)); p.on("close", () => ok(s)); }));
    rmSync(zip);
  }
  const map = mapCusips(texts);
  if (Object.keys(map).length < 5000) throw new Error("The SEC's list of share numbers couldn't be read");
  writeFileSync(CUSIPS, gzipSync(JSON.stringify(map)));
  console.log(`${Object.keys(map).length} share numbers from ${texts.length} lists`);
  return map;
}

async function download() {
  if (!process.env.SEC_CONTACT) throw new Error("Set SEC_CONTACT in .env (see .env.example)");
  mkdirSync(DIR, { recursive: true });
  // Left over from a run that was cut off: a hundred megabytes each.
  for (const f of readdirSync(DIR)) if (/\.(zip|part)$/.test(f)) rmSync(`${DIR}/${f}`);
  const page = await (await askSec(PAGE)).text();
  const files = new Map([...page.matchAll(/href="([^"]+_form13f\.zip)"/g)].map((m) => [periodOf(m[1].split("/").at(-1)!), new URL(m[1], "https://www.sec.gov").href]));
  if (!files.size) throw new Error("The SEC's list of investor holdings couldn't be read");
  const known = new Set(Object.keys(await cusips())), periods = wanted([...files.keys()].sort().reverse());
  for (const period of periods) {
    const out = `${DIR}/${period}.json.gz`, zip = `${DIR}/${period}.zip`;
    if (existsSync(out)) continue;
    const res = await askSec(files.get(period)!, 600_000);
    if (!res.ok || !res.body) { console.log(`${period}: SEC answered ${res.status}`); continue; }
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(zip));
    const q = await readQuarter(zip, period, known);
    writeFileSync(`${out}.part`, gzipSync(JSON.stringify(q))); renameSync(`${out}.part`, out); rmSync(zip);
    console.log(period, `${Object.keys(q.names).length} investors, ${Object.keys(q.held).length} shares`);
  }
}


// ---- From every holding to what the site shows

/** Investors people know, with every number they have reported under. */
export const KNOWN: { id: string; name: string; line: string; ciks: number[] }[] = [
  ["Berkshire Hathaway", "The company Warren Buffett built", 1067983], ["Pershing Square", "Bill Ackman", 2026053, 1336528], ["Baupost Group", "Seth Klarman", 1061768], ["Appaloosa", "David Tepper", 1656456, 1006438],
  ["Duquesne Family Office", "Stanley Druckenmiller", 1536411], ["Third Point", "Daniel Loeb", 1040273], ["Icahn", "Carl Icahn", 921669], ["TCI Fund Management", "Chris Hohn", 1647251], ["Himalaya Capital", "Li Lu", 1709323],
  ["Tiger Global", "Chase Coleman", 1167483], ["Coatue", "Philippe Laffont", 1135730], ["Viking Global", "Andreas Halvorsen", 1103804], ["Lone Pine Capital", "Founded by Stephen Mandel", 1061165], ["Soros Fund Management", "George Soros's family fund", 1029160],
  ["Elliott Investment Management", "Paul Singer", 1791786, 1048445], ["Trian Fund Management", "Nelson Peltz", 1345471], ["Starboard Value", "Jeff Smith", 1517137], ["ValueAct", "Works with the companies it owns", 1418814], ["Glenview Capital", "Larry Robbins", 1138995],
  ["Bridgewater Associates", "Founded by Ray Dalio", 1350694], ["Renaissance Technologies", "Founded by Jim Simons, trades by computer", 1037389], ["Two Sigma", "Trades by computer", 1179392], ["D. E. Shaw", "Trades by computer", 1009207], ["Citadel", "Ken Griffin", 1423053],
  ["Millennium Management", "Israel Englander", 1273087], ["Point72", "Steve Cohen", 1603466], ["AQR", "Cliff Asness", 1167557], ["ARK Invest", "Cathie Wood", 1697748], ["Baillie Gifford", "Long-term growth, from Edinburgh", 1088875], ["Fundsmith", "Terry Smith", 1569205],
  ["Polen Capital", "A few large growth companies", 1034524], ["Akre Capital", "Founded by Chuck Akre", 1112520], ["Dodge & Cox", "Value investor since 1930", 200217], ["First Eagle", "Value investor", 1325447], ["Ruane, Cunniff & Goldfarb", "Runs the Sequoia Fund", 1720792, 728014],
  ["Markel", "An insurer with a large share portfolio", 1096343], ["Dalal Street", "Mohnish Pabrai", 1549575], ["Situational Awareness", "Leopold Aschenbrenner", 2045724], ["Gates Foundation Trust", "The foundation's own money", 1166559],
  ["Nvidia", "What the chip maker owns", 1045810], ["Alphabet", "What Google's owner holds", 1652044], ["Amazon", "What the company holds", 1018724],
].map(([name, line, ...ciks]) => ({ id: String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""), name: String(name), line: String(line), ciks: ciks as number[] }));
const BY_CIK = new Map(KNOWN.flatMap((k) => k.ciks.map((c) => [c, k] as const)));

/** One investor files under several names, or files under one that few would recognise. */
export function investorName(cik: number, filed: string): string {
  const known = BY_CIK.get(cik);
  if (known) return known.name;
  if (/^vanguard (?!personal|marketing|national)/i.test(filed)) return "Vanguard";
  if (/^blackrock/i.test(filed)) return "BlackRock";
  if (/^fmr llc/i.test(filed)) return "Fidelity (FMR)";
  if (/^(?:price t rowe|t\.? rowe price)/i.test(filed)) return "T. Rowe Price";
  if (/^state street corp/i.test(filed)) return "State Street";
  return tidyName(filed.trim()).replace(/,? (?:inc|llc|l\.?l\.?c|l\.?p|llp|ltd|plc|corp|n\.a)\.?$/i, "").replace(/,$/, "");
}

/** Norway's central bank lists its shares every other quarter only. In between, its last list stands in. */
const EVERY_OTHER = 1374170;
export function fillIn(q: Quarter, before: Quarter | undefined, splitsOf: (cusip: string) => Split[]) {
  if (!before || Date.parse(q.period) - Date.parse(before.period) > 100 * 864e5 || Object.values(q.held).some((l) => l.some((h) => h[0] === EVERY_OTHER))) return;
  for (const [cusip, list] of Object.entries(before.held)) {
    const h = list.find((x) => x[0] === EVERY_OTHER), now = q.held[cusip];
    if (!h || !now?.length) continue;
    const n = splitsOf(cusip).reduce((x, s) => (s.date > before.period && s.date <= q.period ? x * s.ratio : x), h[1]);
    now.push([EVERY_OTHER, n, (n * now[0][2]) / now[0][1]]);
    q.names[EVERY_OTHER] = before.names[EVERY_OTHER];
  }
}

/** Some small firms type a number of B shares next to the A share, which costs 1,500 times as much. It then seems to be nearly all they own. */
export function dropSlips(q: Quarter) {
  const books = new Map<number, number>();
  for (const list of Object.values(q.held)) for (const [cik, , value] of list) books.set(cik, (books.get(cik) ?? 0) + value);
  // Values were given in thousands before 2023.
  const unit = q.period < "2022-12-31" ? 1000 : 1;
  for (const [cusip, list] of Object.entries(q.held)) {
    const mid = list[list.length >> 1];
    if (mid && (mid[2] / mid[1]) * unit > 50_000) q.held[cusip] = list.filter(([cik, , value]) => value * unit < 5e8 || value < books.get(cik)! / 2);
  }
}

type Sum = [shares: number, value: number];
/** Everyone's holdings in one company: its CUSIPs under one ticker follow each other, its classes of shares add up. */
export function holdersOf(q: Quarter, classes: string[][]): Map<string, Sum> {
  const out = new Map<string, Sum>();
  let main = 0;
  for (const cusips of classes) {
    const list = cusips.map((c) => q.held[c] ?? []).sort((a, b) => b.length - a.length)[0] ?? [];
    const shares = list.reduce((s, h) => s + (h[2] > 0 ? h[1] : 0), 0), price = shares ? list.reduce((s, h) => s + h[2], 0) / shares : 0;
    if (!main) main = price;
    // One Berkshire A share is 1,500 B shares.
    const each = main && price && (price / main > 2 || price / main < 0.5) ? price / main : 1;
    for (const [cik, n, value] of list) {
      const name = investorName(cik, q.names[cik] ?? String(cik)), had = out.get(name);
      out.set(name, [(had?.[0] ?? 0) + n * each, (had?.[1] ?? 0) + value]);
    }
  }
  return out;
}

/** One quarter: totals, and every holder for the last two. */
type Count = { period: string; shares: number; investors: number; holders?: Map<string, Sum>; filers?: Set<string> };
export function ownersOf(quarters: Count[], splits: Split[]): Owners | undefined {
  // A quarter with hardly any investors before one with many is a share number we don't know, or a company just listed.
  const all = [...quarters].sort((a, b) => a.period.localeCompare(b.period)), thin = all.findLastIndex((q, i) => i < all.length - 1 && all[i + 1].investors > 60 && q.investors < all[i + 1].investors * 0.2);
  const list = all.slice(thin + 1), now = list.at(-1), before = list.at(-2)?.holders && list.at(-2);
  if (!now?.holders) return;
  const today = (n: number, period: string) => Math.round(splits.reduce((x, s) => (s.date > period ? x * s.ratio : x), n));
  // Null for investors that sent no report for the quarter before: nobody knows whether they are new to the company.
  const had = (name: string): Value => { const h = before?.holders!.get(name); return h ? today(h[0], before!.period) : before?.filers!.has(name) ? 0 : null; };
  let bought = 0, sold = 0, sum = 0, was = 0;
  if (before) {
    for (const [name, [n]] of now.holders) {
      const old = had(name), x = today(n, now.period);
      if (old === null) continue;
      sum += x; was += old;
      if (x > old * 1.001) bought++; else if (x < old * 0.999) sold++;
    }
    for (const [name, [n]] of before.holders!) if (!now.holders.has(name) && now.filers!.has(name)) { was += today(n, before.period); sold++; }
  }
  return {
    ends: list.map((q) => q.period), shares: list.map((q) => today(q.shares, q.period)), investors: list.map((q) => q.investors), ...(before && was && { moves: [bought, sold] as [number, number], change: sum / was - 1 }),
    top: [...now.holders].sort((a, b) => b[1][0] - a[1][0]).slice(0, 15).map(([name, [n]]) => { const id = KNOWN.find((k) => k.name === name)?.id; return { name, shares: today(n, now.period), before: had(name), ...(id && { id }) }; }),
  };
}

let saved: Record<string, Owners> | undefined;
/** What was boiled down for one company, if the reports have been downloaded. */
export const ownersFor = (cik: number): Owners | undefined => (saved ??= existsSync(`${DIR}/companies.gz`) ? gz(`${DIR}/companies.gz`) as Record<string, Owners> : {})[cik];
/** For the screener. `total` is every share of the company, counted as US-listed ones. */
export function ownerValues(o: Owners | undefined, total: Value): Record<"bigShare" | "bigCount" | "bigChange", Value> {
  const now = o?.shares.at(-1) ?? null, share = now && total ? now / total : null;
  return { bigShare: share !== null && share < 2 ? share : null, bigCount: o?.investors.at(-1) ?? null, bigChange: o?.change != null && o.change <= 20 ? o.change : null }; // from next to nothing, after a listing
}
export const readInvestors = (): Investor[] => (existsSync(`${DIR}/investors.gz`) ? gz(`${DIR}/investors.gz`) as Investor[] : []);

type Book = { quarter: string; value: number; count: number };
function build() {
  const cusips = gz(CUSIPS) as Record<string, string>, by = new Map<string, string[]>(), plain = (s: string) => s.replace(/[^A-Z0-9]/gi, "").toUpperCase();
  for (const [cusip, symbol] of Object.entries(cusips)) by.set(plain(symbol), [...(by.get(plain(symbol)) ?? []), cusip]);
  const list = JSON.parse(readFileSync("data/raw/universe.json", "utf8")) as { cik: number; symbol: string; aliases: string[]; name: string }[];
  const etfs = (existsSync("data/raw/etf/list.json") ? JSON.parse(readFileSync("data/raw/etf/list.json", "utf8")) : []) as { symbol: string; name: string }[];
  const splits = new Map(list.map((c) => [c.cik, readPrices("data/raw", c.symbol).splits] as const));
  const classes = list.map((c) => [c.symbol, ...c.aliases].map((s) => by.get(plain(s)) ?? []).filter((x) => x.length));
  const nameOf = new Map<string, [string, string]>([...etfs.map((e) => [plain(e.symbol), [e.symbol, e.name]] as const), ...list.flatMap((c) => [c.symbol, ...c.aliases].map((s) => [plain(s), [s, companyName(c.symbol, c.name)]] as const))].map(([k, [a, b]]) => [k, [a, b]]));
  const splitOf = new Map(list.flatMap((c) => [c.symbol, ...c.aliases].map((s) => [plain(s), splits.get(c.cik)!] as const)));
  const files = readdirSync(DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f)).sort();
  const quarters = list.map(() => [] as Count[]), books = new Map(KNOWN.map((k) => [k.id, [] as Book[]])), last: Map<string, Map<string, Sum>>[] = [];
  let previousQuarter: Quarter | undefined;
  files.forEach((f, at) => {
    const q = gz(`${DIR}/${f}`) as Quarter, fresh = at >= files.length - 2;
    dropSlips(q);
    fillIn(q, previousQuarter, (cusip) => splitOf.get(plain(cusips[cusip] ?? "")) ?? []);
    previousQuarter = q;
    const filers = fresh ? new Set<string>() : undefined;
    if (filers) for (const list of Object.values(q.held)) for (const [cik] of list) filers.add(investorName(cik, q.names[cik] ?? String(cik)));
    list.forEach((_, i) => {
      const holders = holdersOf(q, classes[i]);
      // Only the last two quarters need every name. Before that a total is enough.
      if (holders.size) quarters[i].push({ period: q.period, shares: [...holders.values()].reduce((s, h) => s + h[0], 0), investors: holders.size, ...(fresh && { holders, filers }) });
    });
    const held = new Map(KNOWN.map((k) => [k.id, new Map<string, Sum>()]));
    for (const [cusip, rows] of Object.entries(q.held)) for (const [cik, n, value] of rows) {
      const k = BY_CIK.get(cik);
      if (!k) continue;
      const own = held.get(k.id)!, symbol = plain(cusips[cusip]), had = own.get(symbol);
      own.set(symbol, [(had?.[0] ?? 0) + n, (had?.[1] ?? 0) + value]);
    }
    // Before 2023 values were reported in thousands.
    const unit = q.period < "2022-12-31" ? 1000 : 1;
    for (const [id, own] of held) if (own.size) books.get(id)!.push({ quarter: q.period, value: [...own.values()].reduce((s, h) => s + h[1], 0) * unit, count: own.size });
    if (fresh) last.push(held);
  });
  const owners = Object.fromEntries(list.flatMap((c, i) => { const o = ownersOf(quarters[i], splits.get(c.cik)!); return o ? [[c.cik, o]] : []; }));
  writeFileSync(`${DIR}/companies.gz`, gzipSync(JSON.stringify(owners)));

  const [old, now] = last, newest = files.at(-1)!.slice(0, 10), previous = files.at(-2)!.slice(0, 10), pages = KNOWN.flatMap((k) => {
    const own = now.get(k.id)!, had = old.get(k.id)!, book = books.get(k.id)!, total = [...own.values()].reduce((s, h) => s + h[1], 0);
    if (!own.size) return [];
    const then = (s: string, n: number) => Math.round((splitOf.get(s) ?? []).reduce((x, p) => (p.date > previous && p.date <= newest ? x * p.ratio : x), n));
    const row = (s: string) => { const [symbol, name] = nameOf.get(s) ?? [s, s], a = own.get(s), b = had.get(s); return { symbol, name, shares: a?.[0] ?? 0, value: a?.[1] ?? 0, weight: (a?.[1] ?? 0) / total, before: b ? then(s, b[0]) : 0, was: b?.[1] ?? 0 }; };
    const rows = [...own.keys()].map(row).sort((a, b) => b.value - a.value), gone = [...had.keys()].filter((s) => !own.has(s)).map(row).sort((a, b) => b.was - a.was);
    const counts = { new: rows.filter((h) => !h.before).length, more: rows.filter((h) => h.before && h.shares > h.before * 1.0005).length, less: rows.filter((h) => h.shares < h.before * 0.9995).length, gone: gone.length };
    return [{ id: k.id, name: k.name, line: k.line, quarter: newest, value: total, count: own.size, history: book, first: !had.size,
      holdings: rows.slice(0, 200), sold: gone.slice(0, 40), counts }];
  });
  writeFileSync(`${DIR}/investors.gz`, gzipSync(JSON.stringify(pages)));
  console.log(`Owners of ${Object.keys(owners).length} companies, ${pages.length} well-known investors, ${files.length} quarters to ${newest}`);
}
if (import.meta.main) { if (!process.argv.includes("--build")) await download(); build(); }
