import assert from "node:assert/strict";
import test from "node:test";
import { cashSlips, thousandfold } from "../pipeline/company.ts";
import { computeMetrics, type Input, regularDividends } from "../pipeline/metrics.ts";
import { buildStatements, type Fact, type Facts, quarterNumber } from "../pipeline/statements.ts";
import type { Table } from "../shared/types.ts";

const close = (a: number | null | undefined, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const table = (ends: string[], rows: Table["rows"]): Table => ({ labels: ends, ends, rows });
const years = (n: number) => Array.from({ length: n }, (_, i) => `${2026 - n + i}-12-31`);
const quarters = ["2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31"];
const daily = Array.from({ length: 260 }, (_, i) => ({ date: new Date(Date.UTC(2026, 5, 30) - (259 - i) * 1.4 * 864e5).toISOString().slice(0, 10), close: 50, high: 55, low: 45, volume: 1000 }));
const monthly = Array.from({ length: 150 }, (_, i) => ({ date: new Date(Date.UTC(2014, i, 1)).toISOString().slice(0, 10), close: 50 }));
const run = (rows: Table["rows"], extra: Partial<Input> = {}) => computeMetrics({
  quarterly: table([], {}), shares: 10, sector: "Technology", monthly, daily, dividends: null, market: null, today: "2026-06-30",
  annual: table(years(Object.values(rows)[0].length), rows), ttm: table(["2025-12-31"], Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, [r.at(-1)!]]))), ...extra });
const steady = { revenue: Array(11).fill(100), netIncome: Array(11).fill(20), epsDiluted: Array(11).fill(2), sharesDiluted: Array(11).fill(10), equity: Array(11).fill(100), freeCashFlow: Array(11).fill(15) };

const fact = (start: string, end: string, val: number, form: string, filed: string): Fact => ({ start, end, val, form, filed, fy: +end.slice(0, 4), fp: null, accn: `${form}-${filed}` });
const flows = (first: number, [q1, q2, q3, year]: number[], now: number): Fact[] => [
  fact("2024-01-01", "2024-12-31", first, "10-K", "2025-02-01"), fact("2025-01-01", "2025-03-31", q1, "10-Q", "2025-05-01"), fact("2025-01-01", "2025-06-30", q2, "10-Q", "2025-08-01"),
  fact("2025-01-01", "2025-09-30", q3, "10-Q", "2025-11-01"), fact("2025-01-01", "2025-12-31", year, "10-K", "2026-02-01"), fact("2026-01-01", "2026-03-31", now, "10-Q", "2026-05-01")];
const usd = (list: Fact[]) => ({ units: { USD: list } });
const facts: Facts = { Revenues: usd(flows(1000, [200, 500, 900, 1400], 600)), NetIncomeLoss: usd(flows(100, [20, 50, 90, 140], 60)) };

