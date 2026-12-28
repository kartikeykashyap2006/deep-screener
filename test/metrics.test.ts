import assert from "node:assert/strict";
import test from "node:test";
import { METRICS, SERIES } from "../shared/metrics.ts";
import type { Table } from "../shared/types.ts";
import { agreeOnShares, cagr, changes, computeMetrics, dividendYears, magicRanks, monthsBefore, passes, piotroski, priceNear, regularDividends, rsi, streak, yearColumns, type Input } from "../pipeline/metrics.ts";

const close = (a: number | null | undefined, b: number, slack = 1e-9) => assert.ok(a != null && Math.abs(a - b) < slack, `${a} is not ${b}`);
const table = (ends: string[], rows: Table["rows"]): Table => ({ labels: ends, ends, rows });
const yearEnds = (n: number, last = 2025) => Array.from({ length: n }, (_, i) => `${last - n + 1 + i}-12-31`);
const grow = (n: number, start: number, by: number) => Array.from({ length: n }, (_, i) => start * by ** i);
const blank = { quarterly: table([], {}), shares: null, sector: "Technology", monthly: null, daily: null, dividends: null, market: null, today: "2026-06-30" };
const run = (rows: Table["rows"], extra: Partial<Input> = {}) => {
  const n = Object.values(rows)[0].length, annual = table(yearEnds(n), rows);
  return computeMetrics({ ...blank, annual, ttm: table(["2025-12-31"], Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, [r.at(-1)!]]))), ...extra });
};
const dailyAt = (price: number, n = 260) => Array.from({ length: n }, (_, i) => ({ date: new Date(Date.UTC(2026, 5, 30) - (n - 1 - i) * 1.4 * 864e5).toISOString().slice(0, 10), close: price, high: price * 1.1, low: price * 0.9, volume: 1000 }));
const monthlyAt = (price: number, from: number) => Array.from({ length: (2026 - from) * 12 + 6 }, (_, i) => ({ date: new Date(Date.UTC(from, i, 1)).toISOString().slice(0, 10), close: price }));

