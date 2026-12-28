import assert from "node:assert/strict";
import test from "node:test";
import { METRICS, SECTORS, SERIES } from "../shared/metrics.ts";
import type { Filter, ScreenerData, SeriesHistory, Value } from "../shared/types.ts";
import { amount, describeFilter, filtersFrom, isKnown, READY_SCREENS, runScreen, screenUrl, seriesNeeded, sortRows, testYears, yearMarks, type YearsFilter } from "../web/src/screens.ts";
import { histogram, parseAmount } from "../web/src/screener/numbers.ts";
import { ITEMS, searchItems } from "../web/src/screener/items.ts";

const table = (values: Record<string, Value[]>, sector = ["Technology", "Energy", "Technology", "", "Utilities"]): ScreenerData => ({
  asOf: "2026-12-27T00:00:00Z", priceDate: "2026-12-24", symbol: ["A", "B", "C", "D", "E"], name: ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"], sector,
  industry: ["Software", "Oil", "Chips", "", "Power"], country: Array(5).fill("United States"), exchange: Array(5).fill("NYSE"), updated: Array(5).fill("2026-09-30"), values,
});
const range = (id: string, min: Value, max: Value): Filter => ({ type: "range", id, min, max });
const years = (id: string, t: YearsFilter["test"], than: Value, atLeast: number, of: number): YearsFilter => ({ type: "years", id, test: t, than, atLeast, of });
const rows = (d: ScreenerData, f: Filter[], h = {}, gaps = false) => runScreen(d, f, h, gaps).rows;

test("over and under leave the limit itself out; between and whole-number measures include it", () => {
  const d = table({ roe: [0.15, 0.1501, 0.2, null, -0.1], piotroski: [7, 8, 6, null, 9], dividendYield: [0, 0.01, 0, 0.05, null] });
  assert.deepEqual(rows(d, [range("roe", 0.15, null)]), [1, 2]);
  assert.deepEqual(rows(d, [range("roe", null, 0.15)]), [4]);
  assert.deepEqual(rows(d, [range("roe", 0.15, 0.2)]), [0, 1, 2]);
  assert.deepEqual(rows(d, [range("piotroski", 7, null)]), [0, 1, 4]);
  assert.deepEqual(rows(d, [range("piotroski", null, 7)]), [0, 2]);
  assert.deepEqual(rows(d, [range("dividendYield", 0, null)]), [1, 3], "not paying isn't a yield over 0%");
});

test("missing figures are counted, never treated as zero, and can be included", () => {
  const d = table({ roe: [0.2, null, 0.05, null, 0.3], pe: [10, 12, null, null, 50] });
  const f = [range("roe", 0.1, null), range("pe", null, 20)];
  const left = runScreen(d, f);
  assert.deepEqual(left.rows, [0]);
  assert.equal(left.missing, 2, "B lacks ROE, D lacks both; C and E fail outright");
  const all = runScreen(d, f, {}, true);
  assert.deepEqual(all.rows, [0, 1, 3]);
  assert.equal(all.missing, 2);
});

test("each filter knows what the screen would find without it", () => {
  const d = table({ roe: [0.2, 0.2, 0.05, 0.2, 0.05], pe: [10, 30, 12, 40, 50] });
  const r = runScreen(d, [range("roe", 0.1, null), range("pe", null, 20)]);
  assert.deepEqual(r.rows, [0]);
  assert.deepEqual(r.perFilter.map((p) => [p.alone, p.without]), [[3, 2], [2, 3]]);
  const none = runScreen(d, [range("roe", 0.5, null), range("pe", null, 20)]);
  assert.deepEqual([none.rows.length, none.perFilter[0].without, none.perFilter[1].without], [0, 2, 0]);
});

test("any of several sectors, and a company without a sector counts as missing", () => {
  const r = runScreen(table({}), [{ type: "text", id: "sector", any: ["Technology", "Utilities"] }]);
  assert.deepEqual([r.rows, r.missing], [[0, 2, 4], 1]);
});

test("grew in N of the last M years needs M + 1 figures", () => {
  assert.deepEqual(yearMarks([5, 4, 3, 2], years("revenue", "grew", null, 3, 3)), [true, true, true]);
  assert.deepEqual(yearMarks([5, 4, 3], years("revenue", "grew", null, 3, 3)), [true, true, null]);
  assert.equal(testYears([5, 4, 3, 2], years("revenue", "grew", null, 3, 3)), 1);
  assert.equal(testYears([5, 4, 3], years("revenue", "grew", null, 3, 3)), 2, "one more year could still settle it");
  assert.equal(testYears([3, 4, 3], years("revenue", "grew", null, 3, 3)), 0, "already failed, whatever the missing year was");
  assert.equal(testYears([5, 4, 3], years("revenue", "grew", null, 2, 3)), 1, "already passed");
  assert.equal(testYears(undefined, years("revenue", "grew", null, 1, 3)), 2);
  assert.equal(testYears([], years("roe", "above", 0.1, 1, 1)), 2);
});

