// Turns the cached ETF downloads into the files the site reads: data/site/etfs.json (the list),
// etfs/SYM.json (one per fund), etfs-by-stock.json and etfs-index.json (for the search box).
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { EtfEntry, IndexEntry, Value } from "../shared/types.ts";
import { categoryOf, companyKey, issuerOf, type Mix } from "./etf-classify.ts";
import type { Holding, Report } from "./etf-nport.ts";
import type { EtfFile } from "./etf-types.ts";
import { tidyName } from "./names.ts";
import { mainTicker } from "./tickers.ts";

const RAW = "data/raw/etf", OUT = "data/site", KEEP = 100;
type Listed = { symbol: string; name: string; exchange: string; cik?: number; filer?: string; trust?: boolean };
const zipped = (file: string) => (existsSync(file) ? JSON.parse(gunzipSync(readFileSync(file)).toString()) : null);
const json = (file: string) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);
const save = (file: string, data: unknown) => { writeFileSync(`${file}.tmp`, JSON.stringify(data)); renameSync(`${file}.tmp`, file); };
const digits = (v: Value, n = 4): Value => (v == null || !Number.isFinite(v) ? null : Number(v.toPrecision(n)));
const places = (v: number, n = 5) => Number(v.toFixed(n));

const DERIVED = /^D(?!BT)|^OTH?$/; // swaps, futures, options and currency contracts
/** The SEC's codes in plain words. */
export function typeOf(h: Pick<Holding, "asset" | "issuer" | "kind">): string {
  if (h.kind) return "Contracts (swaps, futures, options)";
  switch (h.asset) {
    case "EC": return h.issuer === "RF" || h.issuer === "PF" ? "Other funds" : "Stocks";
    case "EP": return "Preferred shares";
    case "STIV": return "Cash and money market";
    case "RA": return "Cash and money market";
    case "LON": return "Loans";
    case "COMM": return "Commodities";
    case "SN": if (h.issuer !== "UST") return "Structured notes"; // falls through: some funds file inflation-linked Treasuries here
    case "DBT": return h.issuer === "UST" ? "US Treasuries" : h.issuer === "MUN" ? "Municipal bonds" : h.issuer === "USGA" || h.issuer === "USGSE" ? "US agency bonds" : h.issuer === "NUSS" ? "Foreign government bonds" : "Corporate bonds";
    case "RE": return "Property";
  }
  if (h.asset.startsWith("ABS")) return h.asset === "ABS-MBS" ? "Mortgage-backed bonds" : "Asset-backed bonds";
  if (DERIVED.test(h.asset)) return "Contracts (swaps, futures, options)";
  return h.issuer === "RF" || h.issuer === "PF" ? "Other funds" : "Other";
}
const BONDS = new Set(["US Treasuries", "Municipal bonds", "US agency bonds", "Foreign government bonds", "Corporate bonds", "Mortgage-backed bonds", "Asset-backed bonds", "Loans", "Structured notes"]);
const CONTRACTS = "Contracts (swaps, futures, options)", CASH = "Cash and money market";
const KINDS: Record<string, string> = { SWP: "swap", FUT: "future", OPT: "option", SWO: "option", WAR: "warrant", FWD: "currency contract" };

