// Turns the raw downloads into the files the site reads: one per company, the screener table,
// yearly history for custom filters, and the search index.
// `node pipeline/build.ts AAPL,MSFT` prints those companies' metrics and writes nothing.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { METRIC, METRICS, SERIES } from "../shared/metrics.ts";
import type { IndexEntry, InsiderBuy, InsiderBuying, ScreenerData, Value } from "../shared/types.ts";
import { buildCompany, RAW, Skip, type Listed } from "./company.ts";
import { magicRanks } from "./metrics.ts";
import { readInvestors } from "./owners.ts";
import { lastClose, readGz, readPrices } from "./prices.ts";
import { mainTicker } from "./tickers.ts";

const OUT = "data/site", NEXT: string = workerData?.next ?? `data/next-${process.pid}`, OLD = `data/old-${process.pid}`, THREADS = Number(process.env.THREADS || 3);
type Row = { c: Pick<IndexEntry, "symbol" | "name" | "aliases" | "industry" | "years"> & { sector: string; country: string; exchange: string }; latest: string; values: Record<string, Value>; series: Record<string, Value[]>; notes: string[]; insiderBuys: InsiderBuy[]; results: string };
type Message = { row?: Row; skip?: { symbol: string; kind: string }; failed?: { symbol: string; why: string } };

const digits = (n: number) => (v: Value | undefined): Value => (v == null || !Number.isFinite(v) ? null : Number(v.toPrecision(n)));
const short = digits(4), exact = digits(6);

function universe(): { list: Listed[]; noShare: string[] } {
  const read = (f: string): Listed[] => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : []);
  const all = new Map<number, Listed>();
  for (const c of [...read(`${RAW}/universe.json`), ...read(process.env.UNIVERSE_BACKUP ?? `${RAW}/universe500.json`)]) if (!all.has(c.cik)) all.set(c.cik, c);
  const seen = new Set<string>(), noShare: string[] = [], list: Listed[] = [];
  for (const c of all.values()) {
    const listed = [c.symbol, ...c.aliases], symbol = mainTicker(listed);
    if (!symbol) noShare.push(c.symbol);
    else if (!seen.has(symbol)) { seen.add(symbol); list.push({ ...c, symbol, aliases: listed.filter((s) => s !== symbol) }); }
  }
  return { list, noShare };
}

async function run(list: Listed[], today: string, send: (m: Message) => void) {
  const market = readPrices(RAW, "SPY").monthly;
  for (const c of list) {
    try {
      const { company: x, latest, values, series, notes, insiderBuys } = await buildCompany(c, market, today);
      writeFileSync(`${NEXT}/companies/${x.symbol}.json`, JSON.stringify(x));
      send({ row: { c: { symbol: x.symbol, name: x.name, aliases: x.aliases, industry: x.industry, years: x.annual.labels.length, sector: x.sector!, country: x.country!, exchange: x.exchange }, latest, values, series, notes, insiderBuys, results: x.results?.join(" ") ?? "" } });
    } catch (e) {
      send(e instanceof Skip ? { skip: { symbol: c.symbol, kind: e.message } } : { failed: { symbol: c.symbol, why: (e as Error).message.slice(0, 120) } });
    }
  }
}

