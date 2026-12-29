// Decides whether a freshly built data/site may go live. If not, the site keeps its old data, so
// when in doubt this says no: a late update does less harm than wrong figures.
//   node pipeline/check.ts            exit code 0 when safe, 1 when not
//   node pipeline/check.ts --accept   the same, and when safe remember this data for the next comparison
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { METRIC, METRICS, SERIES } from "../shared/metrics.ts";
import type { Company, EtfEntry, IndexEntry, InsiderBuying, InvestorEntry, ScreenerData, Value } from "../shared/types.ts";

/** Set from the data of December 2026: 5,514 companies, 5,885 ETFs (5,264 with holdings), 42 investors, 3,077 insider purchases. */
export const LIMITS = {
  companies: 5000, etfs: 5300, etfsWithHoldings: 4700, stocksInEtfs: 3800, investors: 35, insiderDeals: 300,
  /** Largest drop since last time: in the counts above, in the important figures, and in all other figures (some follow the seasons). */
  drop: 0.02, importantDrop: 0.05, otherDrop: 0.2,
  /** Share of last time's companies that may be gone. */
  gone: 0.03,
  /** Holidays and long weekends can leave five days without a new price. */
  priceDays: 6,
  /** Share of companies that may change by more than 3 times in a week. Reverse splits do that to about 0.3%. */
  jumps: 0.01,
  /** Share of prices that may be exactly the same on a new day. On a normal day it is about 8%. */
  samePrices: 0.25,
  /** Share of companies whose own figures may disagree: 12 months that aren't the four quarters, cash above all assets, debt that differs
   *  between page and screener. Restated years and odd reports always leave some, so only a fault in the build gets this far. */
  ttmApart: 0.1, cashOver: 0.03, debtApart: 0.03,
  /** The host takes 20,000 files of 25 MiB each. `appFiles` leaves room for the pages themselves. */
  files: 19_500, appFiles: 100, fileBytes: 24e6, summaryBytes: 1e6,
};
export type Limits = typeof LIMITS;

// The figures people look at most, and the smallest share of companies that must have each (today's share less about a tenth).
const IMPORTANT: Record<string, number> = {
  price: 0.97, marketCap: 0.92, revenue: 0.75, netIncome: 0.87, pe: 0.42, ps: 0.72, freeCashFlow: 0.68, totalAssets: 0.92, sharesOutstanding: 0.92,
  dividendPerShare: 0.3, dividendYield: 0.29, dividendYearsPaid: 0.9, roe: 0.73, netMargin: 0.74, return1Y: 0.82, avgVolume: 0.95, "history epsDiluted": 0.75, "history revenue": 0.75,
};

// Outside these a figure can only be a mistake, whatever the company.
const POSSIBLE: Record<string, [low: number, high: number]> = {
  price: [1e-6, 1e6], marketCap: [1, 15e12], sharesOutstanding: [1, 1e12], revenue: [-1e11, 2e12], netIncome: [-5e11, 1e12], totalAssets: [0, 15e12],
  dividendPerShare: [0, 1e5], dividendYield: [0, 1], rsi14: [0, 100], avgVolume: [0, 1e11], staff: [0, 1e7],
};

