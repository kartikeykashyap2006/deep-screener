import assert from "node:assert/strict";
import test from "node:test";
import type { IndexEntry } from "../shared/types.ts";
import { METRIC, METRICS } from "../shared/metrics.ts";
import { FORMULAS } from "../web/src/learn/formulas.ts";
import { estimateReport, currentWeek, monday, nextExpected, nextQuarterEnd } from "../web/src/market/dates.ts";
import { shade, SHADES, together } from "../web/src/market/heat.ts";
import { match, typos } from "../web/src/market/match.ts";
import { nest, squarify } from "../web/src/market/treemap.ts";

const box = { x: 0, y: 0, w: 600, h: 400 };
test("treemap areas match the values and fill the space without overlapping", () => {
  const values = [6, 6, 4, 3, 2, 2, 1], made = squarify(values, box);
  made.forEach((b, i) => assert.ok(Math.abs(b.w * b.h - (values[i] / 24) * 240000) < 1e-6));
  for (const [i, a] of made.entries()) {
    assert.ok(a.x >= -1e-9 && a.y >= -1e-9 && a.x + a.w <= 600 + 1e-6 && a.y + a.h <= 400 + 1e-6);
    for (const b of made.slice(i + 1)) assert.ok(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) < 1e-6 || Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) < 1e-6, "boxes overlap");
    assert.ok(Math.max(a.w / a.h, a.h / a.w) < 3, "box is too thin");
  }
});
test("treemap copes with zeros, one value, unsorted values and no space", () => {
  assert.deepEqual(squarify([5], box), [box]);
  const [none, all] = squarify([0, 9], box);
  assert.equal(none.w * none.h, 0); assert.equal(all.w * all.h, 240000);
  assert.deepEqual(squarify([], box), []);
  assert.equal(squarify([1, 2], { x: 0, y: 0, w: 0, h: 10 }).every((b) => b.w * b.h === 0), true);
  const areas = squarify([1, 10, 5], box).map((b) => Math.round(b.w * b.h)); assert.deepEqual(areas, [15000, 150000, 75000]);
});
test("500 companies nest inside their sector and industry", () => {
  const items = Array.from({ length: 500 }, (_, i) => ({ s: `S${i % 11}`, n: `I${i % 40}`, v: 1e12 / (i + 1) }));
  const { branches } = nest(items, (t) => t.v, [{ by: (t) => t.s, gap: 1, header: () => 16 }, { by: (t) => t.n, gap: 0.5, header: () => 0 }], { x: 0, y: 0, w: 1200, h: 700 });
  assert.equal(branches.length, 11);
  let count = 0;
  for (const s of branches) for (const n of s.children) for (const l of n.leaves) {
    count++; assert.equal(l.item.s, s.name); assert.equal(l.item.n, n.name);
    assert.ok(l.x >= s.x && l.y >= s.y + 16 && l.x + l.w <= s.x + s.w + 1e-6 && l.y + l.h <= s.y + s.h + 1e-6);
  }
  assert.ok(count > 480);
});
test("shades: grey near zero, missing is its own class, strongest at the cap", () => {
  const day = SHADES[0].steps;
  assert.deepEqual([null, 0.001, 0.0025, -0.012, 0.03, -0.5].map((v) => shade(v, day)), ["none", "zero", "p1", "n2", "p4", "n4"]);
});
test("a sector's change weighs companies by what they were worth before", () => {
  const list = [{ i: 0, cap: 200 }, { i: 1, cap: 100 }, { i: 2, cap: 50 }] as never;
  assert.ok(Math.abs(together(list, [1, 0, null], true)! - 0.5) < 1e-9);
  assert.equal(together(list, [0.1, 0.3, 0.2], false), 0.2);
  assert.equal(together(list, undefined, true), null);
});