test("12 months of depreciation are the four quarters shown", () => {
  const { quarterly, ttm } = buildStatements({ ...facts, DepreciationDepletionAndAmortization: usd(flows(100, [20, 50, 90, 140], 60)) }, [])!;
  assert.equal(ttm.rows.depreciation[0], quarterly.rows.depreciation.slice(-4).reduce<number>((a, b) => a + b!, 0));
});
test("a short year counts its quarters from the usual year end", () => {
  const day = (d: string) => Date.parse(d) / 864e5, y = (start: string, end: string) => ({ start: day(start), end: day(end) });
  assert.equal(quarterNumber([y("2025-07-10", "2025-12-31")], 0, day("2025-09-30"), 0), 3);
  assert.equal(quarterNumber([y("2025-07-10", "2025-12-31")], 0, day("2025-12-31"), 3), 4);
  // Bought in August: the old company's year stops there, and March is still its first quarter.
  const sold = [y("2023-12-31", "2024-12-31"), y("2024-12-31", "2025-08-07")];
  assert.equal(quarterNumber(sold, 1, day("2025-03-31"), 0), 1); assert.equal(quarterNumber(sold, 1, day("2025-06-30"), 1), 2);
  assert.equal(quarterNumber(sold, 0, day("2024-09-30"), 2), 3);
});
test("only a plain one-off is left out of the first few dividends", () => {
  const one = (amount: number) => [{ date: "2026-03-02", amount }];
  assert.equal(regularDividends(one(8.13), 34).length, 0); assert.equal(regularDividends(one(1), 14).length, 1); assert.equal(regularDividends(one(8.13)).length, 1);
  assert.deepEqual(regularDividends([...one(0.07), { date: "2026-06-02", amount: 1.57 }]).map((d) => d.amount), [0.07]);
  assert.equal(regularDividends([...one(0.75), { date: "2026-06-02", amount: 0.3 }, { date: "2026-09-02", amount: 0.3 }]).length, 3);
});
test("no earnings yield where the P/E can't be right, but one for a loss", () => {
  const odd = run({ ...steady, netIncome: Array(11).fill(5000), epsDiluted: Array(11).fill(500) }).values;
  assert.equal(odd.pe, null); assert.equal(odd.earningsYield, null);
  close(run({ ...steady, netIncome: Array(11).fill(-20), epsDiluted: Array(11).fill(-2) }).values.earningsYield, -0.04);
});
test("after a spin-off, no margins from sales without the part and profit with it", () => {
  const four = (revenue: number) => table(quarters, { revenue: Array(4).fill(revenue) });
  close(run(steady, { rebased: 0.1, quarterly: four(25) }).values.netMargin, 0.2); close(run(steady, { quarterly: four(35) }).values.netMargin, 0.2);
  const v = run(steady, { rebased: 0.1, quarterly: four(35) }).values;
  assert.equal(v.netMargin, null); assert.equal(v.fcfMargin, null);
});
test("after a merger the new share count isn't set against the old sales", () => {
  const v = run(steady, { shares: 18, merged: true, issued: true }).values;
  close(v.marketCap, 900); close(v.pe, 25);
  for (const k of ["ps", "pb", "pfcf", "fcfYield", "psVs10y"]) assert.equal(v[k], null, k);
});
test("P/S against its past needs the same kind of share count", () => {
  close(run(steady).values.psVs10y, 0);
  const wide = run(steady, { shares: 18 });
  assert.equal(wide.values.psVs10y, null); assert.notEqual(wide.values.ps, null);
  assert.notEqual(run(steady, { shares: 18, issued: true }).values.psVs10y, null);
});
test("cash above all assets: the figure unlike its neighbours goes", () => {
  const cash = table(years(3), { cashAndInvestments: [4e9, 485e9, 5e9], cash: [4e9, 3e9, 5e9], totalAssets: [43e9, 44e9, 45e9], netCash: [1, 2, 3] });
  cashSlips(cash);
  assert.deepEqual([cash.rows.cashAndInvestments[1], cash.rows.netCash[1], cash.rows.cash[1], cash.rows.totalAssets[1]], [null, null, 3e9, 44e9]);
  const assets = table(years(3), { cashAndInvestments: [4e9, 5e9, 5e9], totalAssets: [43e9, 0, 45e9], totalLiabilities: [30e9, 31e9, 32e9] });
  cashSlips(assets);
  assert.deepEqual([assets.rows.cashAndInvestments[1], assets.rows.totalAssets[1], assets.rows.totalLiabilities[1]], [5e9, null, 31e9]);
});
test("share counts in millions are put right, and EPS stays where the profit was the slip", () => {
  const million = table([], { sharesDiluted: [855e6, 961, 1016e6], epsDiluted: [1.8, 0.34, -16], netIncome: [1588e6, 329e6, -16265e6] });
  thousandfold(million);
  assert.equal(million.rows.sharesDiluted[1], 961e6);
  const profit = table([], { sharesDiluted: [237e6, 231284, 226e6], epsDiluted: [0.46, 0.74, 0.99], netIncome: [105e6, 172000, 224e6] });
  thousandfold(profit);
  assert.deepEqual([profit.rows.sharesDiluted[1], profit.rows.epsDiluted[1]], [231284000, 0.74]);
});