test("fiscal years line up newest first, with a blank where a year is missing", () => {
  assert.deepEqual(yearColumns(["2022-12-31", "2024-12-31", "2025-12-31"]), [2, 1, null, 0]);
  assert.deepEqual(yearColumns(["2023-01-28", "2024-02-03", "2025-02-01"]), [2, 1, 0]);
  // June to December year ends: 18 months is no year at all.
  const moved = yearColumns(["2022-06-30", "2023-06-30", "2024-12-31"]);
  assert.equal(moved[0], 2); assert.equal(moved[1], null);
});
test("growth needs a positive figure at both ends, exactly n years apart", () => {
  close(cagr([200, 1, 1, 100], 3), 2 ** (1 / 3) - 1);
  assert.equal(cagr([200, 1, 1, -5], 3), null);
  assert.equal(cagr([-200, 1, 1, 5], 3), null);
  assert.equal(cagr([200, 1, 1], 3), null);
});
test("ten yearly changes need eleven years", () => {
  assert.equal(changes(grow(11, 1, 1.1).reverse(), 10), 10);
  assert.equal(changes(grow(10, 1, 1.1).reverse(), 10), null);
  assert.equal(changes([3, 2, null, 1], 3), null);
  assert.equal(passes([1, -1, 1], 3, (n) => n > 0), 2);
});
test("a smaller loss or a rise from a loss or zero is not growth, but still counts as a year", () => {
  assert.equal(changes([3, 2, 1, -2, -5], 4), 2); // -2 to 1 and -5 to -2 are misses
  assert.equal(changes([2, 1, 0], 2), 1);
  assert.equal(changes([-5, -2, 1], 2, false), 2);
  const n = 11, v = run({ revenue: [...Array(9).fill(0), 5, 6], epsDiluted: [-9, -8, -7, -6, -5, -4, -3, -2, 1, 2, 3] }).values;
  assert.equal(v.epsUpYears10, 2); assert.equal(v.revenueUpYears10, 1); assert.equal(v.revenueStreak, 1); assert.equal(v.yearsOfData, n);
});
test("streaks stop at a miss or a gap", () => {
  const up = (n: number, b: number | null) => b !== null && n > b;
  assert.equal(streak([5, 4, 3, null, 1], up), 2);
  assert.equal(streak([5, 6], up), 0);
  assert.equal(streak([null, 6], up), null);
});
test("a steady company scores on every long-run count", () => {
  const n = 12, { values: v } = run({ revenue: grow(n, 100, 1.1), netIncome: grow(n, 20, 1.1), epsDiluted: grow(n, 2, 1.1), freeCashFlow: grow(n, 15, 1.1), equity: Array(n).fill(50), sharesDiluted: Array(n).fill(10) });
  assert.equal(v.revenueUpYears10, 10); assert.equal(v.epsUpYears10, 10); assert.equal(v.roe15Years10, 10); assert.equal(v.fcfYears10, 10);
  assert.equal(v.revenueStreak, 11); assert.equal(v.profitStreak, 12);
  close(v.revenueCagr10, 0.1); close(v.revenueWorstYear, 0.1); assert.equal(v.revenueCagr15, null); assert.equal(v.sharesDownYears10, 0);
});
test("negative equity gives no ROE and counts as a miss", () => {
  const { values: v, series } = run({ revenue: Array(11).fill(100), netIncome: Array(11).fill(20), equity: [...Array(8).fill(50), -5, -5, -5] });
  assert.equal(v.roe, null); assert.equal(series.roe[0], null); assert.equal(v.roe15Years10, 7);
});
test("price ratios: P/E from EPS, blank for a loss, and from profit when there is no EPS", () => {
  const rows = { revenue: [100, 100], netIncome: [20, 25], epsDiluted: [2, 2.5], sharesDiluted: [10, 10], equity: [100, 100] }, extra = { shares: 10, daily: dailyAt(50) };
  const a = run(rows, extra).values;
  close(a.marketCap, 500); close(a.pe, 20); close(a.ps, 5); close(a.pb, 5); close(a.earningsYield, 0.05);
  assert.equal(run({ ...rows, epsDiluted: [2, -2.5], netIncome: [20, -25] }, extra).values.pe, null);
  const { epsDiluted, ...none } = rows;
  close(run(none, extra).values.pe, 20);
  // Berkshire reports EPS for a share worth 1,500 of the ones we price.
  close(run({ ...rows, epsDiluted: [3000, 3750] }, extra).values.pe, 20);
});
test("foreign figures turn into dollars, and an unknown share ratio leaves price ratios blank", () => {
  const rows = { revenue: [1000, 1000], netIncome: [100, 100], epsDiluted: [10, 10], sharesDiluted: [10, 10] };
  const v = run(rows, { shares: 10, usdRate: 0.5, adrRatio: 2, daily: dailyAt(50) }).values;
  close(v.revenue, 500); close(v.marketCap, 250); close(v.pe, 5); close(v.ps, 0.5);
  const u = run(rows, { shares: 10, usdRate: 0.5, adrRatio: null, daily: dailyAt(50) }).values;
  assert.equal(u.marketCap, null); assert.equal(u.pe, null); assert.equal(u.ps, null); close(u.revenue, 500); close(u.price, 50);
});
test("ROIC taxes operating profit and nets out cash; unknown debt stays unknown", () => {
  const rows = { revenue: [100, 100], operatingIncome: [20, 20], pretaxIncome: [20, 20], incomeTax: [5, 5], equity: [80, 80], totalDebt: [40, 40], cashAndInvestments: [20, 20], totalAssets: [150, 150] };
  close(run(rows).values.roic, 15 / 100);
  const { totalDebt, ...bare } = rows;
  close(run(bare).values.roic, 15 / 60); // no debt and no interest: debt is zero
  assert.equal(run({ ...bare, interestExpense: [3, 3] }).values.roic, null);
});
test("debt listed only in the yearly report is not read as no debt", () => {
  const annual = table(["2025-12-31"], { totalDebt: [40], totalAssets: [150], equity: [80] }), ttm = table(["2026-06-30"], { totalAssets: [150], equity: [80], cashAndInvestments: [20] });
  close(computeMetrics({ ...blank, annual, ttm }).values.debtToEquity, 0.5);
  close(computeMetrics({ ...blank, annual: table(["2025-12-31"], { totalAssets: [150] }), ttm }).values.debtToEquity, 0);
});
test("a foreign company's own cash flow fills in dividends the price list misses, but a stopped one stays stopped", () => {
  const rows = { revenue: [1000, 1000], netIncome: [100, 100], dividendsPaid: [50, 50] };
  const at = (dividends: { date: string; amount: number }[], profit = 100) => run({ ...rows, netIncome: [profit, profit] }, { shares: 10, usdRate: 1, adrRatio: 1, daily: dailyAt(50), monthly: monthlyAt(50, 2015), dividends }).values.dividendYield;
  close(at([{ date: "2026-05-01", amount: 0.01 }]), 0.1);
  assert.ok(!at([{ date: "2025-04-20", amount: 5 }], -100));
});
test("figures older than 18 months give no ratios", () => {
  const out = run({ revenue: [1, 2], netIncome: [1, 2] }, { today: "2027-09-30" });
  assert.equal(out.values.revenue, undefined); assert.deepEqual(out.series, {}); assert.equal(out.values.yearsOfData, 2);
});
test("a price that stopped updating is dropped", () => {
  assert.equal(run({ revenue: [1, 2] }, { today: "2026-08-15", daily: dailyAt(50), shares: 5 }).values.price, undefined);
});
test("Piotroski needs eight of its nine checks", () => {
  const now: Record<string, number> = { netIncome: 10, totalAssets: 100, operatingCashFlow: 15, longDebt: 10, currentAssets: 30, currentLiabilities: 10, sharesDiluted: 9, grossProfit: 50, revenue: 100 };
  const was = { netIncome: 5, totalAssets: 100, operatingCashFlow: 6, longDebt: 20, currentAssets: 20, currentLiabilities: 10, sharesDiluted: 10, grossProfit: 40, revenue: 90 };
  const get = (o: Record<string, number>) => (k: string) => o[k] ?? null;
  assert.equal(piotroski(get(now), get(was)), 9);
  const { grossProfit, ...eight } = now;
  assert.equal(piotroski(get(eight), get(was)), 8);
  const { currentAssets, ...seven } = eight;
  assert.equal(piotroski(get(seven), get(was)), null);
});
test("Altman Z follows the formula and skips financial companies", () => {
  const rows = { totalAssets: [100, 100], currentAssets: [50, 50], currentLiabilities: [20, 20], retainedEarnings: [30, 30], operatingIncome: [10, 10], totalLiabilities: [40, 40], revenue: [120, 120] };
  close(run(rows, { shares: 2, daily: dailyAt(100) }).values.altmanZ, 1.2 * 0.3 + 1.4 * 0.3 + 3.3 * 0.1 + 0.6 * 5 + 1.2);
  assert.equal(run(rows, { shares: 2, daily: dailyAt(100), sector: "Financials" }).values.altmanZ, null);
});
test("specials and stray extra payments are left out; a bigger yearly final payment is kept", () => {
  const q = (y: number, a: number) => ["02", "05", "08", "11"].map((m) => ({ date: `${y}-${m}-05`, amount: a }));
  const list = [...q(2023, 1), { date: "2023-12-20", amount: 15 }, ...q(2024, 1.1), { date: "2024-06-01", amount: 1.7 }, ...q(2025, 1.2)];
  assert.deepEqual(regularDividends(list).length, 12);
  const uneven = [2022, 2023, 2024, 2025].flatMap((y) => [{ date: `${y}-04-10`, amount: 3 }, { date: `${y}-09-10`, amount: 1 }]);
  assert.equal(regularDividends(uneven).length, 8);
});
test("a payment slipping past New Year is not a cut", () => {
  const d = (date: string) => ({ date, amount: 1 });
  const list = [d("2023-01-02"), d("2023-04-01"), d("2023-07-01"), d("2023-10-01"), d("2024-01-02"), d("2024-04-01"), d("2024-07-01"), d("2024-10-01"), d("2024-12-31"), d("2025-04-01"), d("2025-07-01"), d("2025-10-01")];
  assert.deepEqual(dividendYears(list, "2022-06-01", "2026-06-30"), [4, 4, 4]);
});
test("dividend streak ignores the unfinished year", () => {
  const paid = [2020, 2021, 2022, 2023, 2024, 2025, 2026].flatMap((y) => ["02", "05", "08", "11"].filter((m) => y < 2026 || m < "07").map((m) => ({ date: `${y}-${m}-05`, amount: 1 + (y - 2020) / 10 })));
  const v = run({ revenue: [1, 1], epsDiluted: [10, 10] }, { dividends: paid, monthly: monthlyAt(50, 2019), daily: dailyAt(50) }).values;
  assert.equal(v.dividendYearsGrown, 5); assert.equal(v.dividendYearsPaid, 6); close(v.dividendYield, 6.2 / 50); close(v.payoutRatio, 0.62); close(v.dividendCagr5, 1.5 ** 0.2 - 1);
});
test("RSI is 100 in a straight rise and about 50 when moves cancel out", () => {
  assert.equal(rsi(grow(60, 100, 1.01)), 100);
  close(rsi(Array.from({ length: 200 }, (_, i) => 100 + (i % 2))), 50, 4);
});
test("month arithmetic and year-end prices", () => {
  assert.equal(monthsBefore("2026-03-31", 1), "2026-02-28");
  assert.equal(monthsBefore("2026-12-24", 120), "2016-12-24");
  const bars = [{ date: "2025-08-01", close: 1 }, { date: "2025-09-01", close: 2 }, { date: "2025-10-01", close: 3 }];
  assert.equal(priceNear(bars, "2025-09-27"), 2); assert.equal(priceNear(bars, "2025-10-03"), 2); assert.equal(priceNear(bars, "2027-01-01"), null);
});
test("share counts: an outlier loses to the sources that agree", () => {
  assert.equal(agreeOnShares([1000, 1010, 990]), 1000);
  assert.equal(agreeOnShares([1, 1000, 1010]), 1000);
  assert.equal(agreeOnShares([5, 1000]), 5);
  assert.equal(agreeOnShares([null, 7]), 7);
});
test("joint rank favours cheap and good, and skips banks and small companies", () => {
  const r = (cap: number, income: number, roic: number, sector = "Technology") => ({ cap, ev: cap, income, roic, sector });
  assert.deepEqual(magicRanks([r(2e9, 1e8, 0.1), r(2e9, 4e8, 0.4), r(2e9, 4e8, 0.4, "Financials"), r(5e8, 4e8, 0.4)]), [2, 1, null, null]);
});
test("every metric and series id is unique", () => {
  assert.equal(new Set(METRICS.map((m) => m.id)).size, METRICS.length);
  assert.equal(new Set(SERIES.map((s) => s.id)).size, SERIES.length);
});

