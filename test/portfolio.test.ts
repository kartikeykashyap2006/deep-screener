import assert from "node:assert/strict";
import test from "node:test";
import type { Company } from "../shared/types.ts";
import { differs, strongest, yearly, yearOf } from "../web/src/compare/yearly.ts";
import { reached } from "../web/src/watchlist/alerts.ts";
import { parseCsv, positions, readHoldings, split, totals } from "../web/src/watchlist/portfolio.ts";

const quotes = { AAA: { price: 12, previousClose: 10, time: 1 }, BBB: { price: 50, previousClose: 51, time: 1 } };
test("holdings add up, and ones without a price or cost are left out of the sums they'd distort", () => {
  const rows = positions([{ id: "1", symbol: "AAA", shares: 10, cost: 8 }, { id: "2", symbol: "BBB", shares: 2, cost: null }, { id: "3", symbol: "CCC", shares: 5, cost: 1 }], quotes);
  assert.deepEqual([rows[0].value, rows[0].day, rows[0].gain, rows[0].gainRatio], [120, 20, 40, 0.5]);
  const t = totals(rows);
  assert.deepEqual([t.value, t.day, t.gain, t.gainRatio, t.noPrice, t.noCost], [220, 18, 40, 0.5, 1, 1]);
  assert.equal(t.dayRatio, 18 / 202);
  assert.deepEqual(split(rows, (s) => (s === "AAA" ? "Technology" : "Energy")), [["Technology", 120, 120 / 220], ["Energy", 100, 100 / 220]]);
  assert.equal(totals([]).value, null);
});

test("holdings files from brokers are read, whatever their separators and headings", () => {
  assert.deepEqual(parseCsv('a,"b, ""c"""\r\n1,2\n'), [["a", 'b, "c"'], ["1", "2"]]);
  const broker = 'My account\n\nSymbol,Description,Quantity,Average Cost,Date\nBRK.B,Berkshire,"1,200.5","$410.25",3/7/2024\nCash,,,,\nAAPL,Apple,3,,\n';
  assert.deepEqual(readHoldings(broker), { found: [{ symbol: "BRK-B", shares: 1200.5, cost: 410.25, date: "2024-03-07" }, { symbol: "AAPL", shares: 3, cost: null }], skipped: 1, problem: undefined });
  assert.equal(readHoldings("Ticker;Shares;Cost basis\nKO;10;500").found[0].cost, 50);
  assert.match(readHoldings("hello").problem!, /heading row/);
});

test("an alert is reached at its level, from the right side", () => {
  assert.ok(reached({ id: "", symbol: "A", above: 10, below: null }, 10));
  assert.ok(!reached({ id: "", symbol: "A", above: 10, below: null }, 9.99));
  assert.ok(reached({ id: "", symbol: "A", above: null, below: 5 }, 4));
});

test("fiscal years line up by the calendar year they mostly cover", () => {
  assert.deepEqual(["2026-01-25", "2025-12-31", "2025-09-27", "2025-06-30", "2025-05-31"].map(yearOf), [2025, 2025, 2025, 2025, 2025]);
});

test("figures in another currency are compared in dollars, per US-listed share", () => {
  const t = { labels: ["FY 2024"], ends: ["2024-12-31"], rows: { revenue: [1000], epsDiluted: [2], sharesDiluted: [10], netIncome: [100] } };
  const c = { annual: t, currency: "TWD", usdRate: 0.03, adrRatio: 5 } as unknown as Company;
  assert.equal(yearly(c, "revenue").get(2024), 30);
  assert.equal(yearly(c, "epsDiluted").get(2024), 0.3);
  assert.equal(yearly(c, "sharesDiluted").get(2024), 10);
  assert.equal(yearly(c, "netMargin").get(2024), 0.1);
  assert.equal(yearly({ ...c, adrRatio: null }, "epsDiluted").get(2024), null);
});

test("the strongest figure ignores blanks, ties and negative price multiples", () => {
  assert.deepEqual(strongest([1, null, 3], "high"), [2]);
  assert.deepEqual(strongest([-4, 10, 20], "low", true), [1]);
  assert.deepEqual(strongest([2, 2], "high"), []);
  assert.deepEqual(strongest([2, 3], undefined), []);
  assert.equal(differs([100, 95]), false);
  assert.equal(differs([100, 80]), true);
  assert.equal(differs([100, null]), true);
});
