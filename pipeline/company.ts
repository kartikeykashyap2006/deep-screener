// Everything about one company: statements, metrics and labels, from the raw downloads.
import { recentOf } from "./recent.ts";
import { NO_CAPEX_LINE, OWN_TAGS, ownLabels } from "./ownlabels.ts";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Company, InsiderBuy, Table, Value } from "../shared/types.ts";
import { fillFromClasses } from "./classes.ts";
import { aboutOf, wordsIn } from "./about.ts";
import { partShares, partsOf } from "./segments.ts";
import { mergeFacts, parseInstance, sumClasses, type ClassFact } from "./instance.ts";
import { computeMetrics, MIXED_SHARES, ODD_VALUE, type Bar, type Output } from "./metrics.ts";
import { ownSplits } from "./ifrs.ts";
import { fixScales } from "./scales.ts";
import { companyName } from "./names.ts";
import { PREDECESSORS } from "./predecessors.ts";
import { readGz, readPrices } from "./prices.ts";
import { countryOf, placeOf } from "./sectors.ts";
import { dealsOf, insiderSummary, pricesThen, valued } from "./insiders.ts";
import { ownersFor, ownerValues } from "./owners.ts";
import { nextResults } from "./results.ts";
import { shortsOf, shortValues } from "./shorts.ts";
import { issuedSince, listedCount, settle } from "./counts.ts";
import { buildStatements, countedOn, currentShares, type Facts, type Split } from "./statements.ts";

export const RAW = "data/raw";
export type Listed = { cik: number; name: string; symbol: string; exchange: string; aliases: string[]; sic: string; industry: string; form?: string };
type Built = { annual: Table; quarterly: Table; ttm: Table; shares: Value; currency?: string; usdRate?: Value; adrRatio?: Value; notes?: string[]; rebased?: number; grew?: Record<string, number> };
export type Result = Output & { company: Company; insiderBuys: InsiderBuy[]; latest: string };
/** A company we can't show, with the kind of reason. */
export class Skip extends Error {}

// Foreign companies that file US-style reports but list depositary shares: ordinary shares behind each
// one, from the cover of their latest 10-K. Null where the cover doesn't say.
const RECEIPTS: Record<number, number | null> = {
  1651308: 13, 1704292: 10, 1888886: 3, 1479615: 3, 1613780: 5, 897448: 20, 1719714: 5, 1494558: 20, 1541157: 2000, // ONC ZLAB GPCR SLN DBVT AMRN MREO AMBO AKTX
  1643303: 1, 1041934: null, 1671502: null, // NNDM FOCL QNRX
};

const days = (from: string, to: string) => (from && to ? (Date.parse(to) - Date.parse(from)) / 864e5 : 0);
/** Sales filed as zero beside real costs, or right after a year of over 100 million, were not zero, and a lone minus sign between two normal years is a typing slip. */
export function fixSlips(t: Table) {
  const { revenue, costOfRevenue } = t.rows;
  t.rows.revenue = revenue.map((v, i) => {
    if (v === 0 && ((costOfRevenue?.[i] ?? 0) > 1e6 || (revenue[i - 1] ?? 0) > 1e8)) return null;
    const a = revenue[i - 1], b = revenue[i + 1];
    return v !== null && v < 0 && a && b && a > 0 && b > 0 && -v > 0.5 * Math.min(a, b) && -v < 2 * Math.max(a, b) ? -v : v;
  });
}

/** No capital spending at all, two years from $50 million or more of it: the line had another name that year. */
export function dropFalseZeros(annual: Table) {
  const { capex, freeCashFlow } = annual.rows;
  capex?.forEach((v, i) => { if (v === 0 && capex.slice(Math.max(0, i - 2), i + 3).some((n) => (n ?? 0) > 5e7)) { capex[i] = null; if (freeCashFlow) freeCashFlow[i] = null; } });
}