test("dividend years cope with a slipped date and gaps in old lists, but not with real cuts", () => {
  const pay = (year: number, ...amounts: number[]) => amounts.map((amount, i) => ({ date: `${year}-${String(i * 2 + 1).padStart(2, "0")}-10`, amount }));
  const at = (list: ReturnType<typeof pay>, first: number, today: string) => dividendYears(list, `${first}-01`, today).map((v) => Number(v.toFixed(2)));
  assert.deepEqual(at([...pay(2001, 1, 1, 1, 1), ...pay(2002, 1.1, 1.1, 1.1, 1.1, 1.1), ...pay(2003, 1.2, 1.2, 1.2, 1.2)], 2001, "2004-05-01"), [4.8, 4.4, 4]);
  assert.deepEqual(at([...pay(1969, 1, 1, 1, 1), ...pay(1970, 1.1, 1.1, 1.1), ...pay(1971, 1.2, 1.2, 1.2, 1.2)], 1969, "1972-05-01"), [4.8, 4.4, 4]);
  // A small top-up in June is part of the year's total.
  assert.deepEqual(at([...pay(2000, 1, 1, 1, 1), ...pay(2001, 1, 1, 0.05, 1.1, 1.1), ...pay(2002, 1.1, 1.1, 1.1, 1.1)], 2000, "2003-05-01"), [4.4, 4.25, 4]);
  const old = [...pay(1982, 2, 2, 2, 2), ...pay(1983, 1, 2.1, 2.1, 2.1)];
  assert.equal(regularDividends(old)[4].amount, 2); assert.equal(regularDividends(old.map((d) => ({ ...d, date: d.date.replace("198", "201") })))[4].amount, 1);
  assert.deepEqual(at([...pay(2008, 1, 1, 1, 1), ...pay(2009, 1, 1, 1), ...pay(2010, 1, 1, 1, 1)], 2008, "2011-05-01"), [4, 3, 4]);
});

