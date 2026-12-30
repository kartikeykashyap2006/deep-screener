// The yes-or-no checks, bankruptcy formula and stand-out facts. Every rule is shown on the page next to its numbers.
import type { Company, Table, Value } from "../../../shared/types.ts";
import { fixed, percent, short } from "../format.ts";
import { withRatios } from "../lines.ts";
import { cellOf, lastOf, ratio, special, yearlyGrowth, yearsBefore, type DividendRecord, type Now, type Summary } from "./calc.ts";

export type Check = { name: string; rule: string; pass: boolean | null; numbers: string };
export type Area = { name: string; about: string; checks: Check[]; note?: string };
// "-0.0%" would look like a mistake.
const pc = (v: Value, plus = false) => percent(v, 1, plus).replace(/^[+-](?=0\.0%$)/, "");
const test = (v: Value, ok: (n: number) => boolean) => (v === null ? null : ok(v));
const NONE = "Not enough data";
/** Shows the numbers only when they are all there. */
const say = (values: Value[], text: () => string) => (values.some((v) => v === null) ? NONE : text());

/** Yearly figures with margins and returns added. */
export const yearly = (c: Company): Table => withRatios(c.annual, 1, () => null);

/** Yearly moves, newest last. A year without a comparison is null. As in the screener, getting out of a loss is not growth yet. */
export function moves(t: Table, key: string, years = 10): Value[] {
  return t.ends.map((_, i) => {
    const j = yearsBefore(t, i, 1), a = j < 0 ? null : cellOf(t, key, j), b = cellOf(t, key, i);
    return a === null || b === null ? null : a <= 0 && b > a ? 0 : Math.sign(b - a);
  }).slice(-years);
}
export type Tally = { hits: number; of: number };
export const tally = (list: Value[], hit: (v: number) => boolean): Tally => { const known = list.filter((v) => v !== null); return { hits: known.filter(hit).length, of: known.length }; };
const recent = (t: Table, key: string, years = 10) => t.ends.map((_, i) => cellOf(t, key, i)).slice(-years);
const share = (n: Tally, need: number) => (n.of < 5 ? null : n.hits / n.of >= need - 1e-9);
const counted = (n: Tally) => (!n.of ? "No years to compare" : n.of < 5 ? `Only ${n.of} ${n.of === 1 ? "year" : "years"} to compare` : `${n.hits} of ${n.of} years`);

// ---- Piotroski: nine checks on the latest fiscal year against the one before
export function piotroski(c: Company): Check[] {
  const t = c.annual, i = t.ends.length - 1, j = i < 0 ? -1 : yearsBefore(t, i, 1);
  const v = (k: string, at = i) => (at < 0 ? null : cellOf(t, k, at));
  const over = (a: string, b: string, at: number) => ratio(v(a, at), v(b, at));
  const profit = v("netIncome"), cash = v("operatingCashFlow");
  const pair = (name: string, rule: string, a: Value, b: Value, up: boolean, show: (n: Value) => string): Check =>
    ({ name, rule, pass: a === null || b === null ? null : up ? a > b : a <= b, numbers: say([a, b], () => `${show(a)}, was ${show(b)}`) });
  const sharesNow = v("sharesDiluted"), sharesWas = v("sharesDiluted", j);
  return [
    { name: "Made a profit", rule: "Net income above zero", pass: test(profit, (n) => n > 0), numbers: say([profit], () => short(profit, "$")) },
    { name: "Business brought in cash", rule: "Operating cash flow above zero", pass: test(cash, (n) => n > 0), numbers: say([cash], () => short(cash, "$")) },
    pair("Return on assets went up", "Profit for each dollar of assets at the end of the year, higher than the year before. The Ratios tab uses the average over the year, so its figures differ a little", over("netIncome", "totalAssets", i), over("netIncome", "totalAssets", j), true, pc),
    { name: "Cash backs up the profit", rule: "Operating cash flow larger than net income", pass: cash === null || profit === null ? null : cash > profit, numbers: say([cash, profit], () => `${short(cash, "$")} cash, ${short(profit, "$")} profit`) },
    pair("No more long-term debt", "Long-term debt as a share of assets, not higher than the year before", over("longDebt", "totalAssets", i), over("longDebt", "totalAssets", j), false, pc),
    pair("Bills better covered", "Current ratio higher than the year before", over("currentAssets", "currentLiabilities", i), over("currentAssets", "currentLiabilities", j), true, (n) => fixed(n)),
    { name: "No new shares on balance", rule: "Share count not higher than the year before", pass: sharesNow === null || sharesWas === null ? null : sharesNow <= sharesWas, numbers: say([sharesNow, sharesWas], () => `${short(sharesNow)}, was ${short(sharesWas)}`) },
    pair("Gross margin went up", "What is left of each sale after direct costs, higher than the year before", over("grossProfit", "revenue", i), over("grossProfit", "revenue", j), true, pc),
    pair("Assets worked harder", "Revenue for each dollar of assets, higher than the year before", over("revenue", "totalAssets", i), over("revenue", "totalAssets", j), true, (n) => fixed(n)),
  ];
}