/** Their cover page counts shares they bought back and still hold, or leaves out a class (Hamilton). The count behind earnings per share is the truer one. */
const BY_EARNINGS = new Set(["ACN", "IHG", "BAP", "RLX", "HG"]);
/** Classes the count gets wrong, from the latest yearly report: Sportradar's class B is worth a tenth of a class A, Gerdau's preferred shares are left out, and FEMSA counts units of five shares. */
const CLASS_MIX: Record<string, number> = { SRAD: 0.2771, GGB: 2.7533, FMX: 5 };

const isBank = (sic: string) => /^(602|603|6199|6211)/.test(sic);
const round = (v: Value) => (v === null || !Number.isFinite(v) ? null : Math.abs(v) >= 1000 ? Math.round(v) : Math.round(v * 1e4) / 1e4);

type BuildForeign = (input: { facts: Record<string, any>; company: { cik: number; symbol: string; name: string; form: string }; splits: Split[] }) => Promise<null | Required<Omit<Built, "notes">> & { notes?: string[] }>;
let foreign: BuildForeign | null | undefined;
async function loadForeign(): Promise<BuildForeign | null> {
  if (foreign === undefined) {
    const path = new URL("./foreign.ts", import.meta.url);
    foreign = existsSync(path) ? ((await import(path.href)).buildForeign ?? null) : null;
  }
  return foreign!;
}

/** Their extra voting shares have no or little claim on the business, and the exchange counts them in full. */
/**
 * Lines filed under a label that means something else: the profit of the divisions, before shared costs and
 * write-downs, as operating income; and spending with whole companies bought in it (Matador).
 */
const MISLABELLED: Record<string, string> = { NGVT: "OperatingIncomeLoss", DXC: "OperatingIncomeLoss", REG: "OperatingIncomeLoss", AHR: "OperatingIncomeLoss", HIW: "OperatingIncomeLoss", CUZ: "OperatingIncomeLoss", SLG: "OperatingIncomeLoss", BFS: "OperatingIncomeLoss", LTC: "OperatingIncomeLoss", SLB: "OperatingIncomeLoss", MTDR: "PaymentsToAcquireProductiveAssets", VTR: "PaymentsToAcquireProductiveAssets", AEP: "PaymentsToAcquirePropertyPlantAndEquipment" };
const SPECIAL_VOTES = new Set(["RACE", "ONON", "KLAR"]);

/** Per-share figures that can't stand next to the rest: dividends a thousand times too big, and no shares or no EPS beside a real profit. */
export function perShareSlips(t: Table): boolean {
  let mended = false;
  const dps = t.rows.dividendPerShare;
  dps?.forEach((v, i) => {
    if (v === null || v === 0) return;
    const slip = v > 50 && dps.some((w) => w && v / 1000 / w > 0.4 && v / 1000 / w < 2.5);
    if (v < 0 || slip) { dps[i] = v < 0 ? null : v / 1000; mended = true; }
  });
  for (const [shares, eps] of [["sharesDiluted", "epsDiluted"], ["sharesBasic", "epsBasic"]]) t.rows[shares]?.forEach((v, i) => {
    if (v === 0) { t.rows[shares][i] = null; if (t.rows[eps]?.[i] === 0 && t.rows.netIncome?.[i]) t.rows[eps][i] = null; }
  });
  return mended;
}