/** Finds the US ticker for a holding, only when it is certain: by security number first, then by exact company name. */
export function matcher(index: IndexEntry[], listed: [number, string, string, string][], etfs: Listed[], cusips: Record<string, string>, foreignForms: Set<string>, isins = new Map<string, string>()) {
  const main = new Map<string, string>(), byName = new Map<string, string | null>(), squeezed = new Map<string, string>();
  const groups = new Map<number, string[]>();
  for (const [cik, , symbol, exchange] of listed) if (["Nasdaq", "NYSE", "CBOE", "TXSE"].includes(exchange)) groups.set(cik, [...(groups.get(cik) ?? []), symbol]);
  for (const symbols of groups.values()) { const m = mainTicker(symbols); if (m) for (const s of symbols) main.set(s, m); }
  for (const c of index) {
    for (const s of [c.symbol, ...c.aliases]) main.set(s, c.symbol);
    const key = companyKey(c.name);
    if (key.length > 3) byName.set(key, byName.has(key) && byName.get(key) !== c.symbol ? null : c.symbol); // two companies, one name: neither
  }
  const funds = new Set(etfs.map((e) => e.symbol));
  for (const s of [...main.keys(), ...funds]) { const k = s.replace(/[^A-Z0-9]/g, ""); if (!squeezed.has(k) || k === s) squeezed.set(k, s); }
  const known = (s?: string) => (s ? squeezed.get(s.replace(/[^A-Z0-9]/g, "")) : undefined);
  const nameOf = new Map(index.map((c) => [c.symbol, c.name]));
  return {
    main: (s: string) => main.get(s) ?? s, isFund: (s: string) => funds.has(s), nameOf,
    find(h: Holding): string | undefined {
      if (h.kind || !["EC", "EP", "OTHER", "RE"].includes(h.asset)) return undefined;
      const cusip = h.cusip ?? (h.isin?.startsWith("US") || h.isin?.startsWith("CA") ? h.isin.slice(2, 11) : undefined);
      const names = [h.name, h.title ?? ""].map(companyKey), named = known(h.ticker);
      const alike = (s: string) => { const own = companyKey(nameOf.get(main.get(s) ?? s) ?? "").split(" ")[0]; return !!own && names.some((n) => n.split(" ")[0] === own); };
      // A few funds put a US company's number on a foreign one with the same ticker (Roper on Roche), so there the name has to agree too.
      const hit = known((cusip && cusips[cusip]) || (h.isin && isins.get(h.isin)));
      if (hit && (!h.isin || /^(US|CA)/.test(h.isin) || funds.has(hit) || alike(hit))) return hit;
      // A ticker alone may belong to a foreign exchange, so the name has to agree as well.
      if (named && (funds.has(named) || (nameOf.has(main.get(named) ?? "") && alike(named)))) if (!h.country || h.country === "US" || foreignForms.has(main.get(named) ?? "")) return named;
      if (h.asset !== "EC") return undefined;
      const same = names.map((n) => byName.get(n)).find(Boolean);
      return same && (h.country === "US" || foreignForms.has(same)) ? same : undefined;
    },
  };
}

type Prices = { price: Value; priced?: string; since?: string; return1Y: Value; return5Y: Value; dividendYield: Value; payoutsMissing?: boolean; payoutLate?: string };
/** Returns count distributions as reinvested. From weekly closes, so a start date can be a few days off. */
export function readPrices(raw: any, now: number): Prices {
  const none: Prices = { price: null, return1Y: null, return5Y: null, dividendYield: null }, r = raw?.chart?.result?.[0], m = r?.meta;
  if (!m?.regularMarketPrice || m.currency !== "USD") return none;
  const last = m.regularMarketTime as number, price = m.regularMarketPrice as number, first: number | undefined = m.firstTradeDate ?? r.timestamp?.[0];
  const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10), out: Prices = { ...none, price: digits(price, 6), priced: day(last), ...(first && { since: day(first) }) };
  if (now - last > 14 * 86400) return out; // no longer trading
  const adjusted: Value[] = r.indicators?.adjclose?.[0]?.adjclose ?? [], bars = (r.timestamp ?? []).map((t: number, i: number) => [t + 4.4 * 86400, adjusted[i]] as [number, Value]).filter((b: [number, Value]) => b[1]) as [number, number][];
  const end = bars.at(-1)?.[1];
  const back = (years: number) => {
    const at = last - years * 31557600;
    if (!end || !first || first > at + 5 * 86400) return null;
    const near = bars.reduce((a, b) => (Math.abs(b[0] - at) < Math.abs(a[0] - at) ? b : a));
    return Math.abs(near[0] - at) > 8 * 86400 ? null : (end / near[1]) ** (1 / years) - 1;
  };
  out.return1Y = digits(back(1)); out.return5Y = digits(back(5));
  if (first && first <= last - 360 * 86400) {
    const paid = (Object.values(r.events?.dividends ?? {}) as { amount: number; date: number }[]), newest = Math.max(...paid.map((d) => d.date));
    // A year back from the newest payment rather than from today: the latest one is often listed late,
    // and payment dates drift by a few days, so a year from today can miss one or count one twice.
    out.dividendYield = newest > last - 365 * 86400 ? digits(paid.filter((d) => d.date > newest - 355 * 86400).reduce((s, d) => s + d.amount, 0) / price) : 0;
    // It paid until a year or so ago: more likely that the price site misses the latest payouts than that they stopped.
    if (out.dividendYield === 0 && newest > last - 1000 * 86400 && paid.length > 1) { out.dividendYield = null; out.payoutsMissing = true; }
    // Paid at this time a year ago, but nothing is listed for it now: the price site is behind, and the returns lack that payout.
    const due = paid.map((d) => d.date + 365.25 * 86400).filter((t) => t > newest + 25 * 86400 && t < last - 3 * 86400);
    if (out.dividendYield && due.length) out.payoutLate = day(Math.min(...due)).slice(0, 7);
  }
  return out;
}

