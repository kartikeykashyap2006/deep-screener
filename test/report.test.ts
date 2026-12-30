// Slips a full test of the site turned up, so they can't come back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { plainFundName } from "../pipeline/etf-classify.ts";
import { readRecent } from "../pipeline/recent.ts";
import { lastFour } from "../pipeline/metrics.ts";
import { unknownIn } from "../web/src/screens.ts";
import { matcher, readPrices } from "../pipeline/etf-build.ts";
import { insiderSummary, settle, type Deal } from "../pipeline/insiders.ts";
import { usualPayout } from "../pipeline/metrics.ts";
import { lastClose } from "../pipeline/prices.ts";
import { daysMissed, isTradingDay, openDay, pricesFinal } from "../shared/days.ts";
import type { Company, EarningsEvent, Table, UserData } from "../shared/types.ts";
import { mergeReports, toEvents } from "../worker/finnhub.ts";
import { toFilings } from "../worker/sec.ts";
import { buyers, step } from "../web/src/format.ts";
import { habit, nextExpected, nextResults } from "../web/src/market/dates.ts";
import { mentions, slips } from "../web/src/market/match.ts";
import { inDollars } from "../web/src/market/reports.ts";
import { isKnown } from "../web/src/screens.ts";
import { quartersOf, today } from "../web/src/stock/calc.ts";
import { moves } from "../web/src/stock/checks.ts";
import { landed } from "../web/src/storeMerge.ts";

const entry = (symbol: string, name: string) => ({ symbol, name, aliases: [], industry: "", years: 10 });

test("a foreign holding with a US company's number needs that company's name too", () => {
  const find = matcher([entry("ROP", "Roper Technologies, Inc."), entry("NVDA", "NVIDIA Corporation")], [], [], { "776696106": "ROP" }, new Set(), new Map([["CH1499059983", "ROP"]])).find;
  const held = (name: string, isin: string, cusip?: string) => find({ name, isin, cusip, asset: "EC", issuer: "CORP", country: isin.slice(0, 2), value: 1, weight: 0.01 });
  assert.equal(held("Roche Holding AG", "CH1499059983", "776696106"), undefined);
  assert.equal(held("Roche Holding AG", "CH1499059983"), undefined);
  assert.equal(held("ROPER TECHNOLOGIES INC", "US7766961061", "776696106"), "ROP");
});

test("a fund whose latest payouts are missing isn't one that pays nothing", () => {
  const day = 86400, now = Date.UTC(2026, 11, 24) / 1000, fund = (paid: number[]) => readPrices({ chart: { result: [{
    meta: { regularMarketPrice: 100, regularMarketTime: now, currency: "USD" }, timestamp: Array.from({ length: 60 }, (_, i) => now - (59 - i) * 30 * day),
    indicators: { quote: [{ close: Array(60).fill(100) }], adjclose: [{ adjclose: Array(60).fill(100) }] }, events: { dividends: Object.fromEntries(paid.map((ago) => [now - ago * day, { date: now - ago * day, amount: 1 }])) },
  }] } } as never, Date.UTC(2026, 11, 24) / 1000);
  assert.equal(fund([370, 460, 550]).dividendYield, null); assert.equal(fund([370, 460, 550]).payoutsMissing, true);
  assert.equal(fund([]).dividendYield, 0);
  assert.ok(fund([20, 110, 200, 290]).dividendYield! > 0.03);
});

test("signs the exchange's list has lost come back", () => {
  assert.equal(plainFundName("Bloomberg 1a??10 Year TIPS ETF"), "Bloomberg 1-10 Year TIPS ETF");
  assert.equal(plainFundName("MicroSectors -3? Short ETNs"), "MicroSectors -3x Short ETNs");
  assert.equal(plainFundName("Vanguard S&P 500 ETF"), "Vanguard S&P 500 ETF");
});