/** Cash can't be larger than everything owned (JBS once: $485 billion of $44 billion). The figure further from the periods around it is the wrong one. */
export function cashSlips(t: Table, around: Table = t): void {
  const over = (x: Table, i: number) => (x.rows.cashAndInvestments?.[i] ?? 0) > (x.rows.totalAssets?.[i] ?? Infinity) * 1.02, odd = around.ends.map((_, i) => over(around, i));
  // How many times larger or smaller than the closest sound periods, as a logarithm.
  const off = (k: string, i: number) => {
    const v = t.rows[k][i]!, near = around.ends.map((end, j) => ({ n: around.rows[k]?.[j] ?? 0, far: Math.abs(days(end, t.ends[i])), odd: odd[j] })).filter((x) => !x.odd && x.far > 0 && x.n > 0).sort((a, b) => a.far - b.far).slice(0, 2);
    return near.length ? Math.min(...near.map(({ n }) => Math.abs(Math.log(v / n)))) : 0;
  };
  const wrong = t.ends.map((_, i) => (!over(t, i) ? null : off("totalAssets", i) > off("cashAndInvestments", i) ? "assets" : "cash"));
  wrong.forEach((which, i) => {
    if (!which) return;
    // Of the cash, only the part that is too large goes.
    const parts = ["cash", "shortInvestments"].filter((k) => (t.rows[k]?.[i] ?? 0) > t.rows.totalAssets[i]! * 1.02);
    // Debts filed on their own can be right (Bank of America 2008); those left over after equity went wrong with the assets.
    const owed = t.rows.totalLiabilities?.[i] ?? null, equity = t.rows.equity?.[i] ?? null, leftOver = owed !== null && (owed <= 0 || (equity !== null && Math.abs(t.rows.totalAssets[i]! - equity - owed) <= Math.abs(owed) / 1000) || off("totalLiabilities", i) > Math.log(10));
    for (const k of which === "assets" ? ["totalAssets", ...(leftOver ? ["totalLiabilities"] : [])] : ["cashAndInvestments", "netCash", ...parts]) if (t.rows[k]) t.rows[k][i] = null;
  });
}

/** A share count filed in thousands or millions one year between years in full, or the other way round. EPS worked out from it is off by as much. */
export function thousandfold(t: Table): void {
  for (const k of ["sharesDiluted", "sharesBasic"]) {
    const row = t.rows[k];
    if (!row) continue;
    const eps = t.rows[k === "sharesDiluted" ? "epsDiluted" : "epsBasic"];
    for (let i = row.length - 1; i >= 0; i--) {
      const s = row[i], n = t.rows.netIncome?.[i], e = eps?.[i], after = row[i + 1] ?? row[i + 2], before = row[i - 1] ?? row[i - 2];
      const same = (near: Value | undefined, f: number) => !!s && !!near && Math.abs(near / (s * f) - 1) < 0.0005;
      const fits = (near: Value | undefined, f: number) => !!s && !!near && near / (s * f) > 0.75 && near / (s * f) < 1.33;
      const by = [1000, 1 / 1000, 1e6, 1e-6].find((f) => fits(after ?? before, f) || (f > 1 && same(before, f)));
      if (!s || !by) continue;
      // Few shares before a listing can be real. A slip shows on both sides, is a thousand to the digit, or doesn't fit the EPS.
      const agrees = !!n && !!e && Math.abs(n / e / s - 1) < 0.3, earlier = row.slice(0, i).findLast((v) => v && Math.max(v / s, s / v) > 1.5);
      const far = !!earlier && (by > 1 ? earlier / s > 50 : s / earlier > 50), next = eps?.[i + 1], alike = !e || !next || (Math.abs(e / by / next) > 0.05 && Math.abs(e / by / next) < 20), exact = alike && (same(after, by) || (by > 1 && same(before, by)));
      if (agrees ? !((fits(after, by) && far) || exact) : (!n || !e) && !exact) continue;
      row[i] = s * by;
      // Harley's 2012 quarters have the profit in thousands too: there the EPS as filed is the one like the others.
      const near = eps?.[i + 1] || eps?.[i - 1], unlike = (v: number) => Math.abs(Math.log(Math.abs(v / near!)));
      if (agrees && !(near && unlike(e!) < unlike(e! / by))) eps![i] = e! / by;
    }
  }
}