const country = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
const place = (code?: string) => { try { return (code && /^[A-Z]{2}$/.test(code) && country.of(code)?.replace(/ SAR China$/, "")) || undefined; } catch { return undefined; } };
const ranked = (m: Map<string, number>) => [...m].filter(([, w]) => Math.abs(w) >= 0.0005).sort((a, b) => Number(/^Not /.test(a[0])) - Number(/^Not /.test(b[0])) || b[1] - a[1]).map(([k, w]): [string, number] => [k, places(w)]);
const add = (m: Map<string, number>, k: string, w: number) => m.set(k, (m.get(k) ?? 0) + w);

const month = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
type Row = { name: string; symbol?: string; id?: string; weight: number; value: number; type: string; country?: string; contract?: number };
/** The fund's holdings with lots of the same security joined, largest first. */
export function rowsOf(report: Report, find: (h: Holding) => string | undefined, nameOf: (symbol: string) => string | undefined): Row[] {
  const rows = new Map<string, Row>();
  for (const h of report.holdings) {
    const type = typeOf(h), symbol = find(h), weight = h.value / report.netAssets;
    let name: string;
    if (h.kind) name = h.kind === "FWD" ? "Currency contracts" : `${tidyName(h.follows ?? h.title ?? h.name)}${/\b(futures?|swap|options?|warrants?)\b/i.test(h.follows ?? h.title ?? h.name) ? "" : ` ${KINDS[h.kind] ?? "contract"}`}`;
    // A cash fund's own name says more than the family it belongs to.
    else name = (symbol && nameOf(symbol)) || tidyName(h.title && (type === "Other funds" || type === CASH) ? h.title : h.name);
    if (type === "US Treasuries") name = "US Treasury";
    if (BONDS.has(type) && h.matures) name += `${h.rate ? ` ${Number((h.rate * 100).toFixed(3))}%` : ""}, ${month(h.matures)}`;
    const id = h.isin?.startsWith("US") ? h.isin.slice(2, 11) : h.isin ?? h.cusip, key = h.kind ? `${h.kind}|${name}` : id ?? `${name}|${type}`, had = rows.get(key);
    if (had) { had.weight += weight; had.value += h.value; if (h.contract) had.contract = (had.contract ?? 0) + h.contract / report.netAssets; }
    else rows.set(key, { name, symbol, id: h.kind ? undefined : id, weight, value: h.value, type, country: place(h.country), ...(h.contract && { contract: h.contract / report.netAssets }) });
  }
  return [...rows.values()].sort((a, b) => b.weight - a.weight);
}

export function mixOf(rows: Row[], sets: { large: Set<string>; mid: Set<string>; small: Set<string> }): Mix {
  const m: Mix = { stocks: 0, bonds: 0, funds: 0, abroad: 0, large: 0, mid: 0, small: 0, treasuries: 0, municipal: 0, mortgages: 0, corporate: 0, foreignBonds: 0 }, away = new Map<string, number>();
  for (const r of rows) {
    const w = r.weight;
    if (r.type === "Stocks") {
      m.stocks += w;
      if (r.country && r.country !== "United States" && !(r.symbol && (sets.large.has(r.symbol) || sets.mid.has(r.symbol) || sets.small.has(r.symbol)))) { m.abroad += w; add(away, r.country, w); }
      for (const k of ["large", "mid", "small"] as const) if (r.symbol && sets[k].has(r.symbol)) m[k] += w;
    } else if (BONDS.has(r.type) || r.type === "Preferred shares") {
      m.bonds += w;
      if (r.type === "US Treasuries") m.treasuries += w; else if (r.type === "Municipal bonds") m.municipal += w; else if (r.type === "Corporate bonds") m.corporate += w; else if (/backed/.test(r.type)) m.mortgages += w;
      if (r.type === "Foreign government bonds" || (r.country && r.country !== "United States" && r.type === "Corporate bonds")) m.foreignBonds += w;
    } else if (r.type === "Other funds") m.funds += w;
  }
  m.topCountry = [...away].sort((a, b) => b[1] - a[1])[0];
  return m;
}