// ---- Altman Z
export type Altman = { score: Value; zone: "safer" | "grey" | "distress" | null; parts: { name: string; times: number; value: Value }[]; why?: string };
export function altman(c: Company, cap: Value): Altman {
  const kind = special(c) ?? (c.sector === "Financials" ? "finance" : null);
  if (kind) return { score: null, zone: null, parts: [], why: `This formula was built for companies that make and sell things. ${kind === "reit" ? "Property trusts own buildings paid for with long loans" : kind === "bank" ? "Banks and brokers run on borrowed money" : kind === "insurer" ? "Insurers hold large sums for future claims" : "Financial companies hold other people's money"}, so it would flag healthy ones as risky.` };
  const t = (k: string) => c.ttm.rows[k]?.[0] ?? null, assets = t("totalAssets"), a = t("currentAssets"), l = t("currentLiabilities");
  const parts = [
    { name: "Working capital / assets", times: 1.2, value: ratio(a === null || l === null ? null : a - l, assets) },
    { name: "Retained earnings / assets", times: 1.4, value: ratio(t("retainedEarnings"), assets) },
    { name: "Operating income / assets", times: 3.3, value: ratio(t("ebit") ?? t("operatingIncome"), assets) },
    { name: "Market cap / total liabilities", times: 0.6, value: ratio(cap, t("totalLiabilities")) },
    { name: "Revenue / assets", times: 1, value: ratio(t("revenue"), assets) },
  ];
  if (parts.some((p) => p.value === null)) return { score: null, zone: null, parts, why: "Some of the five figures aren't reported, so the score can't be worked out." };
  const score = parts.reduce((s, p) => s + p.times * p.value!, 0);
  return { score, zone: score > 3 ? "safer" : score < 1.8 ? "distress" : "grey", parts };
}