const c = (symbol: string, name: string, aliases: string[] = []): IndexEntry => ({ symbol, name, aliases, industry: "", years: 1 });
const list = [c("AAPL", "Apple Inc."), c("MSFT", "Microsoft Corp"), c("GOOGL", "Alphabet Inc.", ["GOOG"]), c("BRK-B", "Berkshire Hathaway Inc"), c("JPM", "Jpmorgan Chase & Co"), c("MCD", "McDonald's Corp"), c("BAC", "Bank Of America Corp"), c("AMAT", "Applied Materials Inc"), c("A", "Agilent Technologies, Inc.")];
const first = (q: string) => match(list, q)[0]?.symbol;
test("search finds tickers, names, several words and share classes", () => {
  assert.deepEqual(["a", "appl", "goog", "brk.b", "bank america", "mcdonalds", "jp morgan", "google", "hathaway"].map(first), ["A", "AAPL", "GOOGL", "BRK-B", "BAC", "MCD", "JPM", "GOOGL", "BRK-B"]);
  assert.deepEqual(match(list, "  "), []);
});
test("search forgives typing mistakes but doesn't guess wildly", () => {
  assert.deepEqual(["mircosoft", "aplle", "berkshre", "micorsof"].map(first), ["MSFT", "AAPL", "BRK-B", "MSFT"]);
  assert.deepEqual(match(list, "zzzzzz"), []);
  assert.deepEqual([typos("aplle", "apple", 2), typos("teh", "the", 1), typos("abc", "abcdef", 2)], [1, 1, 3]);
});
test("search stays quick with 10,000 entries", () => {
  const many = Array.from({ length: 10_000 }, (_, i) => c(`X${i.toString(36).toUpperCase()}`, `Company ${i} Holdings Group`));
  match(many, "warm up");
  // Processor time, best of three, so another program using the computer can't fail it.
  const times = [1, 2, 3].map(() => { const start = process.cpuUsage(); match(many, "holdngs gruop"); return process.cpuUsage(start).user / 1000; });
  assert.ok(Math.min(...times) < 500, `${times}`);
});

test("weeks start on Monday, and a weekend looks ahead", () => {
  assert.equal(monday("2026-12-31"), "2026-12-28"); assert.equal(monday("2027-01-03"), "2026-12-28");
  assert.equal(currentWeek("2027-01-02"), "2027-01-04"); assert.equal(currentWeek("2027-01-01"), "2026-12-28");
});
test("next results are estimated from the last period, or left out when that's old", () => {
  assert.equal(nextQuarterEnd("2026-09-30"), "2026-12-31"); assert.equal(nextQuarterEnd("2026-11-30"), "2027-02-28"); assert.equal(nextQuarterEnd("2026-09-26"), "2026-12-26");
  assert.deepEqual(estimateReport("2026-09-30", "2026-12-28", 30), { date: "2027-02-01", quarter: "2026-12-31" });
  assert.equal(estimateReport("2026-03-31", "2026-12-28", 30), null); assert.equal(estimateReport(undefined, "2026-12-28", 30), null); assert.equal(estimateReport("", "2026-12-28", 30), null);
});
test("the next expected day is the first one that isn't well past", () => {
  assert.deepEqual(nextExpected("2027-01-12b 2027-04-13a", "2026-12-28"), { date: "2027-01-12", when: "before" });
  assert.deepEqual(nextExpected("2027-01-12b 2027-04-13a", "2027-01-25"), { date: "2027-04-13", when: "after" });
  assert.equal(nextExpected("", "2026-12-28"), null); assert.equal(nextExpected(undefined, "2026-12-28"), null);
});

test("every number in the screener has a formula and an example, and none are left over", () => {
  assert.deepEqual(METRICS.map((m) => m.id).filter((id) => !FORMULAS[id]?.every(Boolean)), []);
  assert.deepEqual(Object.keys(FORMULAS).filter((id) => !METRIC[id]), []);
});
test("search knows companies by their brands, and a ticker still comes first", () => {
  const list = [["AAPL", "Apple Inc."], ["YUM", "Yum Brands Inc"], ["DE", "Deere & Co"], ["HPQ", "HP Inc"], ["HP", "Helmerich & Payne Inc"], ["SHAK", "Shake Shack Inc"]].map(([symbol, name]) => ({ symbol, name, aliases: [], industry: "", years: 1 }));
  const first = (q: string) => match(list, q)[0]?.symbol;
  assert.equal(first("iphone"), "AAPL"); assert.equal(first("KFC"), "YUM"); assert.equal(first("john deere"), "DE"); assert.equal(first("pizza h"), "YUM"); assert.equal(first("shake"), "SHAK");
  assert.deepEqual(match(list, "hp").map((c) => c.symbol), ["HPQ", "HP"]);
});
