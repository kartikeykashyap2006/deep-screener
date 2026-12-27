import assert from "node:assert/strict";
import test from "node:test";
import { beta, ttmGrowth, withRatios } from "../web/src/lines.ts";

const ends = ["2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31"];
test("quarterly P/E uses four quarters of earnings and is blank without them", () => {
  const t = withRatios({ labels: ends, ends, rows: { epsDiluted: [1, 1, 1, 1, 2], revenue: [10, 10, 10, 10, 12] } }, 4, () => 100);
  assert.deepEqual(t.rows.pe, [null, null, null, 25, 20]);
  assert.ok(Math.abs(t.rows.revenueGrowth[4]! - 0.2) < 1e-9);
});
test("no P/E for a loss, and no growth across a gap in the years", () => {
  const t = withRatios({ labels: ["a", "b"], ends: ["2020-12-31", "2022-12-31"], rows: { epsDiluted: [1, -1], revenue: [10, 20] } }, 1, () => 100);
  assert.deepEqual(t.rows.pe, [100, null]);
  assert.deepEqual(t.rows.revenueGrowth, [null, null]);
});
test("a stock that always moves twice as much as the market has a beta of 2", () => {
  const month = (i: number) => Date.UTC(2020, i, 15) / 1000;
  let a = 100, b = 100;
  const x: [number, number][] = [], y: [number, number][] = [];
  for (let i = 0; i < 40; i++) { const r = i % 2 ? 0.03 : -0.01; a *= 1 + 2 * r; b *= 1 + r; x.push([month(i), a]); y.push([month(i), b]); }
  assert.ok(Math.abs(beta(x, y)! - 2) < 1e-6);
});
test("payout, quick ratio, return on invested capital and EV/EBITDA", () => {
  const rows = { netIncome: [50], dividendsPaid: [20], operatingIncome: [100], pretaxIncome: [100], incomeTax: [25], equity: [400], totalDebt: [200], cashAndInvestments: [100], currentAssets: [300], inventory: [100], currentLiabilities: [100], ebitda: [120], sharesDiluted: [10], freeCashFlow: [55] };
  const r = withRatios({ labels: ["a"], ends: ["2025-12-31"], rows }, 1, () => 110).rows;
  assert.equal(r.payout[0], 0.4); assert.equal(r.quickRatio[0], 2); assert.equal(r.roic[0], 0.15); assert.equal(r.evEbitda[0], 10); assert.equal(r.fcfYield[0], 0.05);
  // Without a debt figure, anything that needs one stays blank.
  const blank = withRatios({ labels: ["a"], ends: ["2025-12-31"], rows: { ...rows, totalDebt: [null] } }, 1, () => 110).rows;
  assert.equal(blank.roic[0], null); assert.equal(blank.evEbitda[0], null);
});

test("12-month growth uses eight quarters in a row, and never starts from next to nothing", () => {
  const ends = ["2024-03-31", "2024-06-30", "2024-09-30", "2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31"], none = { labels: [], ends: [], rows: {} };
  const c = (list: string[], revenue: number[], more = {}) => ({ annual: none, ttm: none, quarterly: { labels: list, ends: list, rows: { revenue } }, ...more }) as never;
  assert.equal(ttmGrowth(c(ends, [1, 1, 1, 1, 2, 2, 2, 2]), "revenue"), 1);
  assert.equal(ttmGrowth(c(["2023-12-31", ...ends.slice(1)], [1, 1, 1, 1, 2, 2, 2, 2]), "revenue"), null);
  assert.equal(ttmGrowth(c(ends, [0.0001, 0, 0, 0, 2, 2, 2, 2]), "revenue"), null);
  assert.equal(ttmGrowth(c(ends, [1, 1, 1, 1, 2, 2, 2, 2], { latest: { revenueGrowth: 0.4 } }), "revenue"), 0.4);
});