// Billions of dollars, about a quarter to three or four times today's figures. `days` is the oldest its newest figures may be:
// quarterly reports leave at most about 160 days, a foreign company's yearly report about 485.
const KNOWN: Record<string, { cap: [number, number]; revenue: [number, number]; profit: [number, number]; days?: number }> = {
  AAPL: { cap: [1200, 14000], revenue: [200, 1500], profit: [40, 450] }, MSFT: { cap: [900, 12000], revenue: [120, 1200], profit: [40, 500] },
  NVDA: { cap: [800, 14000], revenue: [80, 1400], profit: [30, 900] }, GOOGL: { cap: [900, 13000], revenue: [150, 1600], profit: [40, 800] },
  AMZN: { cap: [700, 11000], revenue: [300, 2000], profit: [-20, 500] }, JPM: { cap: [200, 3000], revenue: [70, 700], profit: [10, 220] },
  "BRK-B": { cap: [300, 4500], revenue: [130, 1300], profit: [-60, 280] }, WMT: { cap: [250, 3500], revenue: [350, 1900], profit: [4, 80] },
  XOM: { cap: [150, 2300], revenue: [120, 1200], profit: [-35, 150] }, JNJ: { cap: [150, 2100], revenue: [35, 300], profit: [2, 80] },
  KO: { cap: [100, 1400], revenue: [18, 160], profit: [3, 50] }, PG: { cap: [100, 1400], revenue: [35, 280], profit: [4, 60] },
  HD: { cap: [80, 1300], revenue: [60, 550], profit: [4, 60] }, TSM: { cap: [400, 7500], revenue: [45, 550], profit: [15, 260], days: 500 },
};

/** What is remembered of the last accepted data. `companies`: price, revenue, market cap and end of the newest period, by ticker. */
export type Summary = { saved: string; priceDate: string; counts: Record<string, number>; metrics: Record<string, number>; companies: Record<string, [price: Value, revenue: Value, cap: Value, latest: string]> };
export type Result = { problems: string[]; notes: string[]; facts: string[]; summary: Summary | null };

const DAY = 86400e3;
const n = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 2 });
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const some = (list: string[]) => `${list.slice(0, 8).join(", ")}${list.length > 8 ? ` and ${n(list.length - 8)} more` : ""}`;
const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s));
// These are not valid JSON as bare words, but could slip in as text.
const BAD_TEXT = /[:[,]\s*"?(?:NaN|-?Infinity|undefined)"?\s*[,\]}]/;

