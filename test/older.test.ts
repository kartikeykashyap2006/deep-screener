import assert from "node:assert/strict";
import { test } from "node:test";
import { olderWeeks, withOlder } from "../shared/older.ts";

const at = (d: string) => Date.parse(`${d}T05:00:00Z`) / 1000;
const raw = (first: string, times: string[], close: (number | null)[]) => ({ meta: { firstTradeDate: at(first) }, timestamp: times.map(at), indicators: { quote: [{ open: close, high: close.map((c) => c && c + 1), low: close.map((c) => c && c - 0.5), close, volume: close.map(() => 10) }] } });

test("asks for older weeks only when the months start late", () => {
  assert.match(olderWeeks(raw("1962-01-02", ["1985-01-01"], [5]))!, /^interval=1wk&period1=-\d+&period2=473403600$/);
  assert.equal(olderWeeks(raw("1984-12-20", ["1985-01-01"], [5])), null);
  assert.equal(olderWeeks({ ...raw("1962-01-02", ["1985-01-01"], [5]), meta: {} }), null);
});

test("weeks become months in front of the monthly prices", () => {
  const months = raw("1984-11-01", ["1985-01-01", "1985-02-01"], [5, 6]);
  // The week of October 29 ends in November; the one of December 31 already belongs to January.
  const weeks = raw("1984-11-01", ["1984-10-29", "1984-11-05", "1984-12-03", "1984-12-10", "1984-12-31"], [2, 3, null, 4, 9]);
  const all = withOlder(months, weeks), q = all.indicators.quote[0];
  assert.deepEqual(all.timestamp.map((t) => new Date(t * 1000).toISOString().slice(0, 10)), ["1984-11-01", "1984-12-01", "1985-01-01", "1985-02-01"]);
  assert.deepEqual([q.open, q.high, q.low, q.close, q.volume], [[2, 4, 5, 6], [4, 5, 6, 7], [1.5, 3.5, 4.5, 5.5], [3, 4, 5, 6], [20, 10, 10, 10]]);
  assert.equal(withOlder(months, null), months);
});