async function main() {
  const started = Date.now(), { list, noShare } = universe(), spy = readPrices(RAW, "SPY");
  const file = `${RAW}/daily/SPY.json.gz`, today = (existsSync(file) ? lastClose(readGz(file)) : null) ?? new Date().toISOString().slice(0, 10);
  const only = process.argv[2]?.split(",");
  if (only) {
    for (const c of list.filter((x) => only.includes(x.symbol))) {
      const r = await buildCompany(c, spy.monthly, today);
      console.log(c.symbol, r.latest, r.notes, JSON.stringify(Object.fromEntries(METRICS.map((m) => [m.id, short(r.values[m.id])]))));
      for (const s of SERIES) console.log(" ", s.id, JSON.stringify((r.series[s.id] ?? []).map(short)));
    }
    return;
  }
  rmSync(NEXT, { recursive: true, force: true });
  mkdirSync(`${NEXT}/companies`, { recursive: true });
  mkdirSync(`${NEXT}/history`, { recursive: true });

  const rows: Row[] = [], problems = new Map<string, string[]>();
  const note = (kind: string, symbol: string) => problems.set(kind, [...(problems.get(kind) ?? []), symbol]);
  for (const s of noShare) note("left out: only preferred shares or notes are listed", s);
  await Promise.all(Array.from({ length: THREADS }, (_, n) => new Promise<void>((done, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { list: list.filter((_, i) => i % THREADS === n), today, next: NEXT }, resourceLimits: { maxOldGenerationSizeMb: 900 } });
    w.on("message", (m: Message) => {
      if (m.row) { rows.push(m.row); for (const k of m.row.notes) note(k, m.row.c.symbol); }
      if (m.skip) note(`left out: ${m.skip.kind}`, m.skip.symbol);
      if (m.failed) note(`left out: error ${m.failed.why}`, m.failed.symbol);
    });
    w.on("error", fail);
    w.on("exit", (code) => (code ? fail(new Error(`worker stopped with ${code}`)) : done()));
  })));

  // Largest first; companies without a market value follow, by revenue.
  const size = (r: Row, k: string) => r.values[k] ?? -1;
  rows.sort((a, b) => size(b, "marketCap") - size(a, "marketCap") || size(b, "revenue") - size(a, "revenue") || a.c.symbol.localeCompare(b.c.symbol));
  magicRanks(rows.map(({ values: v, c }) => ({ cap: v.marketCap ?? null, ev: v.enterpriseValue ?? null, income: v.ebit ?? null, roic: v.roic ?? null, sector: c.sector }))).forEach((rank, i) => { rows[i].values.magicRank = rank; });

  const col = (f: (r: Row) => string) => rows.map(f);
  const screener: ScreenerData = {
    asOf: new Date().toISOString(), priceDate: today, symbol: col((r) => r.c.symbol), name: col((r) => r.c.name), sector: col((r) => r.c.sector), industry: col((r) => r.c.industry),
    country: col((r) => r.c.country), exchange: col((r) => r.c.exchange), updated: col((r) => r.latest), results: col((r) => r.results),
    values: Object.fromEntries(METRICS.map((m) => [m.id, rows.map((r) => (METRIC[m.id].kind === "price" ? exact : short)(r.values[m.id]))])),
  };
  writeFileSync(`${NEXT}/screener.json`, JSON.stringify(screener));
  for (const s of SERIES) writeFileSync(`${NEXT}/history/${s.id}.json`, JSON.stringify(rows.map((r) => (r.series[s.id] ?? []).map(short))));
  const index: IndexEntry[] = rows.map(({ c: { exchange, ...c } }) => ({ ...c, kind: "stock" }));
  writeFileSync(`${NEXT}/index.json`, JSON.stringify(index));

  // The well-known investors, each with a page of its own.
  const investors = readInvestors(), named = new Map(rows.flatMap(({ c }) => [c.symbol, ...c.aliases].map((s) => [s, c.name] as const)));
  for (const i of investors) for (const h of [...i.holdings, ...i.sold]) h.name = named.get(h.symbol) ?? h.name;
  mkdirSync(`${NEXT}/investors`, { recursive: true });
  for (const i of investors) writeFileSync(`${NEXT}/investors/${i.id}.json`, JSON.stringify(i));
  writeFileSync(`${NEXT}/investors.json`, JSON.stringify(investors.map(({ holdings, sold, history, counts, ...i }) => ({ ...i, top: holdings.slice(0, 5).map(({ symbol, name, weight }) => ({ symbol, name, weight })) }))));

  const buying: InsiderBuying = { asOf: today, deals: rows.flatMap((r) => r.insiderBuys.map((d) => ({ ...d, symbol: r.c.symbol, company: r.c.name }))).sort((a, b) => b.date.localeCompare(a.date) || b.value - a.value) };
  writeFileSync(`${NEXT}/insider-buying.json`, JSON.stringify(buying));

  // Swap in one rename each, so the site never sees a half-written folder. ETF files stay put.
  if (!rows.length) throw new Error("Nothing was built, so the current files were kept");
  rmSync(OLD, { recursive: true, force: true });
  mkdirSync(OLD, { recursive: true });
  mkdirSync(OUT, { recursive: true });
  for (const part of ["companies", "history", "investors", "investors.json", "insider-buying.json", "screener.json", "index.json"]) {
    if (existsSync(`${OUT}/${part}`)) renameSync(`${OUT}/${part}`, `${OLD}/${part}`);
    renameSync(`${NEXT}/${part}`, `${OUT}/${part}`);
  }
  rmSync(OLD, { recursive: true, force: true });
  rmSync(NEXT, { recursive: true, force: true });

  console.log(`${rows.length} of ${list.length} companies built in ${Math.round((Date.now() - started) / 1000)}s, prices to ${today}, screener.json ${(statSync(`${OUT}/screener.json`).size / 1e6).toFixed(1)} MB`);
  for (const [kind, symbols] of [...problems].sort((a, b) => b[1].length - a[1].length)) console.log(`${kind}: ${symbols.length} (${symbols.slice(0, 12).join(", ")}${symbols.length > 12 ? ", ..." : ""})`);
}

if (isMainThread) await main();
else await run(workerData.list, workerData.today, (m) => parentPort!.postMessage(m));