test("a gap in the figures breaks the years on both sides of it", () => {
  assert.deepEqual(yearMarks([5, null, 3, 2], years("revenue", "grew", null, 1, 3)), [null, null, true]);
  assert.deepEqual(yearMarks([5, null, 3], years("revenue", "above", 2, 1, 3)), [true, null, true]);
});

test("a rise from a loss or from zero isn't growth, but margins can rise from below zero", () => {
  assert.deepEqual(yearMarks([2, -1, -2, 0, 1], years("epsDiluted", "grew", null, 1, 4)), [false, false, false, false]);
  assert.deepEqual(yearMarks([1, 0], years("dividendPerShare", "grew", null, 1, 1)), [false], "a first dividend isn't a raise");
  assert.deepEqual(yearMarks([0.03, -0.05], years("operatingMargin", "grew", null, 1, 1)), [true]);
  assert.deepEqual(yearMarks([-2, -1, 1], years("epsDiluted", "fell", null, 1, 2)), [true, true]);
});

test("growth by at least so much, and never falling by more than so much", () => {
  assert.deepEqual(yearMarks([1.1, 1, 0.95, 1], years("revenue", "grew", 0.1, 1, 3)), [true, false, false], "exactly 10% counts");
  assert.deepEqual(yearMarks([95, 100, 106, 100], years("revenue", "grew", -0.05, 3, 3)), [true, false, true]);
  assert.deepEqual(yearMarks([5, 5, 4], years("dividendPerShare", "grew", 0, 2, 2)), [true, true], "held or raised");
  assert.deepEqual(yearMarks([5, 5, 4], years("dividendPerShare", "grew", null, 2, 2)), [false, true]);
  assert.deepEqual(yearMarks([90, 100, 101], years("sharesDiluted", "fell", 0.05, 1, 2)), [true, false]);
  assert.deepEqual(yearMarks([0.13, 0.1], years("operatingMargin", "grew", 0.03, 1, 1)), [true], "margins change in points");
});

test("above and below leave the level itself out", () => {
  assert.deepEqual(yearMarks([0.15, 0.16, 0.14], years("roe", "above", 0.15, 1, 3)), [false, true, false]);
  assert.deepEqual(yearMarks([1, 0.9], years("debtToEquity", "below", 1, 1, 2)), [false, true]);
  assert.deepEqual(yearMarks([0, 1, -1], years("freeCashFlow", "above", 0, 1, 3)), [false, true, false]);
});

test("a history that hasn't loaded or doesn't line up is waited for, not guessed", () => {
  const d = table({ roe: [0.2, 0.2, 0.2, 0.2, 0.2] }), f = [years("revenue", "grew", null, 1, 1), range("roe", 0.1, null)];
  assert.deepEqual(seriesNeeded([...f, years("revenue", "fell", null, 1, 1), years("roe", "above", 0, 1, 1)]), ["revenue", "roe"]);
  assert.deepEqual(runScreen(d, f).waiting, ["revenue"]);
  assert.deepEqual(runScreen(d, f, { revenue: [[2, 1]] }).waiting, ["revenue"]);
  const ready = runScreen(d, f, { revenue: [[2, 1], [1, 2], [3, 1], [1], []] });
  assert.deepEqual([ready.waiting, ready.rows, ready.missing], [[], [0, 2], 2]);
});

test("filters this version doesn't know are skipped, not failed", () => {
  const d = table({ roe: [0.2, 0.1, 0.2, 0.1, 0.2] });
  const r = runScreen(d, [range("roe", 0.15, null), range("nonsense", 1, null), range("pe", null, 10), years("nope", "grew", null, 1, 1)]);
  assert.deepEqual(r.rows, [0, 2, 4]);
  assert.deepEqual(r.perFilter.map((p) => p.used), [true, false, false, false]);
});