export function buildEtfs() {
  const list: Listed[] = json(`${RAW}/list.json`) ?? [], index: IndexEntry[] = (json(`${OUT}/index.json`) ?? []).filter((c: IndexEntry) => c.kind !== "etf");
  const sectorOf = new Map(index.map((c) => [c.symbol, c.sector])), universe: { symbol: string; form?: string }[] = json("data/raw/universe.json") ?? [];
  // Some funds give only the international number, others give both, so learn the pairs from those.
  const cusips = zipped(`${RAW}/cusips.json.gz`) ?? {}, isins = new Map<string, string>();
  for (const f of existsSync(`${RAW}/nport`) ? readdirSync(`${RAW}/nport`) : []) if (f.endsWith(".gz")) for (const h of (zipped(`${RAW}/nport/${f}`) as Report).holdings) if (h.asset === "EC" && h.isin && h.cusip && !h.isin.startsWith("US") && cusips[h.cusip]) isins.set(h.isin, cusips[h.cusip]);
  const match = matcher(index, zipped(`${RAW}/companies.json.gz`)?.data ?? [], list, cusips, new Set(universe.filter((u) => u.form && u.form !== "10-K").map((u) => u.symbol)), isins);
  const fundName = new Map(list.map((e) => [e.symbol, e.name])), nameOf = (s: string) => fundName.get(s) ?? (match.main(s) === s ? match.nameOf.get(s) : undefined);
  const words = new Map<string, number>();
  for (const e of list) add(words, e.name.split(/[\s:]/)[0], 1);
  const listings = new Map<number, number>();
  for (const e of list) if (e.trust) listings.set(e.cik!, (listings.get(e.cik!) ?? 0) + 1);

  const reportOf = (e: Listed): { report: Report; filed: string; url: string } | null => {
    if (!e.filer) return null;
    let best: { report: Report; filed: string; url: string } | null = null;
    for (const f of json(`${RAW}/feed/${e.filer}.json`) ?? []) {
      const report: Report | null = zipped(`${RAW}/nport/${f.accn}.json.gz`);
      if (report && Date.now() - Date.parse(report.period) < 400 * 86400e3 && (!best || report.period > best.report.period || (report.period === best.report.period && f.filed > best.filed))) best = { report, filed: f.filed, url: `https://www.sec.gov/Archives/edgar/data/${f.cik || e.cik}/${f.accn.replaceAll("-", "")}/${f.accn}-index.htm` };
    }
    return best;
  };
  // The S&P 500, 400 and 600 as their index funds hold them, to tell large, mid and small companies apart.
  const membersOf = (symbol: string) => { const e = list.find((x) => x.symbol === symbol), r = e && reportOf(e); return new Set(r ? rowsOf(r.report, match.find, nameOf).flatMap((x) => x.symbol ?? []) : []); };
  const sets = { large: [membersOf("IVV"), membersOf("VOO")].find((s) => s.size) ?? new Set<string>(), mid: membersOf("IJH"), small: membersOf("IJR") };

  const entries: (EtfEntry & { wholeFund?: true })[] = [], holders = new Map<string, [string, number, number][]>(), now = Date.now() / 1000;
  rmSync(`${OUT}/etfs.next`, { recursive: true, force: true });
  mkdirSync(`${OUT}/etfs.next`, { recursive: true });
  for (const e of list) {
    const got = reportOf(e), prices = readPrices(zipped(`${RAW}/prices/${e.symbol}.json.gz`), now), report = got && got.report.netAssets > 0 ? got.report : null;
    const rows = report ? rowsOf(report, match.find, nameOf) : [], mix = report && rows.length ? mixOf(rows, sets) : null;
    const note = /\bETNs?\b/.test(e.name);
    // A figure for a trust with several funds, or an old one, would be wrong for this fund.
    const found = e.trust && !report && !note && listings.get(e.cik!) === 1 ? json(`${RAW}/trust/${e.cik}-net.json`) : null, trust = found && Date.now() - Date.parse(found.date) < 300 * 86400e3 ? found : null;
    const entry: EtfEntry & { wholeFund?: true } = {
      symbol: e.symbol, name: e.name, exchange: e.exchange, issuer: issuerOf(e.name, (w) => words.get(w) ?? 0), category: categoryOf(e.name, mix),
      assets: digits(report?.netAssets ?? trust?.value ?? null, 5), holdings: rows.length || null, price: prices.price, return1Y: prices.return1Y, return5Y: prices.return5Y, dividendYield: prices.dividendYield, ...(prices.payoutsMissing && { payoutsMissing: true }), ...(prices.payoutLate && { payoutLate: prices.payoutLate }),
      ...(report && report.classes > 1 && { wholeFund: true as const }),
    };
    const sectors = new Map<string, number>(), countries = new Map<string, number>(), types = new Map<string, number>();
    let rate = 0, rated = 0, years = 0, dated = 0;
    for (const r of rows) {
      add(types, r.type, r.weight);
      if (r.type === "Stocks") add(sectors, (r.symbol && sectorOf.get(match.main(r.symbol))) || "Not classified", r.weight);
      if (r.type !== CONTRACTS && r.type !== CASH) add(countries, r.country ?? "Not stated", r.weight);
      if (r.type === "Stocks" && r.symbol && r.value > 0) { const s = match.main(r.symbol), l = holders.get(s) ?? holders.set(s, []).get(s)!, had = l.find((x) => x[0] === e.symbol); if (had) { had[1] += r.weight; had[2] += r.value; } else l.push([e.symbol, r.weight, r.value]); }
    }
    for (const h of report?.holdings ?? []) if (!h.kind && h.value > 0 && BONDS.has(typeOf(h))) {
      if (h.rate != null) { rate += h.rate * h.value; rated += h.value; }
      if (h.matures && report) { years += Math.max(0, (Date.parse(h.matures) - Date.parse(report.period)) / 31557600e3) * h.value; dated += h.value; }
    }
    const bondFund = mix !== null && mix.bonds > 0.5, contracts = rows.filter((r) => r.contract && r.contract >= 0.01).sort((a, b) => b.contract! - a.contract!);
    const file: EtfFile = {
      ...entry, ...(prices.priced && { priced: prices.priced }), ...(prices.since && { since: prices.since }),
      ...(report && got && { reported: report.period, filed: got.filed, source: got.url, total: places(rows.reduce((s, r) => s + r.weight, 0), 4) }),
      ...(!report && { why: note ? "note" : !e.filer ? "unknown" : !existsSync(`${RAW}/feed/${e.filer}.json`) ? "pending" : e.trust ? "trust" : "new", ...(trust && { assetsDate: trust.date }) }),
      ...(contracts.length && { contracts: contracts.slice(0, 10).map((r) => ({ name: r.name, size: places(r.contract!, 4) })), contractsTotal: places(contracts.reduce((s, r) => s + r.contract!, 0), 4) }),
      ...(bondFund && { bonds: { rate: rated ? digits(rate / rated) : null, years: dated ? digits(years / dated, 3) : null } }),
      top: rows.slice(0, KEEP).map((r) => ({ name: r.name, ...(r.symbol ? { symbol: r.symbol } : r.id && { id: r.id }), weight: places(r.weight, 6), value: Math.round(r.value), type: r.type, ...(r.country && { country: r.country }) })),
      ...(rows.length > KEEP && { more: rows.slice(KEEP).filter((r) => r.symbol && r.weight > 0).map((r): [string, number] => [r.symbol!, places(r.weight, 6)]) }),
      sectors: ranked(sectors), countries: ranked(countries), types: ranked(types),
    };
    if (existsSync(`${RAW}/prices/${e.symbol}.json.gz`) || report || trust) { entries.push(entry); writeFileSync(`${OUT}/etfs.next/${e.symbol}.json`, JSON.stringify(file)); }
  }
  // Swapped in one step, so a page never meets a half-written folder.
  rmSync(`${OUT}/etfs.old`, { recursive: true, force: true });
  if (existsSync(`${OUT}/etfs`)) renameSync(`${OUT}/etfs`, `${OUT}/etfs.old`);
  renameSync(`${OUT}/etfs.next`, `${OUT}/etfs`);
  rmSync(`${OUT}/etfs.old`, { recursive: true, force: true });

  entries.sort((a, b) => (b.assets ?? -1) - (a.assets ?? -1) || a.symbol.localeCompare(b.symbol));
  save(`${OUT}/etfs.json`, entries);
  save(`${OUT}/etfs-index.json`, entries.map((e) => [e.symbol, e.name]));
  // For each stock: the funds with most money in it, and those with the largest share of theirs in it.
  const size = new Map(entries.map((e) => [e.symbol, e.assets ?? 0])), byStock: Record<string, [fund: string, percent: number, dollars: number][]> = {};
  for (const [stock, all] of [...holders].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (match.isFund(stock)) continue;
    const money = [...all].sort((a, b) => b[2] - a[2]).slice(0, 10), share = all.filter((h) => size.get(h[0])! >= 5e7).sort((a, b) => b[1] - a[1]).slice(0, 15);
    byStock[stock] = [...new Map([...money, ...share].map((h) => [h[0], h] as const)).values()].map(([s, w, dollars]): [string, number, number] => [s, Number((w * 100).toFixed(w < 0.001 ? 3 : 2)), Number(dollars.toPrecision(3))]).filter((h) => h[1] > 0).sort((a, b) => b[1] - a[1]);
    if (!byStock[stock].length) delete byStock[stock];
  }
  save(`${OUT}/etfs-by-stock.json`, byStock);
  console.log(`${entries.length} ETFs written, ${entries.filter((e) => e.holdings).length} with holdings, ${entries.filter((e) => e.price !== null).length} with prices, ${Object.keys(byStock).length} stocks held`);
}
