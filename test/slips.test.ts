import assert from "node:assert/strict";
import { test } from "node:test";
import { perShareSlips, thousandfold } from "../pipeline/company.ts";

const table = (rows: Record<string, (number | null)[]>) => ({ labels: [], ends: [], rows });

test("share counts filed in thousands are put right, two years in a row as well", () => {
  const t = table({ sharesDiluted: [525e6, 525e3, 525e3, 519e6], epsDiluted: [9.5, 10200, 3750, 11.5], netIncome: [525e6 * 9.5, 525e6 * 10.2, 525e6 * 3.75, 519e6 * 11.5] });
  thousandfold(t);
  assert.deepEqual(t.rows.sharesDiluted, [525e6, 525e6, 525e6, 519e6]);
  assert.deepEqual(t.rows.epsDiluted, [9.5, 10.2, 3.75, 11.5]);
});
test("few shares before a listing are left alone", () => {
  const t = table({ sharesDiluted: [1500, 1700, 1.6e6], epsDiluted: [-400, -300, -0.5], netIncome: [-6e5, -5.1e5, -8e5] });
  thousandfold(t);
  assert.deepEqual(t.rows.sharesDiluted, [1500, 1700, 1.6e6]);
});
test("a dividend a thousand times too big is put right, a large real one stays", () => {
  const t = table({ dividendPerShare: [0.74, 740, 0.75], sharesDiluted: [0, 5, 5], epsDiluted: [0, 1, 1], netIncome: [-5, 5, 5] });
  assert.equal(perShareSlips(t), true);
  assert.deepEqual([t.rows.dividendPerShare, t.rows.sharesDiluted[0], t.rows.epsDiluted[0]], [[0.74, 0.74, 0.75], null, null]);
  const real = table({ dividendPerShare: [60, 70, 80] });
  assert.equal(perShareSlips(real), false);
});
