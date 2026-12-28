import assert from "node:assert/strict";
import test from "node:test";
import { biggestFall, perYear, withDividends, yearReturns } from "../web/src/stock/returns.ts";
import { neededGrowth, worthOf } from "../web/src/stock/counting.ts";

const at = (y: number, m: number, d = 1) => Date.UTC(y, m - 1, d) / 1000, now = Date.UTC(2025, 5, 10);
const points = [[at(2023, 11), 100], [at(2023, 12), 110], [at(2024, 6), 55], [at(2024, 12), 121], [at(2025, 6), 133.1]] as [number, number][];

test("a dividend buys more shares at that month's price, and one before the start counts for nothing", () => {
  const months = withDividends({ points, dividends: [[at(2023, 11, 5), 9], [at(2024, 6, 20), 5.5]] }, now);
  assert.deepEqual(months.map((m) => Number(m.worth.toFixed(4))), [100, 110, 60.5, 133.1, 146.41]);
  assert.equal(new Date(months[0].time).toISOString().slice(0, 10), "2023-11-30");
  assert.equal(months.at(-1)!.time, now);
});

test("returns by calendar year, with the current one marked as not whole", () => {
  const years = yearReturns(withDividends({ points, dividends: [] }, now), now);
  assert.deepEqual(years.map((y) => [y.year, Number(y.value.toFixed(4)), y.whole]), [[2023, 0.1, false], [2024, 0.1, true], [2025, 0.1, false]]);
});

test("finds the biggest fall and when it was made good", () => {
  const months = withDividends({ points, dividends: [] }, now), fall = biggestFall(months)!;
  assert.equal(fall.depth, -0.5);
  assert.deepEqual([fall.from, fall.low, fall.back].map((t) => new Date(t!).toISOString().slice(0, 7)), ["2023-12", "2024-06", "2024-12"]);
  assert.equal(biggestFall(months.slice(0, 2)), null);
  assert.equal(perYear(months[0], months[1]), null);
  assert.ok(Math.abs(perYear(months[1], months[3])! - 0.1) < 0.001);
});

test("the growth a price needs, and back again", () => {
  assert.ok(Math.abs(worthOf(0, 0.1, 15, 10) - (6.144567 + 15 / 1.1 ** 10)) < 1e-5);
  const g = neededGrowth(38.5, 0.1, 15, 10)!;
  assert.ok(Math.abs(worthOf(g, 0.1, 15, 10) - 38.5) < 1e-6 && g > 0.12 && g < 0.16);
  assert.ok(neededGrowth(5, 0.1, 15, 10)! < 0);
  assert.equal(neededGrowth(1e6, 0.1, 15, 10), null);
});
