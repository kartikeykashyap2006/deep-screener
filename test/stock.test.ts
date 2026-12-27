import assert from "node:assert/strict";
import test from "node:test";
import type { Company, Table } from "../shared/types.ts";
import { altman, areas, passed, piotroski, standouts } from "../web/src/stock/checks.ts";
import { dividendRecord, today, figureAt, inDollars, knownFigures, median, multipleHistory, special, summarise, withShares, yearlyGrowth, type Points } from "../web/src/stock/calc.ts";

const table = (ends: string[], rows: Table["rows"]): Table => ({ labels: ends, ends, rows });
const none = table([], {});
const company = (more: Partial<Company>): Company => ({ symbol: "T", name: "Test", exchange: "NYSE", industry: "Beverages", cik: 1, aliases: [], shares: 100, annual: none, quarterly: none, ttm: none, ...more });
const day = (iso: string) => Date.parse(iso);

test("growth a year needs both ends to be positive and the right distance apart", () => {
  const t = table(["2020-12-31", "2023-12-31", "2025-12-31"], { a: [100, 110, 121], b: [-5, 1, 10] });
  assert.ok(Math.abs(yearlyGrowth(t, "a", 2)! - (1.1 ** 0.5 - 1)) < 1e-9);
  assert.equal(yearlyGrowth(t, "b", 5), null);
  assert.equal(yearlyGrowth(t, "a", 3), null);
});
test("figures only count once they were public", () => {
  const list = knownFigures(company({ annual: table(["2023-12-31", "2024-12-31"], { epsDiluted: [4, 5] }) }));
  assert.equal(figureAt(list, "epsDiluted", day("2025-02-01")), 4);
  assert.equal(figureAt(list, "epsDiluted", day("2025-04-01")), 5);
  assert.equal(figureAt(list, "epsDiluted", day("2026-12-01")), null);
});
test("the P/E line has a gap while earnings are negative", () => {
  const c = company({ annual: table(["2022-12-31", "2023-12-31"], { epsDiluted: [2, -1] }) });
  const points: Points = [[day("2023-06-01") / 1000, 40], [day("2024-06-01") / 1000, 30]];
  assert.deepEqual(multipleHistory("pe", points, knownFigures(c), []).map((m) => m.value), [20, null]);
});
test("summary gives the middle and how many months were higher", () => {
  const now = day("2026-01-01"), history = [10, 20, 30, 40, null].map((value, i) => ({ time: now - i * 30 * 86400e3, price: 1, value }));
  const s = summarise(history, 5, 15, now);
  assert.equal(s.median, 25); assert.equal(s.below, 0.75); assert.equal(s.blank, 1);
  assert.equal(median([]), null);
});
test("foreign figures become dollars per US-listed share, and stay blank without a share ratio", () => {
  const annual = table(["2025-12-31"], { epsDiluted: [50], revenue: [1000], sharesDiluted: [500] });
  const c = company({ currency: "TWD", usdRate: 0.03, adrRatio: 5, shares: 500, annual });
  const d = inDollars(c);
  assert.ok(Math.abs(d.annual.rows.epsDiluted[0]! - 7.5) < 1e-9);
  assert.equal(d.shares, 100); assert.equal(d.annual.rows.revenue[0], 30);
  const blank = inDollars({ ...c, adrRatio: null });
  assert.equal(blank.shares, null); assert.equal(blank.annual.rows.epsDiluted[0], null); assert.equal(blank.annual.rows.revenue[0], 30);
});
test("share counts in another class are dropped, and missing ones come from dividends", () => {
  const ends = ["2025-12-31"];
  const other = withShares(company({ shares: 2_000_000, annual: table(ends, { sharesBasic: [1500], epsDiluted: [900], netIncome: [100] }) })).company;
  assert.equal(other.annual.rows.sharesDiluted[0], null); assert.equal(other.annual.rows.epsDiluted[0], null);
  const paid = withShares(company({ annual: table(ends, { dividendsPaid: [220], netIncome: [550] }) }), [[day("2025-03-01") / 1000, 1], [day("2025-09-01") / 1000, 1]]);
  assert.equal(paid.estimated, true); assert.equal(paid.company.annual.rows.sharesDiluted[0], 110); assert.equal(paid.company.annual.rows.epsDiluted[0], 5);
});
test("banks, insurers and property trusts are recognised, brokers of insurance are not", () => {
  const kind = (industry: string) => special({ industry, annual: none });
  assert.deepEqual(["National Commercial Banks", "Life Insurance", "Real Estate Investment Trusts", "Insurance Agents, Brokers & Service", "Beverages"].map(kind), ["bank", "insurer", "reit", null, null]);
});

