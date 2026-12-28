import assert from "node:assert/strict";
import test from "node:test";
import { mendSplits } from "../pipeline/prices.ts";

const bar = (date: string, close: number, volume: number) => ({ date, close, high: close, low: close, volume });
const day = (n: number) => new Date(Date.UTC(2026, 5, 20 + n)).toISOString().slice(0, 10);
/** Twenty days at one price and volume, then ten at another. */
const days = (before: [number, number], after: [number, number]) => Array.from({ length: 30 }, (_, i) => bar(day(i), ...(i < 20 ? before : after)));
const month = (date: string, close: number) => ({ date, close });

test("older prices left as they were before a split are brought in line with today's", () => {
  // One share for 25 old ones: 25 times the price, a 25th of the shares changing hands.
  const { daily, monthly } = mendSplits(days([0.2, 250_000], [5, 10_000]), [month("2026-05-01", 0.3), month("2026-06-01", 0.2), month("2026-07-01", 5)], [{ date: day(20), ratio: 1 / 25 }]);
  assert.deepEqual([daily[0].close, daily[0].volume, daily[29].close].map((n) => Math.round(n)), [5, 10_000, 5]);
  assert.deepEqual(monthly!.map((m) => Math.round(m.close * 10) / 10), [7.5, 5, 5]);
});
test("a split nobody recorded shows in the price while the money traded stays the same", () => {
  assert.equal(Math.round(mendSplits(days([0.2, 250_000], [5, 10_000]), null, []).daily[0].close), 5);
});
test("a price that really exploded or collapsed stays as it is", () => {
  assert.equal(mendSplits(days([0.2, 250_000], [5, 9_000_000]), null, []).daily[0].close, 0.2);
  assert.equal(mendSplits(days([5, 10_000], [1, 60_000]), null, []).daily[0].close, 5);
});
test("prices that were already restated are left alone", () => {
  const list = days([5, 10_000], [5.2, 10_000]);
  assert.deepEqual(mendSplits(list, null, [{ date: day(20), ratio: 1 / 25 }]).daily, list);
});
