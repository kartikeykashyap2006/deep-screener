import assert from "node:assert/strict";
import test from "node:test";
import { countDays, readCount, shortsOf, shortValues } from "../pipeline/shorts.ts";

test("counts are taken on the 15th and the last day of a month, or the trading day before", () => {
  const days = countDays("2026-10", Date.parse("2026-12-28"));
  assert.deepEqual(days.map((d) => d[0]), ["2026-10-15", "2026-10-30", "2026-11-13", "2026-11-30", "2026-12-15"]);
  assert.ok(days[1].includes("2026-10-29"));
});

test("reads FINRA's file and leaves out shares not on an exchange", () => {
  const text = '"symbolCode"|"marketClassCode"|"currentShortPositionQuantity"|"averageDailyVolumeQuantity"\n"BRKB"|"NYSE"|"1000"|"400"\n"XXXXF"|"OTC"|"5"|"1"\n';
  assert.deepEqual(readCount(text), { BRKB: [1000, 400] });
  assert.throws(() => readCount('"a"|"b"\n'));
});

test("adds share classes together, puts old counts in today's shares, and works out the measures", () => {
  const list = [{ day: "2026-01-15", rows: { BRKB: [100, 50] } }, { day: "2026-06-30", rows: { BRKB: [300, 100], BRKA: [100, 0] } }] as never;
  const s = shortsOf(["BRK-B", "BRK-A"], [{ date: "2026-03-01", ratio: 2 }], list)!;
  assert.deepEqual(s, { days: ["2026-01-15", "2026-06-30"], shares: [200, 400], cover: [2, 4] });
  assert.deepEqual(shortValues(s, 4000), { shortShare: 0.1, shortCover: 4, shortChange: 1 });
  assert.equal(shortsOf(["GONE"], [], list), undefined);
});