test("five dividend payments in twelve months don't raise the payout", () => {
  assert.equal(usualPayout(11.23e9, 8.8e9, 2.1, 4.3e9), 2.1 * 4.3e9);
  assert.equal(usualPayout(9.1e9, 8.8e9, 2.1, 4.3e9), 9.1e9);
  // Really paid out more, also by the dividend itself.
  assert.equal(usualPayout(14e9, 8.8e9, 3.2, 4.3e9), 14e9);
  assert.equal(usualPayout(5e9, null, 2, 1e9), 5e9);
});

test("a bank's many offers don't push out its reports", () => {
  const form = [...Array(900).fill("424B2"), "10-Q", ...Array(300).fill("FWP"), "10-K"], n = form.length;
  const rows = toFilings(1, { filings: { recent: { form, accessionNumber: form.map((_, i) => `0000000001-26-${String(i).padStart(6, "0")}`), primaryDocument: Array(n).fill("a.htm"), filingDate: Array(n).fill("2026-01-02"), reportDate: Array(n).fill(""), acceptanceDateTime: Array(n).fill("2026-01-02T00:00:00Z"), items: Array(n).fill(""), primaryDocDescription: Array(n).fill("") } } });
  assert.deepEqual(rows.map((r) => r.form).filter((f) => f.startsWith("10-")), ["10-Q", "10-K"]);
  assert.ok(rows.length < 100);
});

test("market holidays aren't days to report", () => {
  assert.equal(isTradingDay("2027-01-18"), false); assert.equal(isTradingDay("2027-01-19"), true); assert.equal(isTradingDay("2027-01-16"), false);
  assert.equal(openDay("2027-02-15"), "2027-02-16"); assert.equal(openDay("2027-02-12"), "2027-02-12");
  assert.deepEqual(nextExpected("2027-01-18b", "2026-12-30"), { date: "2027-01-19", when: "before" });
  // Christmas Day and a weekend in between don't count as missed.
  assert.equal(daysMissed("2026-12-24", "2026-12-29"), 1); assert.equal(daysMissed("2026-12-24", "2026-12-31"), 3); assert.equal(daysMissed("2026-12-29", "2026-12-30"), 0);
});

test("every page shows the same next results", () => {
  const own = "2027-01-12b 2027-04-13b", listed = [{ date: "2027-01-14", when: "after" as const, epsActual: null }];
  assert.deepEqual(nextResults(listed, own, "2026-12-30"), { date: "2027-01-14", when: "before", sure: true });
  assert.deepEqual(nextResults([], own, "2026-12-30"), { date: "2027-01-12", when: "before", sure: false });
  assert.deepEqual(nextResults(undefined, "", "2026-12-30"), null);
  assert.equal(habit(undefined, "2027-01-14"), "");
});

test("estimates in another currency are left out", () => {
  const e: EarningsEvent = { symbol: "KSPI", date: "2027-02-20", when: "", epsEstimate: 1500, epsActual: null, revenueEstimate: 1.23e12, revenueActual: null };
  assert.equal(inDollars(e, 8e9).revenueEstimate, null); assert.equal(inDollars(e, 8e9).epsEstimate, null);
  assert.equal(inDollars({ ...e, revenueEstimate: 2.2e9 }, 8e9).revenueEstimate, 2.2e9);
  assert.equal(inDollars(e, null).revenueEstimate, 1.23e12);
});

test("Berkshire's B share gets its own earnings per share", () => {
  const [e] = toEvents({ earningsCalendar: [{ symbol: "BRK.B", date: "2027-02-20", epsEstimate: 9253.77, epsActual: null }] });
  assert.ok(Math.abs(e.epsEstimate! - 6.169) < 0.001);
  assert.equal(mergeReports("BRK-B", [], [{ period: "2026-09-30", actual: 9000, estimate: 5, year: 2026, quarter: 3 }])[0].epsActual, 6);
  assert.equal(toEvents({ earningsCalendar: [{ symbol: "NVR", date: "2027-01-28", epsEstimate: 120 }] })[0].epsEstimate, 120);
});

test("getting out of a loss isn't a year of growth, as in the screener", () => {
  const t = { ends: ["2022-12-31", "2023-12-31", "2024-12-31"], labels: ["2022", "2023", "2024"], rows: { epsDiluted: [-0.27, 2.9, 5.5] } } as unknown as Table;
  assert.deepEqual(moves(t, "epsDiluted"), [null, 0, 1]);
});