export async function buildCompany(c: Listed, market: Bar[] | null, today: string): Promise<Result> {
  const file = `${RAW}/facts/${c.cik}.json.gz`;
  const facts: Record<string, Facts> = existsSync(file) ? readGz(file).facts ?? {} : {};
  for (const old of PREDECESSORS[c.cik] ?? []) {
    const f = `${RAW}/facts/${old}.json.gz`;
    if (existsSync(f)) mergeFacts(facts, readGz(f).facts);
  }
  const submissionFile = `${RAW}/submissions/${c.cik}.json.gz`, submission = existsSync(submissionFile) ? readGz(submissionFile) : null;
  const form = (c.form ?? submission?.filings?.recent?.form?.find((f: string) => ["10-K", "20-F", "40-F"].includes(f)) ?? "10-K") as NonNullable<Company["form"]>;
  const reports = `${RAW}/reports/${c.cik}.json`;
  let classes: Value = null, classesFiled = "";
  const classFacts: ClassFact[] = [];
  for (const r of existsSync(reports) ? JSON.parse(readFileSync(reports, "utf8")) : []) {
    const xml = `${RAW}/reports/${r.accn}.xml.gz`;
    if (!existsSync(xml)) continue;
    const { facts: extra, classShares, classFacts: perClass } = parseInstance(gunzipSync(readFileSync(xml)).toString(), r, c.name, ownLabels(c.symbol), c.symbol);
    // A foreign report's other figures are read in foreign.ts.
    if (form !== "10-K") for (const [tag, list] of Object.entries(extra["us-gaap"] ?? {})) if (!OWN_TAGS.includes(tag)) delete extra["us-gaap"][tag];
    mergeFacts(facts, form === "10-K" ? extra : { "us-gaap": extra["us-gaap"] ?? {} });
    // An old report's classes say nothing about today when a newer cover gives one count.
    const newest = (list: { end: string }[]) => list.map((f) => f.end).sort().at(-1) ?? "";
    if (days(newest(classShares), newest(facts.dei?.EntityCommonStockSharesOutstanding?.units.shares ?? [])) < 45) if (classes === null) { classes = sumClasses(c.symbol, classShares); classesFiled = r.filed ?? newest(classShares); }
    classFacts.push(...perClass);
  }
  // Republic Services' "Revenues" counts what its own businesses bill each other. Its customer sales are the real total.
  const gross = c.symbol === "RSG" ? facts["us-gaap"]?.Revenues?.units.USD : undefined;
  if (gross) {
    const paid = new Set(facts["us-gaap"].RevenueFromContractWithCustomerExcludingAssessedTax?.units.USD?.map((f) => `${f.start}|${f.end}`));
    facts["us-gaap"].Revenues.units.USD = gross.filter((f) => !paid.has(`${f.start}|${f.end}`));
  }
  fixScales([facts["us-gaap"], facts["ifrs-full"]]);
  if (classFacts.length && facts["us-gaap"]) fillFromClasses(facts["us-gaap"], classFacts, c.symbol);
  const prices = readPrices(RAW, c.symbol, today), bank = isBank(c.sic);
  // Oil, gas, mining, pipelines and power. Mastercard once labelled its sales before rebates as well.
  const hedges = /^(10|12|13|29|46|49)/.test(c.sic) || c.symbol === "MA";

  // The classes on the cover added together beat a count from the statements, unless some are clearly missing.
  // Coca-Cola Consolidated gives no other count since 2020: an old one says nothing.
  const old = !!facts["us-gaap"] && days(countedOn(facts.dei ?? {}, facts["us-gaap"]), facts["us-gaap"].Assets?.units.USD?.map((f) => f.end).sort().at(-1) ?? today) > 400;
  const pickShares = (counted: Value): Value => (classes === null || (!old && counted !== null && c.symbol !== "BRK-B" && c.symbol !== "BH-A" && classes < counted * 0.9 && classes > counted * 0.02) ? counted : classes);
  // A changed depositary ratio shows up as a split of the listed share only, not of the ordinary ones.
  const splits = c.cik in RECEIPTS && facts["us-gaap"] ? ownSplits(facts["us-gaap"], prices.splits) : prices.splits;
  if (classes !== null) classes = splits.reduce((n, s) => (s.date > classesFiled ? n * s.ratio : n), classes);
  let built: Built | null = null;
  const home = () => {
    if (facts["us-gaap"] && MISLABELLED[c.symbol]) delete facts["us-gaap"][MISLABELLED[c.symbol]];
    // Its quarterly reports give the total as "Revenues" and a part under the label the yearly report uses for the total.
    const part = c.symbol === "MSGE" ? facts["us-gaap"]?.RevenueFromContractWithCustomerExcludingAssessedTax?.units : undefined;
    if (part) part.USD = part.USD.filter((f) => f.form.startsWith("10-K") || !facts["us-gaap"]!.Revenues?.units.USD?.some((o) => o.accn === f.accn && o.start === f.start && o.end === f.end));
    const s = facts["us-gaap"] && buildStatements(facts["us-gaap"], splits, bank, hedges, !c.sic || c.sic.startsWith("6"));
    // Reports in another currency give rows with nothing in them.
    if (!s || !s.annual.labels.length || !["netIncome", "totalAssets", "revenue"].some((k) => s.ttm.rows[k][0] !== null || s.annual.rows[k].some((v) => v !== null))) return null;
    const last = (k: string) => s.ttm.rows[k]?.[0] ?? null, per = last("epsDiluted"), profit = last("netIncome");
    const implied = last("sharesDiluted") ?? (per && profit && Math.abs(per) >= 0.05 && profit / per > 0 ? profit / per : null);
    return { ...s, shares: pickShares(currentShares(facts.dei ?? {}, facts["us-gaap"], splits, implied)), ...(c.cik in RECEIPTS && { adrRatio: RECEIPTS[c.cik] }) };
  };
  if (form === "10-K") built = home();
  if (!built) built = (await (await loadForeign())?.({ facts, company: { cik: c.cik, symbol: c.symbol, name: c.name, form }, splits: prices.splits })) ?? null;
  if (!built && form !== "10-K") built = home();
  // No statements a computer can read: the page still has its price, owners, filings and news.
  const bare = !built?.annual.labels.length;
  if (bare && !prices.monthly?.length) throw new Skip("no price and no statements");
  const empty = (): Table => ({ labels: [], ends: [], rows: { revenue: [] } });
  if (!built || bare) built = { annual: empty(), quarterly: empty(), ttm: empty(), shares: null };

  const { annual, quarterly, ttm } = built;
  if (BY_EARNINGS.has(c.symbol)) built.shares = quarterly.rows.sharesBasic?.at(-1) ?? annual.rows.sharesBasic?.at(-1) ?? built.shares;
  if (built.shares !== null && c.symbol in CLASS_MIX) built.shares *= CLASS_MIX[c.symbol];
  // A foreign bank earning more than its revenue: only a small part of the revenue was labelled.
  if (bank && form !== "10-K") for (const t of [annual, quarterly, ttm]) {
    t.rows.revenue = t.rows.revenue.map((v, i) => (v !== null && v > 0 && (t.rows.netIncome?.[i] ?? 0) > 1.5 * v ? null : v));
  }
  // The cover counts common shares only, though preferred ones share the profit, or counts some twice.
  const last = annual.rows.netIncome?.length ? annual.rows.netIncome.length - 1 : -1, profit = annual.rows.netIncome?.[last] ?? null, each = annual.rows.epsDiluted?.[last] ?? null;
  if (["PBR", "CIB", "BILI"].includes(c.symbol) && profit && each && profit / each > 0) built.shares = profit / each;
  cashSlips(ttm, quarterly.ends.length ? quarterly : annual);
  for (const t of [annual, quarterly]) cashSlips(t);
  // Equity can't be larger than everything owned.
  for (const t of [annual, quarterly, ttm]) if (t.rows.equity && t.rows.totalAssets) t.rows.equity = t.rows.equity.map((v, i) => (v !== null && t.rows.totalAssets[i] !== null && v > t.rows.totalAssets[i]! * 1.02 ? null : v));
  // No company has two trillion shares: those were filed as if in thousands when they weren't.
  const sane = (v: Value): Value => { while (v !== null && v > 2e12) v /= 1000; return v; };
  built.shares = sane(built.shares);
  let merged = false, issued = false;
  const listed = listedCount(c.symbol);
  if (built.shares === null) { if (listed && (built.adrRatio === undefined || built.adrRatio === 1)) built.shares = listed; }
  else if (listed) {
    const cover = form === "10-K" ? null : (await import("./foreign.ts")).coverOf(c.cik), abroadShares = built.adrRatio !== undefined;
    const now = settle({ shares: built.shares, ...(abroadShares && { ratio: built.adrRatio }) }, listed, {
      splits: prices.splits, issued: issuedSince(submission?.filings?.recent), cover: cover ? (await import("./foreign.ts")).coverCounts(cover)[0] : undefined, oneClass: cover?.shares.length === 1 && !SPECIAL_VOTES.has(c.symbol), today,
    });
    // By more than this, sales and equity from before the merger say little about the company its shares now stand for.
    merged = now.reason === "merger" && now.shares > 1.15 * built.shares;
    issued = now.reason === "merger" || now.reason === "offering" || now.reason === "listed";
    built.shares = now.shares;
    if (abroadShares) built.adrRatio = now.ratio;
    if (now.reason === "merger" || now.reason === "offering" || now.reason === "listed") (built.notes ??= []).push(`The number of shares is the one the exchange lists today. The company has issued shares since its latest report${now.reason === "listed" ? "" : now.reason === "merger" ? ", usually to pay for a merger or a purchase, so the figures from that report don't include the other business yet" : ""}.`);
  }
  // No exchange keeps a company worth under a million dollars for long, so there the reported count is behind or was divided twice by a split.
  const each1 = prices.daily?.at(-1)?.close, per1 = built.adrRatio === undefined ? 1 : built.adrRatio;
  if (listed && each1 && built.shares && per1 && each1 * built.shares / per1 < 1e6 && listed > 2 * built.shares / per1) built.shares = listed * per1;
  // The spending on equipment is too small to have a line of its own, so free cash flow is what operations bring in.
  if (NO_CAPEX_LINE.has(c.symbol)) for (const t of [annual, quarterly, ttm]) t.rows.freeCashFlow = t.rows.operatingCashFlow.map((v, i) => t.rows.freeCashFlow[i] ?? v);
  for (const t of [annual, quarterly, ttm]) for (const k of ["sharesDiluted", "sharesBasic"]) if (t.rows[k]) t.rows[k] = t.rows[k].map(sane);
  for (const t of [annual, quarterly, ttm]) fixSlips(t);
  dropFalseZeros(annual);
  thousandfold(annual);
  const filed = ["sharesDiluted", "sharesBasic"].map((k) => [k, quarterly.rows[k]?.at(-1)] as const);
  thousandfold(quarterly);
  // The 12 months take the latest quarter's count, so a slip there is in both.
  for (const [k, was] of filed) { const now = quarterly.rows[k]?.at(-1); if (now && was !== now && ttm.rows[k]?.[0] === was) ttm.rows[k] = [now]; }
  const slipped = [annual, quarterly].map((t) => perShareSlips(t))[1];
  perShareSlips(ttm);
  if (slipped && ttm.rows.dividendPerShare) { const four = quarterly.rows.dividendPerShare.slice(-4); ttm.rows.dividendPerShare = [four.length === 4 && four.every((v) => v !== null) ? four.reduce((a, b) => a! + b!, 0) : null]; }
  // The same EPS in pence one year and pounds the next, or a thousand times too big.
  for (const k of ["epsDiluted", "epsBasic"]) if (annual.rows[k]) {
    const per = annual.rows[k].map((e, i) => { const n = annual.rows.netIncome?.[i]; return e && n && n / e > 0 ? n / e : null; }), middle = per.filter((v) => v !== null).sort((a, b) => a - b);
    const usual = middle[middle.length >> 1];
    if (middle.length >= 4) annual.rows[k] = annual.rows[k].map((e, i) => {
      // Profit, EPS and share count that fit each other are right, however few shares there were then.
      const count = annual.rows.sharesDiluted?.[i] ?? annual.rows.sharesBasic?.[i];
      const by = per[i] === null || (count && Math.abs(per[i]! / count - 1) < 0.3) ? undefined : [100, 1000].find((f) => usual / per[i]! / f > 0.5 && usual / per[i]! / f < 2);
      return e !== null && by ? e / by : e;
    });
  }
  // Alphabet's figures for 2015 give EPS by share class only. Profit over the shares stands in for one missing year between two known ones.
  const guessed: string[] = [];
  for (const k of ["epsDiluted", "epsBasic"]) if (annual.rows[k]) {
    const own = [...annual.rows[k]], profits = annual.rows.netIncome ?? [], counts = annual.rows[k === "epsDiluted" ? "sharesDiluted" : "sharesBasic"] ?? [];
    const implied = (i: number) => (own[i] && profits[i] && profits[i]! / own[i]! > 0 ? profits[i]! / own[i]! : null);
    for (let i = 1; i < own.length - 1; i++) {
      const before = implied(i - 1), after = implied(i + 1);
      if (own[i] !== null || !profits[i] || !before || !after || Math.abs(Math.log(after / before)) > 0.1) continue;
      const shares = counts[i] && Math.abs(Math.log(counts[i]! / before)) < 0.15 ? counts[i]! : Math.sqrt(before * after);
      annual.rows[k][i] = profits[i]! / shares;
      if (k === "epsDiluted") guessed.push(annual.labels[i]);
    }
  }
  if (guessed.length) (built.notes ??= []).push(`Earnings per share for ${guessed.join(" and ")} ${guessed.length > 1 ? "are" : "is"} worked out from profit and the number of shares, because the report doesn't give one figure for all of them.`);
  for (const k of ["sharesDiluted", "sharesBasic"]) if (annual.rows[k]) annual.rows[k] = annual.rows[k].map((s, i) => {
    const n = annual.rows.netIncome?.[i], e = annual.rows.epsDiluted?.[i] ?? annual.rows.epsBasic?.[i];
    return s && n && e && Math.abs(n / e / s / 1000 - 1) < 0.1 ? s * 1000 : s;
  });
  for (const t of [annual, quarterly, ttm]) {
    for (const k of Object.keys(t.rows)) {
      const row = t.rows[k].map(round);
      if (k !== "revenue" && [annual, quarterly, ttm].every((x) => x.rows[k]?.every((v) => v === null) ?? true)) delete t.rows[k];
      else t.rows[k] = row;
    }
  }
  const recent = form !== "10-K" && !quarterly.ends.length && !merged ? recentOf(c.symbol, annual, ttm.ends[0] ?? "", built.currency ?? "USD", built.shares) : null;
  if (recent) (built.notes ??= []).push(`Its reports to the SEC give figures only once a year. P/E${recent.revenue ? ", P/S" : ""} and the payout ratio use the four quarters to ${new Date(recent.ends.at(-1)!).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}, taken from Yahoo Finance. The other figures are for the last full year.`);
  const name = companyName(c.symbol, c.name, wordsIn(c.cik)), { sector, industry } = placeOf(c.symbol, c.sic, c.name), abroad = built.currency !== undefined && built.currency !== "USD";
  const company: Company = {
    symbol: c.symbol, name, exchange: c.exchange, industry, cik: c.cik, aliases: c.aliases, shares: built.shares, annual, quarterly, ttm,
    sector, country: countryOf(submission, form), form,
    ...(abroad && { currency: built.currency, ...(built.usdRate ? { usdRate: built.usdRate } : {}) }), ...(built.adrRatio !== undefined && { adrRatio: built.adrRatio }),
    ...(built.notes?.length && { notes: built.notes }), ...(bare && { bare }), ...(recent && { recent }),
  };
  // Until its first yearly report, a new company has only its quarters.
  if (!bare && annual.ends.length === 1 && ["revenue", "netIncome", "operatingCashFlow"].every((k) => (annual.rows[k]?.[0] ?? null) === null) && quarterly.ends.length) company.young = true;
  const out = computeMetrics({ annual, quarterly, ttm, shares: built.shares, sector, isBank: bank, usdRate: abroad ? built.usdRate : 1, adrRatio: built.adrRatio, rebased: built.rebased, grew: built.grew, recent: recent ?? undefined, merged, issued, ...prices, market, today });
  // Many ordinary companies file interest earned less interest paid under the name a bank uses for its main income.
  if (sector !== "Financials" && sector !== "Real Estate") for (const t of [annual, quarterly, ttm]) { delete t.rows.netInterestIncome; delete t.rows.nonInterestIncome; }
  // A bank's interest income is what it kept plus what it paid. The line found for it is often one part only (JPMorgan: $28 billion of $193 billion).
  if (sector === "Financials") for (const t of [annual, quarterly, ttm]) t.rows.interestIncome = t.ends.map((_, i) => {
    const had = t.rows.interestIncome?.[i] ?? null, kept = t.rows.netInterestIncome?.[i] ?? null, paid = t.rows.interestExpense?.[i] ?? null;
    return kept !== null && paid !== null && kept > 0 && paid >= 0 && (had === null || had < 0.95 * (kept + paid)) ? kept + paid : had;
  });
  // The stock page and the screener must agree on debt and profit, also where they had to be worked out.
  for (const [k, value] of Object.entries(out.worked ?? {})) if (value !== null) (ttm.rows[k] ??= [null])[0] ??= value;
  // U-Haul's latest quarter labels a third of its debt. Where the screener takes the whole from an earlier report, so does the page.
  const owes = out.worked?.totalDebt ?? null, holds = ttm.rows.cashAndInvestments?.[0] ?? null;
  if (owes !== null && !bank) {
    if (ttm.rows.totalDebt[0] !== owes) { ttm.rows.totalDebt = [owes]; if (ttm.rows.longDebt) ttm.rows.longDebt = [null]; }
    if (holds !== null) ttm.rows.netCash = [holds - owes];
  }
  if (merged) company.merged = true;
  if (out.notes.includes(MIXED_SHARES)) company.mixedShares = true;
  company.parts = partsOf(c.cik, annual, company.currency ?? "USD");
  Object.assign(out.values, partShares(company.parts));
  company.about = aboutOf(c.cik, c.name, c.symbol, out.values.revenue ?? null);
  company.shorts = shortsOf([c.symbol, ...c.aliases], prices.splits);
  // Holdings reported before a share was first traded are the few who were promised some.
  const owners = ownersFor(c.cik), firstDay = (prices.daily?.length ?? 0) < 240 ? prices.daily?.[0]?.date : undefined;
  if (owners && !(firstDay && firstDay > (owners.ends.at(-1) ?? ""))) company.owners = owners;
  if (submission?.filings?.recent) company.results = nextResults(submission.filings.recent, today);
  const deals = dealsOf(c.cik), inside = deals && insiderSummary(valued(deals, pricesThen(prices.monthly, prices.splits), built.adrRatio ?? 1), today);
  if (inside) { Object.assign(out.values, inside.values); company.insiderYears = inside.years; }
  const { marketCap, price } = out.values, total = marketCap && price ? marketCap / price : null;
  Object.assign(out.values, shortValues(company.shorts, total), ownerValues(company.owners, total));
  const staff = company.about?.staff ?? null, sales = out.values.revenue ?? null;
  Object.assign(out.values, { staff, salesPerStaff: staff && staff >= 10 && sales ? sales / staff : null });
  company.latest = Object.fromEntries((["revenueGrowth", "epsGrowth", "roe", "roa", "roic"] as const).map((k) => [k, out.values[k] ?? null]));
  // The page says so when the market value had to be left out.
  if (built.rebased !== undefined) (company.notes ??= []).push("The company restated last year's sales, usually after selling or splitting off a business. Older quarters and the last 12 months can still include the part that left, so sales growth compares this year so far with the same months a year earlier.");
  else if (["revenue", "netIncome"].some((k) => {
    const four = quarterly.ends.at(-1) === ttm.ends[0] ? quarterly.rows[k]?.slice(-4) : undefined, year = ttm.rows[k]?.[0], size = Math.abs(ttm.rows.revenue?.[0] ?? 0);
    return four?.length === 4 && year != null && four.every((v) => v !== null) && Math.abs(four.reduce<number>((x, v) => x + v!, 0) - year) > Math.max(0.05 * size, 0.1 * Math.abs(year));
  })) (company.notes ??= []).push("The last four quarters don't add up to the 12-month figures, because the company restated earlier periods, for example after a merger. Compare the two with care.");
  if (out.notes.includes(ODD_VALUE)) (company.notes ??= []).push("The share count and the price don't fit together, so market value and the ratios built on it are left out.");
  return { ...out, company, insiderBuys: inside?.recent ?? [], latest: [annual.ends.at(-1), quarterly.ends.at(-1), ttm.ends[0]].filter(Boolean).sort().at(-1) ?? "" };
}