test("blanks sort last both ways and ties keep the largest company first", () => {
  const d = table({ pe: [20, null, 10, 20, 5] }), all = [0, 1, 2, 3, 4];
  assert.deepEqual(sortRows(d, all, { id: "pe", desc: true }), [0, 3, 2, 4, 1]);
  assert.deepEqual(sortRows(d, all, { id: "pe", desc: false }), [4, 2, 0, 3, 1]);
  assert.deepEqual(sortRows(d, all, { id: "sector", desc: false }), [1, 0, 2, 4, 3]);
  assert.deepEqual(sortRows(d, all, { id: "sector", desc: true }), [4, 0, 2, 1, 3]);
  assert.deepEqual(sortRows(d, all, { id: "gone", desc: true }), all);
});

test("filters survive the trip through a link", () => {
  const all: Filter[] = [
    range("marketCap", 2e9, 1.5e11), range("roe", 0.15, null), range("return1Y", null, -0.2), range("pe", 0.5, 15), range("marketCap", 1234567, null),
    { type: "text", id: "industry", any: ["Drug makers", "Oil & gas producers"] }, { type: "text", id: "sector", any: SECTORS.filter((s) => s !== "Financials") },
    years("revenue", "grew", null, 9, 10), years("revenue", "grew", -0.05, 10, 10), years("roe", "above", 0.15, 10, 10), years("freeCashFlow", "above", 0, 8, 10),
  ];
  for (const f of all) assert.deepEqual(filtersFrom(new URL(screenUrl({ filters: [f] }), "http://x").searchParams), [f], describeFilter(f));
  assert.equal(filtersFrom(new URL(screenUrl({ filters: all.filter((_, i) => i !== 4) }), "http://x").searchParams).length, all.length - 1);
  assert.equal(screenUrl({ filters: [range("marketCap", 1e10, null)], view: "general" }), "/screener?marketCap=10B..&view=general");
});

test("nonsense in a link is dropped", () => {
  const read = (q: string) => filtersFrom(new URLSearchParams(q));
  assert.deepEqual(read("pe=..&roe=abc..&pb=1..x&nope=1..2&revenue=grew_11of10&revenue=grew_0of10&revenue=grew_x_1of2&revenue=rose_1of2&constructor=1..2&sector=&eps=NaN..&beta=Infinity.."), []);
  assert.deepEqual(read("pe=20..10"), [range("pe", 10, 20)], "swapped limits are put right");
  assert.deepEqual(read("pe=..15&pe=..15"), [range("pe", null, 15)]);
  assert.deepEqual(read("marketCap=2b.."), [range("marketCap", 2e9, null)]);
});

test("filters read as plain sentences", () => {
  const say = (f: Filter) => describeFilter(f);
  assert.equal(say(range("pe", null, 15)), "P/E ratio under 15");
  assert.equal(say(range("roe", 0.15, null)), "Return on equity over 15%");
  assert.equal(say(range("marketCap", 2e9, 1e10)), "Market cap $2B to $10B");
  assert.equal(say(range("piotroski", 8, null)), "Piotroski score: 8 or more");
  assert.equal(say(range("fromHigh52", -0.05, null)), "Within 5% of its 52-week high");
  assert.equal(say(range("peVs10y", null, -0.2)), "P/E more than 20% below its 10-year median");
  assert.equal(say({ type: "text", id: "sector", any: ["Energy", "Utilities"] }), "Sector: Energy or Utilities");
  assert.equal(say({ type: "text", id: "sector", any: SECTORS.filter((s) => s !== "Financials") }), "Sector: not Financials");
  assert.equal(say(years("revenue", "grew", null, 9, 10)), "Revenue grew in at least 9 of the last 10 years");
  assert.equal(say(years("roe", "above", 0.15, 10, 10)), "Return on equity was above 15% in every one of the last 10 years");
  assert.equal(say(years("revenue", "grew", -0.05, 10, 10)), "Revenue never fell more than 5% in a year, over the last 10 years");
  assert.equal(say(years("dividendPerShare", "grew", 0, 10, 10)), "Dividend per share never fell in the last 10 years");
  assert.equal(say(years("operatingMargin", "grew", 0.03, 4, 5)), "Operating margin grew 3 points or more in at least 4 of the last 5 years");
  assert.equal(amount(0.125, "percent"), "12.5%");
  assert.equal(amount(100, "ratio"), "100");
  assert.equal(amount(1500, "volume"), "1.5K");
});