// ---- Checks by area
export type Context = {
  company: Company; now: Now; dividends: DividendRecord | null;
  /** The company's own usual range over ten years. */
  usual: Partial<Record<"pe" | "ps" | "pfcf", Summary>>;
  sector: (metric: string) => Value;
};
export function areas({ company: c, now, dividends, usual, sector }: Context): Area[] {
  const t = yearly(c), kind = special(c), n = t.ends.length - 1;
  const below = (name: string, a: Value, b: Value, whose: string): Check => ({ name, rule: `Lower than ${whose}`, pass: a === null || b === null ? null : a < b, numbers: a === null ? "No ratio today" : b === null ? NONE : `${fixed(a, 1)} against ${fixed(b, 1)}` });
  const own = (k: "pe" | "ps" | "pfcf") => { const u = usual[k]; return u && u.count >= 36 ? u.median : null; };
  const plain = (name: string, rule: string, v: Value, ok: (x: number) => boolean, show = pc as (x: Value) => string): Check => ({ name, rule, pass: test(v, ok), numbers: say([v], () => show(v)) });
  const times = (v: Value) => fixed(v, 1);

  const value: Check[] = [
    below("P/E below its own usual level", now.pe, own("pe"), "its own 10-year median"),
    below("P/S below its own usual level", now.ps, own("ps"), "its own 10-year median"),
    below("P/E below its sector", now.pe, sector("pe"), "the sector median"),
    below("P/S below its sector", now.ps, sector("ps"), "the sector median"),
    ...(kind === "bank" || kind === "insurer" ? [below("P/B below its sector", now.pb, sector("pb"), "the sector median")] : [
      below("EV/EBITDA below its sector", now.evEbitda, sector("evEbitda"), "the sector median"),
      plain("Free cash flow yield over 5%", "A year of free cash flow is at least 5% of market cap", now.fcfYield, (x) => x >= 0.05),
    ]),
  ];

  const q = c.quarterly, last = q.ends.length - 1, yearAgo = last < 0 ? -1 : yearsBefore(q, last, 1);
  const quarterly = (k: string) => { const a = yearAgo < 0 ? null : cellOf(q, k, yearAgo), b = cellOf(q, k, last); return a === null || b === null || a <= 0 ? null : b / a - 1; };
  const r1 = yearlyGrowth(t, "revenue", 1), r3 = yearlyGrowth(t, "revenue", 3), r10 = yearlyGrowth(t, "revenue", 10), j5 = n < 0 ? -1 : yearsBefore(t, n, 5);
  const old = (k: string) => (j5 < 0 ? null : cellOf(t, k, j5)), newest = (k: string) => lastOf(t, k);
  const growth: Check[] = [
    plain("Revenue grew last year", "Latest fiscal year above the one before", r1, (x) => x > 0, (x) => pc(x, true)),
    plain("Latest quarter grew", "Revenue above the same quarter a year earlier", quarterly("revenue"), (x) => x > 0, (x) => pc(x, true)),
    plain("Revenue growth over 5% a year", "Average over five years", yearlyGrowth(t, "revenue", 5), (x) => x > 0.05, (x) => `${pc(x, true)} a year`),
    plain("EPS growth over 5% a year", "Average over five years", yearlyGrowth(t, "epsDiluted", 5), (x) => x > 0.05, (x) => `${pc(x, true)} a year`),
    ...(kind === "bank" || kind === "insurer" ? [] : [{ name: "More free cash flow than 5 years ago", rule: "Latest fiscal year against five years earlier", pass: newest("freeCashFlow") === null || old("freeCashFlow") === null ? null : newest("freeCashFlow")! > old("freeCashFlow")!, numbers: say([newest("freeCashFlow"), old("freeCashFlow")], () => `${short(newest("freeCashFlow"), "$")}, was ${short(old("freeCashFlow"), "$")}`) }]),
    { name: "Growth is not slowing", rule: "Revenue growth a year over 3 years at least matches 10 years", pass: r3 === null || r10 === null ? null : r3 >= r10, numbers: say([r3, r10], () => `${pc(r3, true)} against ${pc(r10, true)}`) },
  ];

  const up = (v: number) => v > 0, record = (name: string, rule: string, x: Tally, need: number): Check => ({ name, rule, pass: share(x, need), numbers: counted(x) });
  const falls = t.rows.revenueGrowth.slice(-10).filter((v) => v !== null), worst = falls.length < 5 ? null : Math.min(...falls);
  const past: Check[] = [
    record("Revenue usually grew", "Up in at least 8 of 10 years", tally(moves(t, "revenue"), up), 0.8),
    record("EPS usually grew", "Up in at least 7 of 10 years", tally(moves(t, "epsDiluted"), up), 0.7),
    record("Always profitable", "Net income above zero every year for 10 years", tally(recent(t, "netIncome"), up), 1),
    ...(kind === "bank" || kind === "insurer" ? [] : [record("Free cash flow nearly every year", "Above zero in at least 9 of 10 years", tally(recent(t, "freeCashFlow"), up), 0.9)]),
    record("Return on equity over 15%", "In at least 7 of 10 years", tally(recent(t, "roe"), (v) => v > 0.15), 0.7),
    plain("No large fall in revenue", "Never fell more than 10% in a year, over 10 years", worst, (x) => x >= -0.1, (x) => (x! >= 0 ? "Never fell" : `Worst year ${pc(x)}`)),
  ];

  const ttm = (k: string) => c.ttm.rows[k]?.[0] ?? null, cushion = ratio(ttm("equity"), ttm("totalAssets")), sharesYear = yearlyGrowth(t, "sharesDiluted", 5);
  const notMore = plain("Share count not growing", "No more than 1% a year over five years", sharesYear, (x) => x <= 0.01, (x) => `${pc(x, true)} a year`);
  const debtNow = ratio(ttm("totalDebt"), ttm("totalAssets")), debtWas = ratio(old("totalDebt"), old("totalAssets"));
  const health: Check[] = kind === "bank" || kind === "insurer" ? [
    plain("Owners' cushion of 8% or more", "Shareholders' equity as a share of assets", cushion, (x) => x >= 0.08),
    plain("Profitable now", "Net income above zero over the last 12 months", ttm("netIncome"), (x) => x > 0, (x) => short(x, "$")),
    record("Profitable for 5 years", "Net income above zero every year", tally(recent(t, "netIncome", 5), up), 1),
    { name: "Equity higher than 5 years ago", rule: "Shareholders' equity, latest fiscal year", pass: newest("equity") === null || old("equity") === null ? null : newest("equity")! > old("equity")!, numbers: say([newest("equity"), old("equity")], () => `${short(newest("equity"), "$")}, was ${short(old("equity"), "$")}`) },
    notMore,
  ] : [
    now.netDebtToEbitda !== null || ttm("netCash") === null || ttm("netCash")! < 0
      ? plain("Debt under 3 years of profit", "Debt less cash, divided by EBITDA", now.netDebtToEbitda, (x) => x < 3, (x) => (x! <= 0 ? "More cash than debt" : `${times(x)} years`))
      : { name: "Debt under 3 years of profit", rule: "Debt less cash, divided by EBITDA", pass: true, numbers: "More cash than debt" },
    { ...plain("Debt smaller than equity", "Debt / equity under 1", now.debtToEquity, (x) => x < 1, (x) => fixed(x)), ...(ttm("equity") !== null && ttm("equity")! <= 0 && { pass: false, numbers: "Equity is below zero" }) },
    kind === "reit" ? plain("Profit covers interest", "Net income plus interest, at least 2 times interest", ratio(ttm("netIncome") === null || ttm("interestExpense") === null ? null : ttm("netIncome")! + ttm("interestExpense")!, ttm("interestExpense")), (x) => x >= 2, (x) => `${times(x)} times`)
      : plain("Profit covers interest", "Operating income at least 5 times interest", now.interestCover, (x) => x >= 5, (x) => (x! < 0 ? "Operating loss" : `${times(x)} times`)),
    ...(kind === "reit" ? [] : [plain("Short-term bills covered", "Current ratio over 1", now.currentRatio, (x) => x > 1, (x) => fixed(x))]),
    { name: "Less debt than 5 years ago", rule: "Debt as a share of assets", pass: debtNow === null || debtWas === null ? null : debtNow <= debtWas, numbers: say([debtNow, debtWas], () => `${pc(debtNow)}, was ${pc(debtWas)}`) },
    notMore,
  ];

  const pays = dividends && dividends.paid12 > 0, d = dividends;
  const payout: Check[] = !pays || !d ? [] : [
    plain("Yield over 1.5%", "Dividends over 12 months as a share of the price", now.dividendYield, (x) => x > 0.015),
    ...(kind === "reit" ? [] : [plain("Profit covers it", "Under 75% of profit paid out", now.payout, (x) => x < 0.75)]),
    ...(kind === "bank" || kind === "insurer" ? [] : [plain("Free cash flow covers it", `Under ${kind === "reit" ? 90 : 75}% of free cash flow paid out`, now.fcfPayout, (x) => x < (kind === "reit" ? 0.9 : 0.75))]),
    { name: "Paid for 10 years or more", rule: "Calendar years in a row", pass: d.inARow >= 10, numbers: `${d.inARow} years` },
    { name: "No cut in 10 years", rule: "No calendar year lower than the one before", pass: d.compared < 5 ? null : d.cuts10 === 0, numbers: d.compared < 5 ? NONE : d.cuts10 ? `${d.cuts10} lower ${d.cuts10 === 1 ? "year" : "years"}` : "None" },
    { name: "Raised 5 years in a row", rule: "Each calendar year higher than the last", pass: d.raised >= 5, numbers: `${d.raised} ${d.raised === 1 ? "year" : "years"}` },
  ];
  return [
    { name: "Value", about: "Price against profit and sales", checks: value },
    { name: "Growth", about: "Is the business getting bigger?", checks: growth },
    { name: "Past record", about: "Has it been steady?", checks: past },
    { name: "Health", about: "Could it handle a bad year?", checks: health, note: kind === "bank" || kind === "insurer" ? "Banks and insurers borrow as part of the job, so this uses a different set of checks." : undefined },
    { name: "Dividend", about: "Is the payout steady and covered?", checks: payout, note: dividends === null ? "Dividend history couldn't be loaded." : pays ? undefined : "No dividend in the last 12 months, so these checks don't apply." },
  ];
}
export const passed = (a: Area) => ({ yes: a.checks.filter((x) => x.pass).length, known: a.checks.filter((x) => x.pass !== null).length });