const two = ["2024-12-31", "2025-12-31"];
const strong = company({
  annual: table(two, { netIncome: [10, 20], operatingCashFlow: [15, 30], totalAssets: [100, 100], longDebt: [20, 10], currentAssets: [30, 40], currentLiabilities: [20, 20], sharesDiluted: [100, 99], revenue: [100, 120], grossProfit: [40, 54] }),
});
test("Piotroski gives 9 to a company that improves on everything, and leaves gaps unanswered", () => {
  assert.equal(piotroski(strong).filter((x) => x.pass).length, 9);
  const { longDebt: _, ...rows } = strong.annual.rows;
  assert.equal(piotroski({ ...strong, annual: { ...strong.annual, rows } }).find((x) => x.name === "No more long-term debt")!.pass, null);
});
test("a net interest line makes a bank only of a lender", () => {
  const side = (sector: string, net: number) => special({ industry: "Payments", sector, annual: table(["2025-12-31"], { netInterestIncome: [net], revenue: [100] }) });
  assert.deepEqual([side("Financials", 24), side("Financials", 1), side("Technology", 24)], ["bank", null, null]);
});
test("Altman Z follows the published weights and is not given for banks", () => {
  const ttm = table(["2025-12-31"], { totalAssets: [100], currentAssets: [50], currentLiabilities: [30], retainedEarnings: [40], operatingIncome: [10], totalLiabilities: [50], revenue: [120] });
  const z = altman(company({ ttm }), 200);
  assert.ok(Math.abs(z.score! - (0.24 + 0.56 + 0.33 + 2.4 + 1.2)) < 1e-9); assert.equal(z.zone, "safer");
  const bank = altman(company({ ttm, industry: "Banks" }), 200);
  assert.equal(bank.score, null); assert.ok(bank.why);
});
test("dividend record: raises in a row, specials apart, and a payment that slips a year is not a cut", () => {
  const pay = (y: number, m: number, a: number): [number, number] => [Date.UTC(y, m, 5) / 1000, a];
  const year = (y: number, a: number) => [1, 4, 7, 10].map((m) => pay(y, m, a));
  // 2023's last payment lands in January 2024.
  const list = [...year(2021, 1), ...year(2022, 1.1), ...year(2023, 1.2).slice(0, 3), pay(2024, 0, 1.2), ...year(2024, 1.3), ...year(2025, 1.4)];
  const now = Date.UTC(2026, 0, 20), start = Date.UTC(2020, 6, 1) / 1000, d = dividendRecord(list, start, now);
  assert.equal(d.raised, 4); assert.equal(d.inARow, 5); assert.equal(d.cuts10, 0); assert.ok(Math.abs(d.paid12 - 5.6) < 1e-9);
  assert.equal(dividendRecord([...list.slice(0, -1), pay(2025, 9, 9), list.at(-1)!], start, now).special12.toFixed(2), "9.00");
  assert.equal(dividendRecord([pay(2010, 1, 1), pay(2011, 1, 1)], start, now).inARow, 0);
});
test("no debt lines and no interest counts as no debt; some interest leaves it unknown", () => {
  const rows = { totalAssets: [100], cashAndInvestments: [30], equity: [80] };
  assert.equal(withShares(company({ ttm: table(["2025-12-31"], rows) })).company.ttm.rows.netCash[0], 30);
  assert.equal(withShares(company({ ttm: table(["2025-12-31"], { ...rows, interestExpense: [5] }) })).company.ttm.rows.totalDebt, undefined);
});
test("empty companies break nothing", () => {
  const c = company({ shares: null }), now = today(c, undefined), args = { company: c, now, dividends: null, usual: {}, sector: () => null };
  for (const a of areas(args)) assert.equal(passed(a).yes, 0);
  assert.deepEqual(standouts(args), { good: [], careful: [] });
  assert.equal(altman(c, null).score, null);
});