test("typed amounts: B, M, K, per cent and dollar signs", () => {
  assert.equal(parseAmount("15", "percent"), 0.15);
  assert.equal(parseAmount("15%", "percent"), 0.15);
  assert.equal(parseAmount("-7.5 %", "percent"), -0.075);
  assert.equal(parseAmount("−7.5", "percent"), -0.075);
  assert.equal(parseAmount("$2.5B", "money"), 2.5e9);
  assert.equal(parseAmount("300m", "money"), 3e8);
  assert.equal(parseAmount("1,200,000", "volume"), 1.2e6);
  assert.equal(parseAmount("12", "ratio"), 12);
  assert.equal(parseAmount("", "ratio"), null);
  for (const bad of ["abc", "1..2", "5x", "--4", "%"]) assert.ok(Number.isNaN(parseAmount(bad, "ratio")), bad);
});

test("the histogram places every known value in one bar", () => {
  const h = histogram([1, 2, 3, null, 4, 1000, -1000], "ratio")!;
  assert.equal(h.bars.reduce((a, b) => a + b, 0), 6);
  assert.equal(h.known, 6);
  assert.equal(h.median, 2.5);
  assert.equal(histogram([null, null], "ratio"), null);
  assert.ok(histogram([5, 5, 5], "ratio")!.bars.includes(3));
  const money = histogram([1e6, 1e9, 1e12], "money")!;
  assert.ok(Math.abs(money.at(1e9) - 0.5) < 0.05, "money is spread by powers of ten");
});

test("search finds measures by everyday words", () => {
  const top = (q: string) => searchItems(ITEMS, q).slice(0, 4).map((i) => i.key);
  assert.ok(top("sales").some((k) => /revenue/i.test(k)));
  assert.ok(top("PE").includes("pe"));
  assert.ok(top("p/e").includes("pe"));
  assert.ok(top("yield").includes("dividendYield"));
  assert.ok(top("size").includes("marketCap"));
  assert.ok(top("debt").includes("debtToEquity"));
  assert.ok(top("buyback").includes("buybackYield"));
  assert.deepEqual(searchItems(ITEMS, "zzzzz"), []);
});

test("ready-made screens only use known measures and have their own ids", () => {
  assert.ok(READY_SCREENS.length >= 12);
  assert.equal(new Set(READY_SCREENS.map((s) => s.id)).size, READY_SCREENS.length);
  for (const s of READY_SCREENS) {
    assert.ok(s.filters.every(isKnown), s.name);
    assert.deepEqual(filtersFrom(new URL(screenUrl(s), "http://x").searchParams), s.filters, s.name);
  }
});

test("5,500 companies and every measure filter in a blink", () => {
  const n = 5500, random = (() => { let x = 1; return () => (x = (x * 48271) % 2147483647) / 2147483647; })();
  const values = Object.fromEntries(METRICS.map((m) => [m.id, Array.from({ length: n }, () => (random() < 0.1 ? null : random() * 40 - 5))]));
  const d: ScreenerData = { asOf: "", priceDate: "", symbol: Array.from({ length: n }, (_, i) => `S${i}`), name: Array(n).fill("x"), sector: Array.from({ length: n }, (_, i) => SECTORS[i % 11]), industry: Array(n).fill("x"), country: Array(n).fill("x"), exchange: Array(n).fill("x"), updated: Array(n).fill(""), values };
  const history = (): SeriesHistory => Array.from({ length: n }, () => Array.from({ length: 20 }, () => random() * 10));
  const h = Object.fromEntries(SERIES.map((s) => [s.id, history()]));
  const f: Filter[] = [range("pe", 0, 30), range("roe", -2, null), range("marketCap", 0, null), { type: "text", id: "sector", any: ["Technology", "Energy", "Utilities"] }, years("revenue", "grew", null, 5, 10), years("roe", "above", 1, 9, 10), years("epsDiluted", "grew", null, 3, 10), years("freeCashFlow", "above", 0, 8, 15)];
  runScreen(d, f.map((x) => ({ ...x })), h);
  // Processor time with room to spare, so a busy computer can't fail it. Usually it takes under 20 ms.
  const start = process.cpuUsage();
  for (let i = 0; i < 10; i++) runScreen(d, [...f.slice(0, 4), years("revenue", "grew", i / 1000, 5, 10), years("roe", "above", 1 + i / 1000, 9, 10), years("epsDiluted", "grew", i / 1000, 3, 10), range("pb", i, null)], h);
  const each = process.cpuUsage(start).user / 10_000;
  assert.ok(each < 200, `${each.toFixed(1)} ms`);
  const all = d.symbol.map((_, i) => i), sorting = process.cpuUsage();
  sortRows(d, all, { id: "pe", desc: true });
  assert.ok(process.cpuUsage(sorting).user < 200_000);
  console.log(`filtering ${each.toFixed(1)} ms`);
});