export function check({ site = "data/site", last = "data/raw/last-good.json", now = new Date(), limits = {} }: { site?: string; last?: string; now?: Date; limits?: Partial<Limits> } = {}): Result {
  const max: Limits = { ...LIMITS, ...limits }, problems: string[] = [], notes: string[] = [], facts: string[] = [];
  const stop = (): Result => ({ problems, notes, facts, summary: null });

  /** Reads one file. Whatever is wrong with it goes into `bad`, so thousands of broken files make one line. */
  const read = <T>(file: string, bad: string[]): T | null => {
    let text: string;
    try { text = readFileSync(`${site}/${file}`, "utf8"); } catch { bad.push(`${file} (missing)`); return null; }
    if (!text.trim()) { bad.push(`${file} (empty)`); return null; }
    if (BAD_TEXT.test(text)) { bad.push(`${file} (has NaN, Infinity or undefined)`); return null; }
    try { return JSON.parse(text) as T; } catch { bad.push(`${file} (cut off or not valid JSON)`); return null; }
  };

  // 1. The files every page needs. Without them the rest can't be checked.
  const broken: string[] = [];
  const screener = read<ScreenerData>("screener.json", broken), index = read<IndexEntry[]>("index.json", broken), etfs = read<EtfEntry[]>("etfs.json", broken);
  const etfIndex = read<[string, string][]>("etfs-index.json", broken), byStock = read<Record<string, unknown>>("etfs-by-stock.json", broken);
  const investors = read<InvestorEntry[]>("investors.json", broken), buying = read<InsiderBuying>("insider-buying.json", broken);
  const history = SERIES.map((s) => ({ id: s.id as string, rows: read<Value[][]>(`history/${s.id}.json`, broken) }));
  if (broken.length) problems.push(`${broken.length} main files can't be used: ${some(broken)}`);
  if (!screener || !index || !etfs || !etfIndex || !byStock || !investors || !buying) return stop();
  if (![index, etfs, etfIndex, investors, buying.deals, screener.symbol].every(Array.isArray) || !screener.values) { problems.push("A main file has the wrong shape: a list is missing from it"); return stop(); }

  let old: Summary | null = null;
  if (existsSync(last)) {
    try { old = JSON.parse(readFileSync(last, "utf8")); } catch { /* reported below */ }
    if (!old?.counts || !old.metrics || !old.companies || !isDate(old.priceDate)) { problems.push(`${last} can't be read, so there is nothing to compare with`); old = null; }
  } else notes.push("No earlier data to compare with, so only the fixed limits were used");

  // 2. How many there are of everything.
  const counts: Record<string, number> = { companies: index.length, etfs: etfs.length, etfsWithHoldings: etfs.filter((e) => e.holdings).length, stocksInEtfs: Object.keys(byStock).length, investors: investors.length, insiderDeals: buying.deals.length };
  const LABEL: Record<string, string> = { companies: "companies", etfs: "ETFs", etfsWithHoldings: "ETFs with holdings", stocksInEtfs: "stocks held by ETFs", investors: "well-known investors", insiderDeals: "insider purchases" };
  for (const [k, count] of Object.entries(counts)) {
    const before = old?.counts[k], floor = max[k as keyof Limits];
    facts.push(`${n(count)} ${LABEL[k]}${before === undefined ? "" : ` (${n(before)} last time)`}`);
    if (count < floor) problems.push(`Only ${n(count)} ${LABEL[k]}; at least ${n(floor)} are expected`);
    // Insider purchases come and go with the season, so only the fixed limit applies to them.
    else if (before && k !== "insiderDeals" && count < before * (1 - max.drop) && before - count > 1) problems.push(`${n(count)} ${LABEL[k]}, down ${pct(1 - count / before)} from ${n(before)} last time; at most ${pct(max.drop)} is allowed`);
  }

  // 3. Lists that must line up. The screener and the history are read by position, so one row too few puts figures at the wrong company.
  const symbols = screener.symbol, total = symbols.length, uneven: string[] = [];
  if (total !== index.length || index.some((c, i) => c.symbol !== symbols[i])) problems.push(`The search list (${n(index.length)}) and the screener (${n(total)}) don't have the same companies in the same order`);
  if (new Set(symbols).size !== total) problems.push(`${n(total - new Set(symbols).size)} companies are in the screener twice`);
  for (const k of ["name", "sector", "industry", "country", "exchange", "updated", "results"] as const) if (screener[k]?.length !== total) uneven.push(k);
  for (const m of METRICS) if (screener.values[m.id]?.length !== total) uneven.push(m.id);
  for (const h of history) if (h.rows && h.rows.length !== total) uneven.push(`history ${h.id}`);
  if (uneven.length) problems.push(`${uneven.length} columns are missing or don't have one row per company: ${some(uneven)}`);
  if (etfIndex.length !== etfs.length || etfIndex.some((e, i) => e[0] !== etfs[i].symbol)) problems.push(`The ETF search list (${n(etfIndex.length)}) and the ETF table (${n(etfs.length)}) differ`);
  const unnamed = index.filter((c) => !c.symbol || !c.name).length;
  if (unnamed) problems.push(`${n(unnamed)} companies have no ticker or name`);

  // 4. Every page's own file.
  const badCompanies: string[] = [], badEtfs: string[] = [], badInvestors: string[] = [];
  const ttmApart: string[] = [], cashOver: string[] = [], debtApart: string[] = [];
  for (const [at, { symbol }] of index.entries()) {
    const c = read<Company>(`companies/${symbol}.json`, badCompanies);
    if (!c) continue;
    const tables = [c.annual, c.quarterly, c.ttm];
    if (c.symbol !== symbol || !c.name) badCompanies.push(`${symbol} (wrong or no name)`);
    else if (tables.some((t) => !Array.isArray(t?.labels) || !Array.isArray(t.ends) || !t.rows)) badCompanies.push(`${symbol} (no statements)`);
    // `bare` marks the companies that really have no figures yet, such as a new listing.
    else if (!c.bare && !(c.annual.labels.length && Object.keys(c.annual.rows).length)) badCompanies.push(`${symbol} (no yearly figures)`);
    else if (tables.some((t) => t.ends.length !== t.labels.length || Object.values(t.rows).some((r) => r.length !== t.labels.length))) badCompanies.push(`${symbol} (uneven statements)`);
    else {
      const { quarterly: q, ttm: t } = c, span = (Date.parse(q.ends.at(-1)!) - Date.parse(q.ends.at(-4)!)) / DAY, debt = screener.values.totalDebt?.[at], own = t.rows.totalDebt?.[0], rate = c.currency ? c.usdRate : 1;
      if (q.ends.at(-1) === t.ends[0] && span > 252 && span < 294 && ["revenue", "depreciation"].some((k) => {
        const four = q.rows[k]?.slice(-4) ?? [], sum = four.reduce<number>((a, b) => a + (b ?? 0), 0), year = t.rows[k]?.[0];
        return four.length === 4 && !four.includes(null) && year != null && Math.abs(sum - year) > 0.05 * Math.max(Math.abs(sum), Math.abs(year));
      })) ttmApart.push(symbol);
      if (tables.some((x) => x.rows.cashAndInvestments?.some((v, i) => (v ?? 0) > (x.rows.totalAssets?.[i] ?? Infinity) * 1.02))) cashOver.push(symbol);
      if (debt != null && own != null && rate && Math.abs(debt - own * rate) > 0.01 * Math.max(debt, own * rate)) debtApart.push(symbol);
    }
  }
  for (const [list, most, what] of [[ttmApart, max.ttmApart, "12-month figures that aren't the sum of their four quarters"], [cashOver, max.cashOver, "more cash than assets"], [debtApart, max.debtApart, "another debt on their page than in the screener"]] as const) {
    facts.push(`${n(list.length)} companies have ${what}`);
    if (list.length > most * total) problems.push(`${n(list.length)} companies have ${what} (${pct(list.length / total)}; at most ${pct(most)} is allowed): ${some(list)}`);
  }
  let priced = 0;
  for (const e of etfs) {
    const f = read<EtfEntry & { priced?: string; top?: unknown[] }>(`etfs/${e.symbol}.json`, badEtfs);
    if (!f) continue;
    if (f.symbol !== e.symbol || !f.name) badEtfs.push(`${e.symbol} (wrong or no name)`);
    else if (!Array.isArray(f.top) || (e.holdings && !f.top.length)) badEtfs.push(`${e.symbol} (holdings are missing)`);
    if (f.priced && isDate(screener.priceDate) && Date.parse(screener.priceDate) - Date.parse(f.priced) <= 10 * DAY) priced++;
  }
  for (const i of investors) {
    const f = read<{ holdings?: unknown[] }>(`investors/${i.id}.json`, badInvestors);
    if (f && !f.holdings?.length) badInvestors.push(`${i.id} (no holdings)`);
  }
  if (badCompanies.length) problems.push(`${n(badCompanies.length)} company files are broken: ${some(badCompanies)}`);
  if (badEtfs.length) problems.push(`${n(badEtfs.length)} ETF files are broken: ${some(badEtfs)}`);
  if (badInvestors.length) problems.push(`${n(badInvestors.length)} investor files are broken: ${some(badInvestors)}`);
  // ETF prices are dated on the page and may be refreshed less often, so old ones don't hold back everything else.
  if (etfs.length && priced < etfs.length * 0.9) notes.push(`Only ${n(priced)} of ${n(etfs.length)} ETF prices are from the 10 days before the price date`);

  // 5. How many companies have each figure, and figures that can't be true.
  const metrics: Record<string, number> = {}, col = (id: string): Value[] => screener.values[id] ?? [];
  for (const m of METRICS) {
    const values = col(m.id), wrong: string[] = [], [low, high] = POSSIBLE[m.id] ?? [-Infinity, Infinity];
    metrics[m.id] = 0;
    values.forEach((v, i) => {
      if (v === null) return;
      if (typeof v !== "number" || !Number.isFinite(v) || v < low || v > high) wrong.push(`${symbols[i]} ${v}`);
      else metrics[m.id]++;
    });
    if (wrong.length) problems.push(`${METRIC[m.id].name}: ${n(wrong.length)} impossible values: ${some(wrong)}`);
  }
  for (const h of history) if (h.rows) metrics[`history ${h.id}`] = h.rows.filter((r) => r?.some((v) => v !== null)).length;
  const label = (id: string) => METRIC[id]?.name ?? `Yearly ${id.replace("history ", "")}`;
  const fewer: string[] = [];
  for (const [id, count] of Object.entries(metrics)) {
    const floor = IMPORTANT[id], before = old?.metrics[id], drop = floor ? max.importantDrop : max.otherDrop;
    if (floor) facts.push(`${label(id)}: ${n(count)} companies${before === undefined ? "" : ` (${n(before)} last time)`}`);
    if (!count) problems.push(`${label(id)}: no company has a value`);
    else if (floor && count < total * floor) problems.push(`${label(id)}: only ${n(count)} of ${n(total)} companies have a value (${pct(count / total)}); at least ${pct(floor)} is expected`);
    // Below 100 a few companies more or less mean nothing.
    else if (before && before >= 100 && count < before * (1 - drop)) fewer.push(`${label(id)} ${n(before)} to ${n(count)} (${pct(1 - count / before)} fewer, limit ${pct(drop)})`);
  }
  if (fewer.length) problems.push(`${n(fewer.length)} figures are missing for many more companies than last time: ${some(fewer)}`);
  const badFunds = etfs.filter((e) => [e.price, e.assets].some((v) => v != null && !(Number.isFinite(v) && v > 0))).map((e) => e.symbol);
  if (badFunds.length) problems.push(`${n(badFunds.length)} ETFs have an impossible price or size: ${some(badFunds)}`);

  // 6. The day the prices are from.
  const { priceDate } = screener, today = now.toISOString().slice(0, 10);
  if (!isDate(priceDate)) { problems.push(`The price date is not a date: ${priceDate}`); return stop(); }
  const age = (Date.parse(today) - Date.parse(priceDate)) / DAY;
  facts.push(`Prices are from ${priceDate}${old ? ` (${old.priceDate} last time)` : ""}`);
  if (age < 0) problems.push(`The price date ${priceDate} is in the future (today is ${today})`);
  if (age > max.priceDays) problems.push(`Prices are from ${priceDate}, ${age} days ago; at most ${max.priceDays} days is allowed`);
  if (old && priceDate < old.priceDate) problems.push(`Prices are from ${priceDate}, earlier than last time (${old.priceDate})`);

  // 7. Companies everyone knows, where a wrong figure is easy to tell.
  const at = new Map(symbols.map((s, i) => [s, i])), companies: Summary["companies"] = {};
  symbols.forEach((s, i) => { companies[s] = [col("price")[i] ?? null, col("revenue")[i] ?? null, col("marketCap")[i] ?? null, screener.updated?.[i] ?? ""]; });
  for (const [s, k] of Object.entries(KNOWN)) {
    const i = at.get(s);
    if (i === undefined) { problems.push(`${s} is missing`); continue; }
    const within = (what: string, id: string, [low, high]: [number, number], unit: number, sign: string) => {
      const v = col(id)[i];
      if (v == null) problems.push(`${s} has no ${what}`);
      else if (v < low * unit || v > high * unit) problems.push(`${s}: ${what} of ${n(v / unit)}${sign} is not believable (expected ${n(low)} to ${n(high)}${sign})`);
    };
    within("price", "price", [5, 5000], 1, " dollars");
    within("market cap", "marketCap", k.cap, 1e9, " billion dollars");
    within("revenue", "revenue", k.revenue, 1e9, " billion dollars");
    within("profit", "netIncome", k.profit, 1e9, " billion dollars");
    const latest = screener.updated?.[i] ?? "", before = old?.companies[s]?.[3], days = k.days ?? 200;
    if (!isDate(latest)) problems.push(`${s} has no date for its newest figures`);
    else if (latest > today) problems.push(`${s}: the newest figures are for a period that ends in the future (${latest})`);
    else if (Date.parse(today) - Date.parse(latest) > days * DAY) problems.push(`${s}: the newest figures are for ${latest}, more than ${days} days ago`);
    if (before && latest < before) problems.push(`${s}: the newest figures went back from ${before} to ${latest || "nothing"}`);
  }

  // 8. Compared with last time, company by company.
  if (old) {
    const both = Object.keys(old.companies).filter((s) => companies[s]), gone = Object.keys(old.companies).filter((s) => !companies[s]);
    const allowed = (share: number, of: number) => Math.max(1, Math.floor(share * of));
    if (gone.length > allowed(max.gone, both.length + gone.length)) problems.push(`${n(gone.length)} companies from last time are gone (${pct(gone.length / (both.length + gone.length))}; at most ${pct(max.gone)} is allowed): ${some(gone)}`);

    // More time means more real jumps, so a longer gap allows more of them, up to three times as many.
    const days = (Date.parse(priceDate) - Date.parse(old.priceDate)) / DAY, jumps = max.jumps * Math.min(3, Math.max(1, days / 7));
    const jumped = (a: number, b: number) => a > b * 3 || b > a * 3;
    // Tiny revenue triples all the time, so it only counts from 10 million dollars.
    for (const [what, at, least] of [["price", 0, 0], ["revenue", 1, 1e7]] as const) {
      const pairs = both.map((s) => ({ s, a: old.companies[s][at], b: companies[s][at] })).filter((p): p is { s: string; a: number; b: number } => p.a !== null && p.b !== null && p.a > 0 && p.b > 0 && Math.max(p.a, p.b) >= least);
      const wild = pairs.filter((p) => jumped(p.a, p.b)).map((p) => `${p.s} ${n(p.a)} to ${n(p.b)}`);
      facts.push(`${n(wild.length)} of ${n(pairs.length)} companies changed ${what} by more than 3 times${wild.length ? `: ${some(wild)}` : ""}`);
      if (wild.length > allowed(jumps, pairs.length)) problems.push(`${n(wild.length)} of ${n(pairs.length)} companies changed ${what} by more than 3 times (${pct(wild.length / pairs.length)}; at most ${pct(jumps)} is allowed): ${some(wild)}`);
      if (what === "price" && pairs.length) {
        const ratios = pairs.map((p) => p.b / p.a).sort((a, b) => a - b), middle = ratios[ratios.length >> 1], same = pairs.filter((p) => p.a === p.b).length;
        if (middle < 0.7 || middle > 1.4) problems.push(`The typical price changed by ${pct(middle - 1)} since last time, which no normal market does`);
        // The date comes from one fund only, so it can be new while the companies' own prices were not downloaded.
        if (days > 0 && same > max.samePrices * pairs.length) problems.push(`${n(same)} of ${n(pairs.length)} prices (${pct(same / pairs.length)}) are exactly the same as on ${old.priceDate}, so they were probably not updated`);
      }
    }
    // The largest companies come first on the site. A split changes the price but not the value.
    const large = both.filter((s) => { const a = old.companies[s][2], b = companies[s][2]; return a && b && Math.max(a, b) >= 2e11 && jumped(a, b); }).map((s) => `${s} ${n(old.companies[s][2]! / 1e9)} to ${n(companies[s][2]! / 1e9)} billion`);
    if (large.length) problems.push(`Market cap of ${n(large.length)} very large companies changed by more than 3 times: ${some(large)}`);
    const added = symbols.filter((s) => !old.companies[s]), big = added.filter((s) => (companies[s][2] ?? 0) >= 2e11);
    const lost = gone.filter((s) => (old.companies[s][2] ?? 0) >= 2e11);
    if (lost.length) notes.push(`Gone since last time though worth over 200 billion dollars, so worth a look: ${some(lost)}`);
    if (big.length) notes.push(`New since last time and worth over 200 billion dollars, so worth a look: ${some(big)}`);
    facts.push(`${n(added.length)} companies are new, ${n(gone.length)} are gone${gone.length ? ` (${some(gone)})` : ""}`);
    const back = both.filter((s) => old.companies[s][3] && companies[s][3] < old.companies[s][3]);
    if (back.length > allowed(max.jumps, both.length)) problems.push(`The newest figures of ${n(back.length)} companies are for an earlier period than last time: ${some(back)}`);
  }

  // 9. What the host accepts.
  let files = 0;
  const heavy: string[] = [];
  for (const f of readdirSync(site, { recursive: true, withFileTypes: true })) if (f.isFile()) {
    const file = `${f.parentPath}/${f.name}`, { size } = statSync(file);
    files++;
    if (size > max.fileBytes) heavy.push(`${file} (${n(size / 1e6)} MB)`);
  }
  facts.push(`${n(files)} data files to publish, plus up to ${n(max.appFiles)} for the pages`);
  if (files + max.appFiles > max.files) problems.push(`${n(files)} data files plus ${n(max.appFiles)} for the pages is more than ${n(max.files)}; the host refuses more than 20,000`);
  if (heavy.length) problems.push(`${n(heavy.length)} files are over ${n(max.fileBytes / 1e6)} MB: ${some(heavy)}`);

  return { problems, notes, facts, summary: { saved: now.toISOString(), priceDate, counts, metrics, companies } };
}

