import assert from "node:assert/strict";
import test from "node:test";
import type { Candles } from "../shared/types.ts";
import { alignTo, bundle, commonStart, dateLabel, logTicks, rebase, rsi, sma, spread } from "../web/src/chart/math.ts";

test("a moving average waits until it has enough values, and skips over gaps", () => {
  assert.deepEqual(sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
  assert.deepEqual(sma([1, null, 3, 5], 2), [null, null, null, 4]);
});

test("RSI is 100 when a price only rises, 0 when it only falls, and matches a worked example", () => {
  const rising = Array.from({ length: 20 }, (_, i) => i + 1);
  assert.equal(rsi(rising).at(-1), 100);
  assert.equal(rsi([...rising].reverse()).at(-1), 0);
  assert.equal(rsi(Array(20).fill(5)).at(-1), 50);
  assert.equal(rsi(rising)[13], null);
  // Average gain 1.5, average loss 0.5 over two steps: 100 * 1.5 / 2.
  assert.equal(rsi([10, 13, 12], 2)[2], 75);
  // Next step +2: gain (1.5 + 2) / 2, loss 0.5 / 2.
  assert.equal(rsi([10, 13, 12, 14], 2)[3], 87.5);
});

test("a daily series lines up with weekly points by the end of each week, never by a later one", () => {
  assert.deepEqual(alignTo([10, 20, 30], [8, 12, 19, 20, 33], [1, 2, 3, 4, 5]), [2, 4, 5]);
  assert.deepEqual(alignTo([1, 2, 3], [2], [7]), [null, 7, 7]);
});

test("lines are compared from the first date they all have", () => {
  const a = [10, 20, 30], b = [null, 5, 10];
  const from = commonStart([a, b]);
  assert.equal(from, 1);
  assert.deepEqual(rebase(a.slice(from)), [0, 0.5]);
  assert.deepEqual(rebase(b.slice(from)), [0, 1]);
  assert.equal(commonStart([[null, null], [1, 2]]), -1);
});

test("joined candles keep the first open, last close, extremes and total volume", () => {
  const c: Candles = { symbol: "X", interval: "1d", t: [1, 2, 3], o: [5, 6, 7], h: [9, 8, 7.5], l: [4, 5, 6], c: [6, 7, 6.5], v: [10, 20, 30] };
  assert.deepEqual(bundle(c, 2), { symbol: "X", interval: "1d", t: [2, 3], o: [5, 7], h: [9, 7.5], l: [4, 6], c: [7, 6.5], v: [30, 30] });
});

test("labels move apart but stay inside the chart", () => {
  assert.deepEqual(spread([50, 52, 10], 15, 0, 60), [45, 60, 10]);
  assert.deepEqual(logTicks(0.9, 60), [1, 2, 5, 10, 20, 50]);
});

test("times are written in New York time", () => {
  const t = Date.UTC(2025, 0, 2, 15, 30) / 1000;
  assert.match(dateLabel("1D")(t), /^10:30\sAM$/);
  assert.equal(dateLabel("1Y")(t, true), "Jan 2, 2025");
  assert.equal(dateLabel("MAX")(t, true), "Jan 2, 2025");
});
