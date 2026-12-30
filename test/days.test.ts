// A price belongs to the day it's from: the end of its week or month, not the start.
import assert from "node:assert/strict";
import { test } from "node:test";
import { closeOf } from "../shared/days.ts";
import { withOlder } from "../shared/older.ts";
import { jumpy, mendDays, withDays } from "../shared/splits.ts";
import type { Chart } from "../shared/types.ts";
import { alignTo, byClose, stepFor } from "../web/src/chart/math.ts";
import { closeNear, multipleHistory, priceGrowth } from "../web/src/stock/calc.ts";
import { withDividends } from "../web/src/stock/returns.ts";
import { priceTime } from "../web/src/format.ts";
import { toCandles, toChart } from "../worker/market.ts";

/** Midnight in New York, as Yahoo stamps weeks and months. */
const start = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 5) / 1000, day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const raw = (bars: [number, number][], now: number) => ({ meta: { regularMarketTime: now, regularMarketPrice: 1 }, timestamp: bars.map((b) => b[0]), indicators: { quote: [Object.fromEntries(["open", "high", "low", "close", "volume"].map((k) => [k, bars.map((b) => b[1])]))] } });

test("the last trading day of a week or month, around holidays", () => {
  const week = (y: number, m: number, d: number) => day(closeOf(start(y, m, d), "1wk")), month = (y: number, m: number) => day(closeOf(start(y, m, 1), "1mo"));
  assert.equal(week(2026, 11, 16), "2026-11-20"); assert.equal(week(2026, 11, 23), "2026-11-27"); // open the day after Thanksgiving
  assert.equal(week(2024, 3, 25), "2024-03-28"); assert.equal(month(2024, 3), "2024-03-28"); // Good Friday
  assert.equal(week(2020, 6, 29), "2020-07-02"); assert.equal(week(2020, 12, 21), "2020-12-24"); // July 4 on a Saturday, Christmas on a Friday
  assert.equal(week(2021, 12, 27), "2021-12-31"); assert.equal(month(2021, 12), "2021-12-31"); // a Saturday New Year
  assert.equal(month(2021, 5), "2021-05-28"); assert.equal(month(2026, 11), "2026-11-30"); assert.equal(month(2026, 2), "2026-02-27");
  assert.equal(week(2001, 9, 10), "2001-09-10");
  assert.equal(closeOf(start(2026, 12, 28), "1wk", 5), 5); // never later than the latest price
});
test("a listing in the middle of a week shows the same prices under the right days", () => {
  const now = Date.UTC(2026, 11, 28, 21) / 1000;
  const weeks = toChart("5Y", raw([[start(2026, 11, 16), 88.91], [start(2026, 11, 23), 91.88]], now)), months = toChart("MAX", raw([[start(2026, 11, 1), 106.45], [start(2026, 12, 1), 157.05], [now, 154.16]], now));
  assert.deepEqual(weeks.points.map(([t, c]) => [day(t), c]), [["2026-11-20", 88.91], ["2026-11-27", 91.88]]);
  assert.deepEqual(months.points.map(([t, c]) => [day(t), c]), [["2026-11-30", 106.45], ["2026-12-28", 154.16]]); // one December, with the newest price
  const k = toCandles("X", "1mo", raw([[start(2026, 11, 1), 106.45], [start(2026, 12, 1), 157.05], [now, 154.16]], now));
  assert.deepEqual([k.t.map(day), k.e!.map(day), k.c], [["2026-11-01", "2026-12-01"], ["2026-11-30", "2026-12-28"], [106.45, 154.16]]);
  assert.deepEqual(byClose(k).t, k.e);
});
test("minutes are dated by their end, up to now", () => {
  const open = Date.UTC(2026, 11, 28, 14, 30) / 1000, p = toChart("5D", raw([[open, 1], [open + 900, 2]], open + 1000)).points;
  assert.deepEqual(p.map(([t]) => t - open), [900, 1000]);
});
test("months put together from weeks say which Friday they end on", () => {
  const jan = start(1985, 1, 1), old = withOlder(raw([[jan, 3]], 2e9) as any, raw([[start(1984, 11, 19), 1], [start(1984, 11, 26), 2]], jan) as any);
  assert.deepEqual(toChart("MAX", old).points.map(([t, c]) => [day(t), c]), [["1984-11-30", 2], ["1985-01-31", 3]]);
});
test("new shares get smaller steps on the long ranges only", () => {
  const now = Date.UTC(2026, 11, 29) / 1000, since = (days: number) => ({ points: [[now - days * 86400, 1]] }) as unknown as Chart;
  assert.equal(stepFor("MAX", [since(38)], now), "1d"); assert.equal(stepFor("5Y", [since(38)], now), "1d"); assert.equal(stepFor("1Y", [since(38)], now), undefined);
  assert.equal(stepFor("MAX", [since(1200)], now), "1wk"); assert.equal(stepFor("5Y", [since(1200)], now), undefined);
  assert.equal(stepFor("MAX", [since(9000)], now), undefined); assert.equal(stepFor("5Y", [since(1822)], now), undefined);
  assert.equal(stepFor("MAX", [since(9000), since(38)], now), "1d"); assert.equal(stepFor("MAX", [undefined], now), undefined);
});
test("a comparison never uses a price from a later day", () => {
  const at = (d: number, h = 21) => Date.UTC(2026, 10, d, h) / 1000;
  assert.deepEqual(alignTo([at(20), at(27)], [19, 20, 23, 24, 25, 27].map((d) => at(d, 14)), [1, 2, 3, 4, 5, 6]), [2, 6]);
});
test("months stay in their own month in returns and valuations", () => {
  const close = (y: number, m: number) => closeOf(start(y, m, 1), "1mo"), points: [number, number][] = [[close(2026, 10), 10], [close(2026, 11), 11]];
  assert.deepEqual(withDividends({ points, dividends: [] }).map((m) => new Date(m.time).toISOString().slice(0, 7)), ["2026-10", "2026-11"]);
  assert.deepEqual(multipleHistory("ps", points, [], []).map((m) => new Date(m.time).toISOString().slice(0, 7)), ["2026-10", "2026-11"]);
  const year = Array.from({ length: 13 }, (_, i): [number, number] => [close(2025 + Math.floor((i + 10) / 12), ((i + 10) % 12) + 1), 100 + i]);
  assert.ok(Math.abs(priceGrowth(year, 1)! - 0.12) < 1e-9);
});
test("a split that was missed is put right on every range", () => {
  const first = Date.UTC(2026, 5, 1, 13, 30) / 1000, at = Array.from({ length: 40 }, (_, i) => first + (Math.floor(i / 5) * 7 + (i % 5)) * 86400), split = at[30];
  const answer = (t: number[], close: number[], volume: number[]) => ({ meta: { regularMarketTime: at[39] + 23400 }, timestamp: t, events: { splits: { a: { date: split, numerator: 1, denominator: 20 } } }, indicators: { quote: [{ open: close, high: close, low: close, close, volume }] } });
  const days = answer(at, at.map((_, i) => (i < 30 ? 0.5 : 10)), at.map((_, i) => (i < 30 ? 20_000 : 1000)));
  assert.ok(jumpy(days, "1d"));
  const fixed = mendDays(days)!;
  assert.deepEqual([...new Set(fixed.indicators.quote[0].close)], [10]); assert.equal(fixed.indicators.quote[0].volume[0], 1000);
  const monday = (i: number) => at[i * 5] - 9.5 * 3600, weeks = answer(Array.from({ length: 8 }, (_, i) => monday(i)), Array.from({ length: 8 }, (_, i) => (i < 6 ? 0.5 : 10)), Array(8).fill(1));
  const out = withDays(weeks, fixed, "1wk");
  assert.ok(jumpy(weeks, "1wk")); assert.ok(!jumpy(out, "1wk"));
  assert.deepEqual(out.indicators.quote[0].close, Array(8).fill(10)); assert.equal(out.indicators.quote[0].volume[3], 5000); assert.deepEqual(out.timestamp, weeks.timestamp);
  const steady = answer(at, at.map(() => 10), at.map(() => 1000)); assert.ok(!jumpy(steady, "1d")); assert.equal(mendDays(steady), null);
});
test("a year doesn't start before the shares did", () => {
  const jan = Date.UTC(2026, 0, 8, 14, 30) / 1000, a = raw([[jan, 8], [jan + 86400, 9]], jan + 86400 * 2) as any;
  a.meta.chartPreviousClose = 12;
  assert.equal(toChart("YTD", { ...a, meta: { ...a.meta, firstTradeDate: jan } }).points.length, 2);
  assert.equal(toChart("YTD", { ...a, meta: { ...a.meta, firstTradeDate: jan - 1e8 } }).points[0][1], 12);
});
test("the price at the end of a reporting period is the nearest month's", () => {
  const near = closeNear([[closeOf(start(2026, 6, 1), "1mo"), 284], [closeOf(start(2026, 7, 1), "1mo"), 152]]);
  assert.deepEqual([near("2026-07-03"), near("2026-07-31"), near("2026-06-28"), near("2025-06-30")], [284, 152, 284, null]);
});
test("the last close is shown under its day in New York", () => {
  const close = Date.UTC(2026, 11, 28, 21), plain = (s: string) => s.replace(/\u202f/g, " ");
  assert.equal(plain(priceTime(close, true, "Asia/Kolkata")), "Dec 28, 4:00 PM in New York (2:30 AM your time)");
  assert.equal(plain(priceTime(close, true, "America/New_York")), "Dec 28, 4:00 PM New York time");
  assert.equal(plain(priceTime(close, false, "Asia/Kolkata")), "Dec 29, 2:30 AM your time");
});