/** Remembers this data for the next comparison, unless something is wrong with it. */
export function accept(r: Result, last = "data/raw/last-good.json", limits: Partial<Limits> = {}): boolean {
  if (r.problems.length || !r.summary) return false;
  const text = JSON.stringify(r.summary), most = limits.summaryBytes ?? LIMITS.summaryBytes;
  if (text.length > most) throw new Error(`The summary is ${n(text.length / 1e6)} MB, over ${n(most / 1e6)} MB`);
  mkdirSync(dirname(last), { recursive: true });
  writeFileSync(`${last}.tmp`, text);
  renameSync(`${last}.tmp`, last);
  return true;
}

export function markdown(r: Result): string {
  // Names from the data could hold characters that mean something in markdown or HTML.
  const list = (lines: string[]) => lines.map((l) => `- ${l.replace(/[<>|`*_[\]]/g, "\\$&")}`).join("\n");
  return [r.problems.length ? `### Data check: ${r.problems.length} problems, not published\n\n${list(r.problems)}` : "### Data check: safe to publish", r.notes.length ? `**Notes**\n\n${list(r.notes)}` : "", r.facts.length ? `<details><summary>Numbers</summary>\n\n${list(r.facts)}\n\n</details>` : ""].filter(Boolean).join("\n\n") + "\n\n";
}

// Compared by real path: through a linked folder the two differ, and a check that never ran would look like one that passed.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const started = Date.now();
  let r: Result;
  // Data too broken to walk through is a reason to say no, with a report like any other.
  try { r = check(); } catch (e) { r = { problems: [`The check could not finish: ${(e as Error).message}`], notes: [], facts: [], summary: null }; }
  const saved = process.argv.includes("--accept") && accept(r);
  for (const f of r.facts) console.log(f);
  for (const f of r.notes) console.log(`Note: ${f}`);
  if (r.problems.length) console.error(`\nNOT SAFE to publish, ${r.problems.length} problems:\n${r.problems.map((p) => `- ${p}`).join("\n")}\nIf you looked and the change is real, delete data/raw/last-good.json: the next run then uses only the fixed limits.`);
  else console.log(`\nSafe to publish${saved ? ", and remembered for next time" : ""}`);
  console.log(`Checked in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown(r));
  process.exitCode = r.problems.length ? 1 : 0;
}