test("a filter without a readable number can't be applied", () => {
  assert.equal(isKnown({ type: "years", id: "revenue", test: "grew", than: NaN, atLeast: 5, of: 10 }), false);
  assert.equal(isKnown({ type: "years", id: "revenue", test: "grew", than: -0.05, atLeast: 5, of: 10 }), true);
});

test("a change the server has already saved is recognised", () => {
  const sent = { updatedAt: 5, watchlists: [{ id: "main", name: "W", symbols: ["KO"] }] } as unknown as UserData;
  assert.ok(landed(sent, { ...sent, updatedAt: 9 })); assert.ok(!landed({ ...sent, watchlists: [] }, sent)); assert.ok(!landed(null, sent));
});

test("a slip in a big company's name still finds it", () => {
  const list = [entry("AAPL", "Apple Inc."), entry("APLE", "Apple Hospitality REIT, Inc."), entry("SPLS", "Staples, Inc.")];
  assert.equal(slips(list, "aple")[0].symbol, "AAPL");
});

test("news counts only when it mentions the company", () => {
  const says = (title: string, symbol: string, name: string) => mentions({ title }, symbol, name);
  assert.ok(says("Apple's new phone sells well", "AAPL", "Apple Inc.")); assert.ok(says("iPhone sales rise", "AAPL", "Apple Inc.")); assert.ok(!says("Three chip stocks to watch", "AAPL", "Apple Inc."));
  assert.ok(says("Coke raises prices", "KO", "The Coca-Cola Company")); assert.ok(!says("American Airlines cuts routes", "AXP", "American Express Company"));
  assert.ok(!says("What to know about F-series bonds", "F", "Ford Motor Company")); assert.ok(says("Shares of (F) slip", "F", "Ford Motor Company"));
});

test("small steps on a comparison keep their decimals", () => {
  assert.deepEqual([0, 0.002, 0.005, 0.0025, 0.1, -0.05].map(step), ["0%", "+0.2%", "+0.5%", "+0.25%", "+10%", "-5%"]);
});

test("one seller found in two sources is one person", () => {
  const deal = (owner: string, date: string): Deal => ({ cik: 1, date, filed: date, owner, name: "A", role: "Director", far: false, buy: false, shares: 100, value: 1000, planned: false, accn: date, fix: false });
  const own = insiderSummary(settle([deal("1214156", "2026-04-01"), deal("0001214156", "2026-10-01")]), "2026-12-30");
  assert.deepEqual(own.years?.sellers, [1]);
});

const yearly = { labels: ["FY 2025"], ends: ["2025-12-31"], rows: { revenue: [400], netIncome: [100], epsDiluted: [10] } };
const line = (type: string, points: [string, number][], currencyCode = "TWD") => ({ meta: { type: [type] }, [type]: points.map(([asOfDate, raw]) => ({ asOfDate, currencyCode, reportedValue: { raw } })) });
const yahooQuarters = (year = 100, currency = "TWD") => ({ timeseries: { result: [
  line("annualNetIncome", [["2025-12-31", year]], currency), line("annualOperatingRevenue", [["2025-12-31", 400]], currency),
  line("quarterlyNetIncome", [["2025-09-30", 26], ["2025-12-31", 30], ["2026-03-31", 35], ["2026-06-30", 40], ["2026-09-30", 45]], currency),
  line("quarterlyOperatingRevenue", [["2025-09-30", 100], ["2025-12-31", 110], ["2026-03-31", 120], ["2026-06-30", 130], ["2026-09-30", 140]], currency),
] } });
test("a foreign company's newer quarters count only when they fit its own report", () => {
  const r = readRecent(yahooQuarters(), yearly, "2025-12-31", "TWD", 10)!;
  assert.deepEqual(r.ends.length, 5); assert.deepEqual(lastFour(r), { end: "2026-09-30", eps: 15, revenue: 500 });
  assert.equal(readRecent(yahooQuarters(130), yearly, "2025-12-31", "TWD", 10), null, "another yearly profit");
  assert.equal(readRecent(yahooQuarters(100, "USD"), yearly, "2025-12-31", "TWD", 10), null, "another currency");
  assert.equal(readRecent(yahooQuarters(), yearly, "2026-09-30", "TWD", 10), null, "nothing newer");
  assert.equal(readRecent(yahooQuarters(), yearly, "2025-12-31", "TWD", 90), null, "another kind of share");
  const gap = yahooQuarters(); (gap.timeseries.result[2] as any).quarterlyNetIncome.splice(2, 1);
  assert.equal(readRecent(gap, yearly, "2025-12-31", "TWD", 10), null, "a quarter is missing");
  assert.deepEqual(quartersOf({ ends: ["2026-03-31", "2026-06-30", "2026-10-03"], netIncome: [1, 1, 1], eps: [1, 1, 1] }).labels, ["Q1 2026", "Q2 2026", "Q3 2026"]);
});
test("a link says which filters it lost", () => {
  assert.deepEqual(unknownIn(new URLSearchParams("pe=..20&foo=1..2&marketCap=abc&sector=Technology&sort=pe&view=mine")), ["foo=1..2", "marketCap=abc"]);
});
test("a fund and a person aren't counted as the same thing", () => {
  assert.equal(buyers(2, 1), "2 people and 1 fund or large owner"); assert.equal(buyers(0, 2), "2 funds or large owners"); assert.equal(buyers(1, 0), "1 person");
});