// ---- What stands out
export type Fact = { good: boolean; title: string; detail: string; tab: string; weight: number };
export function standouts({ company: c, now, dividends: d, usual }: Omit<Context, "sector">): { good: Fact[]; careful: Fact[] } {
  const t = yearly(c), kind = special(c), lender = kind === "bank" || kind === "insurer", n = t.ends.length - 1, facts: Fact[] = [];
  const add = (when: unknown, good: boolean, weight: number, title: string, detail: () => string, tab: string) => { if (when) facts.push({ good, weight, title, detail: detail(), tab }); };
  const up = (v: number) => v > 0, ttm = (k: string) => c.ttm.rows[k]?.[0] ?? null;
  const five = n < 0 ? -1 : yearsBefore(t, n, 5), was = (k: string) => (five < 0 ? null : cellOf(t, k, five));

  const rev = tally(moves(t, "revenue"), up), eps = tally(moves(t, "epsDiluted"), up), profit = tally(recent(t, "netIncome"), up), fcf = tally(recent(t, "freeCashFlow"), up), roe = tally(recent(t, "roe"), (v) => v > 0.15);
  add(rev.of >= 7 && rev.hits / rev.of >= 0.9, true, 10, "Revenue has grown steadily", () => `Up in ${rev.hits} of the last ${rev.of} years`, "income");
  add(rev.of >= 7 && rev.hits / rev.of <= 0.6, false, 6, "Revenue has been uneven", () => `Fell in ${rev.of - rev.hits} of the last ${rev.of} years`, "income");
  add(eps.of >= 7 && eps.hits / eps.of <= 0.5, false, 6, "Earnings per share move up and down", () => `Fell in ${eps.of - eps.hits} of the last ${eps.of} years`, "income");
  add(profit.of >= 8 && profit.hits === profit.of, true, 7, "Profitable every year", () => `${profit.hits} of the last ${profit.of} years`, "income");
  add(profit.of >= 5 && profit.of - profit.hits >= 3, false, 8, "Several loss-making years", () => `A loss in ${profit.of - profit.hits} of the last ${profit.of} years`, "income");
  add(!lender && fcf.of >= 8 && fcf.hits === fcf.of, true, 6, "Free cash flow every year", () => `Above zero in each of the last ${fcf.of} years`, "cash");
  add(roe.of >= 7 && roe.hits / roe.of >= 0.8, true, 8, "High return on equity, year after year", () => `Over 15% in ${roe.hits} of the last ${roe.of} years`, "ratios");
  const e10 = yearlyGrowth(t, "epsDiluted", 10);
  add(e10 !== null && e10 >= 0.12, true, 7, "Earnings per share grew fast", () => `${pc(e10, true)} a year over 10 years`, "income");

  const loss = ttm("netIncome"), lossCash = ttm("freeCashFlow");
  add(loss !== null && loss < 0, false, 10, "Losing money", () => `Net loss of ${short(-loss!, "$")} over the last 12 months`, "income");
  add(!lender && lossCash !== null && lossCash < 0, false, 9, "Spending more cash than it brings in", () => `Free cash flow of ${short(lossCash, "$")} over the last 12 months`, "cash");
  const last = yearlyGrowth(t, "revenue", 1);
  add(last !== null && last < -0.03, false, 8, "Revenue fell last year", () => `${pc(last)} in ${t.labels[n]}`, "income");

  const m0 = now.operatingMargin, m5 = was("operatingMargin"), step = m0 === null || m5 === null ? null : m0 - m5;
  add(step !== null && step >= 0.03, true, 7, "Wider operating margin", () => `${pc(m0)} now, ${pc(m5)} five years ago`, "ratios");
  add(step !== null && step <= -0.03, false, 7, "Narrower operating margin", () => `${pc(m0)} now, ${pc(m5)} five years ago`, "ratios");
  const s10 = yearlyGrowth(t, "sharesDiluted", 5), total = s10 === null ? null : (1 + s10) ** 5 - 1;
  add(total !== null && total <= -0.05, true, 6, "Fewer shares than before", () => `Share count down ${pc(-total!)} in five years, so each share owns more`, "income");
  add(total !== null && total >= 0.1, false, 7, "More shares than before", () => `Share count up ${pc(total)} in five years, so each share owns less`, "income");

  const net = ttm("netCash"), equity = ttm("equity");
  if (!lender) {
    add(net !== null && net > 0, true, 6, "More cash than debt", () => `${short(net, "$")} left after repaying all debt`, "health");
    add(now.netDebtToEbitda !== null && now.netDebtToEbitda > 4, false, 8, "A lot of debt for its profit", () => `Debt less cash is ${fixed(now.netDebtToEbitda, 1)} times EBITDA`, "health");
    add(equity !== null && equity <= 0, false, 6, "Owes more than it owns", () => `Shareholders' equity is ${short(equity, "$")}`, "balance");
    add(now.debtToEquity !== null && now.debtToEquity > 2, false, 5, "Relies on borrowing", () => `Debt is ${fixed(now.debtToEquity, 1)} times equity`, "health");
    add(kind !== "reit" && now.interestCover !== null && now.interestCover < 3, false, 8, "Profit barely covers interest", () => (now.interestCover! < 0 ? "Operations made a loss before interest was paid" : `Operating income covers interest ${fixed(now.interestCover, 1)} times`), "health");
    add(kind !== "reit" && now.currentRatio !== null && now.currentRatio < 1, false, 4, "Short-term bills exceed short-term assets", () => `Current ratio of ${fixed(now.currentRatio)}`, "health");
    const three = (k: string) => { const v = recent(t, k, 3); return v.length < 3 || v.some((x) => x === null) ? null : v.reduce<number>((a, b) => a + b!, 0); }, cash3 = three("freeCashFlow"), net3 = three("netIncome");
    add(kind !== "reit" && cash3 !== null && net3 !== null && net3 > 0 && cash3 > 0 && cash3 < net3 * 0.6, false, 6, "Less cash than profit", () => `Free cash flow was ${percent(cash3! / net3!, 0)} of net income over three years`, "cash");
  }
  add(d && d.raised >= 10, true, 8, "Dividend raised year after year", () => `${d!.raised} years in a row`, "dividends");
  add(d && d.paid12 > 0 && now.fcfPayout !== null && now.fcfPayout > 1 && !lender, false, 7, "Dividend is larger than free cash flow", () => `Paid out ${percent(now.fcfPayout, 0)} of free cash flow`, "dividends");
  add(d && d.compared >= 5 && d.cuts10 > 0 && d.inARow >= 1, false, 4, "Dividend has been lower at times", () => `${d!.cuts10} lower ${d!.cuts10 === 1 ? "year" : "years"} in the last 10`, "dividends");
  const u = usual.pe, gap = u && u.count >= 36 && u.median && now.pe ? now.pe / u.median - 1 : null;
  add(gap !== null && gap >= 0.3, false, 6, "P/E above its usual level", () => `${fixed(now.pe, 1)} now, ${fixed(u!.median, 1)} in the middle of its last 10 years`, "valuation");
  add(gap !== null && gap <= -0.2, true, 5, "P/E below its usual level", () => `${fixed(now.pe, 1)} now, ${fixed(u!.median, 1)} in the middle of its last 10 years`, "valuation");
  add(n + 1 > 0 && n + 1 < 5, false, 5, "Short history", () => `Only ${n + 1} ${n ? "years" : "year"} of statements to go on`, "income");
  const pick = (good: boolean) => facts.filter((f) => f.good === good).sort((a, b) => b.weight - a.weight).slice(0, 4);
  return { good: pick(true), careful: pick(false) };
}
