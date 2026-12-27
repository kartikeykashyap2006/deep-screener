import assert from "node:assert/strict";
import test from "node:test";
import { compare } from "../web/src/compare.ts";

test("the change always runs from the earlier date to the later one", () => {
  const points: [number, number][] = [[0, 100], [86400, 80], [3 * 86400, 120]];
  assert.deepEqual(compare(points, 2, 1), { from: 1, to: 2, start: 80, end: 120, change: 40, ratio: 0.5, days: 2 });
  assert.equal(compare(points, 0, 1).change, -20);
});