test("a loss per share stands although the company as a whole made a profit", () => {
  const v = run({ netIncome: [8, 9], epsDiluted: [-0.3, -0.28], revenue: [100, 110], totalAssets: [500, 500] }, { shares: 187, daily: dailyAt(38) }).values;
  assert.equal(v.pe, null); close(v.earningsYield, -0.28 / 38);
});
test("where only half-years are filed, growth compares the last two full years", () => {
  const annual = table(["2025-03-31", "2026-03-31"], { revenue: [100, 116], equity: [50, 60], netIncome: [5, 6] }), ttm = table(["2026-09-30"], { revenue: [130], equity: [70], netIncome: [7] });
  const v = computeMetrics({ ...blank, today: "2026-12-26", annual, ttm }).values;
  close(v.revenueGrowth, 0.16); close(v.roe, 0.1); // no balance from exactly a year ago, so the latest one alone
});

test("figures that can't be true are left blank", () => {
  const v = run({ revenue: [100, -20], netIncome: [5, 5], buybacks: [0, -30] }, { shares: 10, daily: dailyAt(1), monthly: monthlyAt(1, 2020), dividends: [{ date: "2026-05-01", amount: 8000 }] }).values;
  assert.deepEqual([v.revenueGrowth, v.buybackYield, v.dividendYield, v.dividendPerShare], [null, null, null, null]);
  const halted = run({ revenue: [100, 120] }, { daily: dailyAt(5).map((d) => ({ ...d, volume: 0 })) }).values;
  assert.deepEqual([halted.price, halted.fromHigh52, halted.rsi14], [5, null, null]);
});
test("a company whose reports are years old still shows its size, from the exchange's share count", () => {
  const annual = table(["2022-12-31"], { revenue: [100] }), v = computeMetrics({ ...blank, annual, ttm: annual, shares: 50, daily: dailyAt(2) }).values;
  assert.deepEqual([v.marketCap, v.pe ?? null], [100, null]);
});
