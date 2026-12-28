import assert from "node:assert/strict";
import test from "node:test";
import { companyName } from "../pipeline/names.ts";
import { dropSlips, fillIn, holdersOf, investorName, KNOWN, mapCusips, ownersOf, ownerValues, tally, wanted } from "../pipeline/owners.ts";

test("adds up an investor's lines, and ignores an amendment that repeats the first report", () => {
  assert.deepEqual(tally([[1, 100, 5000], [1, 50, 2500], [2, 10, 500], [2, 10, 500, true], [3, 10, 500], [3, 5, 250, true]]), [[1, 150, 7500], [3, 15, 750], [2, 10, 500]]);
});

test("keeps ten quarters and the year-ends before them", () => {
  const ends = ["12-31", "09-30", "06-30", "03-31"], all = [2026, 2025, 2024, 2023].flatMap((y) => ends.map((e) => `${y}-${e}`)).slice(1);
  assert.deepEqual(wanted(all), [...all.slice(0, 10), "2023-12-31"]);
});

test("older share numbers count only while the name is the same", () => {
  const line = (cusip: string, symbol: string, name: string) => `20260101|${cusip}|${symbol}|5|${name}|1.0`;
  const now = line("30233Q108", "XOM", "EXXON MOBIL CORP"), old = [line("30231G102", "XOM", "EXXON MOBIL CORP"), line("111111111", "XOM", "SOMEONE ELSE INC")].join("\n");
  assert.deepEqual(mapCusips([now, ...Array(8).fill(""), old]), { "30233Q108": "XOM", "30231G102": "XOM" });
  assert.deepEqual(mapCusips([line("30231G102", "XOMXXXX", "EXXONMOBIL CORP"), now]), { "30233Q108": "XOM", "30231G102": "XOM" });
});

test("known investors have one page each, and the parts of one firm count as one", () => {
  assert.equal(new Set(KNOWN.map((k) => k.id)).size, KNOWN.length);
  assert.equal(investorName(1067983, "BERKSHIRE HATHAWAY INC"), "Berkshire Hathaway");
  assert.equal(investorName(2100119, "VANGUARD CAPITAL MANAGEMENT LLC"), "Vanguard");
  assert.equal(investorName(1214717, "GEODE CAPITAL MANAGEMENT, LLC"), "Geode Capital Management");
});

test("a dearer class of share counts as several of the main one", () => {
  const q = { period: "2026-09-30", names: { 7: "FIRST EXAMPLE LLC" }, held: { B: [[7, 3000, 1_500_000]], A: [[7, 2, 1_500_000]] } } as never;
  assert.deepEqual([...holdersOf(q, [["B"], ["A"]])], [["First Example", [6000, 3_000_000]]]);
});

test("puts old holdings in today's shares, and starts after a gap in the record", () => {
  const h = (o: Record<string, number>) => new Map(Object.entries(o).map(([k, n]) => [k, [n, n] as [number, number]]));
  const filers = new Set(["X", "Y", "Z"]), o = ownersOf([
    { period: "2024-12-31", shares: 5, investors: 1 }, { period: "2025-12-31", shares: 100, investors: 70 },
    { period: "2026-06-30", shares: 300, investors: 80, filers, holders: h({ X: 100, Y: 200 }) }, { period: "2026-09-30", shares: 500, investors: 80, filers: new Set([...filers, "N"]), holders: h({ X: 300, Z: 150, N: 50 }) },
  ], [{ date: "2026-08-01", ratio: 2 }])!;
  assert.deepEqual([o.ends[0], o.shares, o.moves], ["2025-12-31", [200, 600, 500], [2, 1]]);
  assert.deepEqual(o.top, [{ name: "X", shares: 300, before: 200 }, { name: "Z", shares: 150, before: 0 }, { name: "N", shares: 50, before: null }]);
  const v = ownerValues(o, 1000);
  assert.equal(v.bigShare, 0.5); assert.equal(v.bigCount, 80); assert.ok(Math.abs(v.bigChange! + 0.25) < 1e-9);
  assert.equal(ownerValues(undefined, 1000).bigShare, null);
});

test("Norway's central bank keeps its last list in a quarter without one", () => {
  const before = { period: "2026-06-30", names: { 1374170: "NORGES BANK" }, held: { A: [[1, 5, 50], [1374170, 100, 900]] } }, q = { period: "2026-09-30", names: {}, held: { A: [[1, 10, 60]] } };
  fillIn(q as never, before as never, () => [{ date: "2026-08-01", ratio: 2 }]);
  assert.deepEqual(q, { period: "2026-09-30", names: { 1374170: "NORGES BANK" }, held: { A: [[1, 10, 60], [1374170, 200, 1200]] } });
});

test("drops B shares typed as A shares", () => {
  const a = 750_000, q = { period: "2026-09-30", names: {}, held: { A: [[1, 144_772, 144_772 * a], [2, 7000, 7000 * a], [3, 10, 10 * a]], K: [[1, 1e6, 1e8], [2, 5e8, 5e10]] } };
  dropSlips(q as never);
  assert.deepEqual(q.held.A.map((h) => h[0]), [2, 3]);
  assert.equal(q.held.K.length, 2);
});

test("company names read the way the companies write them", () => {
  assert.equal(companyName("DHI", "HORTON D R INC /DE/"), "D.R. Horton Inc");
  assert.equal(companyName("NVS", "NOVARTIS AG"), "Novartis AG");
  assert.equal(companyName("LFCR", "Lifecore Biomedical, Inc. \\DE\\"), "Lifecore Biomedical, Inc.");
  assert.equal(companyName("X", "FUELCELL ENERGY INC", "FuelCell Energy is a maker. FuelCell Energy sells. FuelCell Energy grew. FUELCELL"), "FuelCell Energy Inc");
  assert.equal(companyName("X", "GENERAL WIDGET CORP", "In general, General Widget sells widgets. General Widget grew."), "General Widget Corp");
});