test("the stock page uses the newer quarters for P/E, P/S and the payout ratio, and leaves the rest alone", () => {
  const table = (rows: Record<string, number[]>, end = "2025-12-31") => ({ labels: ["FY 2025"], ends: [end], rows });
  const rows = { revenue: [400], netIncome: [100], epsDiluted: [10], sharesDiluted: [10], equity: [500] };
  const c = { symbol: "X", shares: 10, annual: table(rows), ttm: table(rows), quarterly: { labels: [], ends: [], rows: {} } } as unknown as Company;
  const recent = { ends: ["2026-03-31", "2026-06-30", "2026-09-30", "2026-12-31"], netIncome: [50, 50, 50, 50], eps: [5, 5, 5, 5], revenue: [200, 200, 200, 200] };
  const before = today(c, 100, 4), after = today({ ...c, recent }, 100, 4);
  assert.deepEqual([before.pe, before.ps, before.payout], [10, 2.5, 0.4]);
  assert.deepEqual([after.pe, after.ps, after.payout, after.eps, after.roe], [5, 1.25, 0.2, 10, before.roe]);
});

test("prices saved before the market closed are downloaded again", () => {
  const at = (iso: string) => Date.parse(iso), final = (iso: string) => new Date(pricesFinal(at(iso))).toISOString().slice(0, 16);
  assert.equal(final("2026-12-30T22:37:00Z"), "2026-12-30T21:30", "after the close");
  assert.equal(final("2026-12-30T16:00:00Z"), "2026-12-29T21:30", "while it is open");
  assert.equal(final("2026-12-31T02:58:00Z"), "2026-12-30T21:30", "a late start");
  assert.equal(final("2026-12-28T04:00:00Z"), "2026-12-24T21:30", "Christmas and a weekend");
  assert.equal(final("2026-07-14T23:00:00Z"), "2026-07-14T20:30", "summer time");
});
test("a day that hasn't ended has no closing price", () => {
  const start = Date.UTC(2026, 11, 30, 14, 30) / 1000, end = start + 6.5 * 3600, before = start - 86400;
  const chart = (stamps: number[], now: number, regular = { start, end }) => ({ chart: { result: [{ timestamp: stamps, meta: { regularMarketTime: now, currentTradingPeriod: { regular } } }] } });
  assert.equal(lastClose(chart([before, start], start + 5000)), "2026-12-29", "open");
  assert.equal(lastClose(chart([before, start], end)), "2026-12-30", "closed");
  assert.equal(lastClose(chart([before], before + 6.5 * 3600)), "2026-12-29", "before the opening");
  assert.equal(lastClose(null), null);
});
