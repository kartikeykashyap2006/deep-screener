import assert from "node:assert/strict";
import test from "node:test";
import { nextResults, resultDays, type Recent } from "../pipeline/results.ts";

const filings = (rows: [form: string, filed: string, end: string, items?: string, at?: string][]): Recent => ({ form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), reportDate: rows.map((r) => r[2]), items: rows.map((r) => r[3] ?? ""), acceptanceDateTime: rows.map((r) => r[4] ?? "") });
const year: Parameters<typeof filings>[0] = [
  ["10-Q", "2026-11-03", "2026-09-30"], ["8-K", "2026-10-13", "2026-10-13", "2.02,9.01", "2026-10-13T10:30:00.000Z"], ["10-Q", "2026-08-04", "2026-06-30"], ["8-K", "2026-07-14", "2026-07-14", "2.02", "2026-07-14T20:05:00.000Z"],
  ["10-Q", "2026-05-01", "2026-03-31"], ["8-K", "2026-04-14", "2026-04-14", "2.02", "2026-04-14T10:30:00.000Z"], ["10-K", "2026-02-13", "2025-12-31"], ["8-K", "2026-01-13", "2026-01-13", "2.02", "2026-01-13T11:40:00.000Z"], ["8-K", "2026-01-05", "2026-01-05", "5.02"],
];

test("takes the announcement and not the later report, with the time of day in New York", () => {
  assert.deepEqual(resultDays(filings(year)).map((d) => d.day + d.time), ["2026-01-13b", "2026-04-14b", "2026-07-14a", "2026-10-13b"]);
});
test("expects the next two on the same weekday a year on", () => {
  assert.deepEqual(nextResults(filings(year), "2026-12-24"), ["2027-01-12b", "2027-04-13b"]);
});
test("moves on once the results are out, even before the full report", () => {
  assert.deepEqual(nextResults(filings([["8-K", "2027-01-12", "2027-01-12", "2.02"], ...year]), "2027-01-15"), ["2027-04-13b", "2027-07-13a"]);
});
test("says nothing about a company that stopped reporting", () => {
  assert.deepEqual(nextResults(filings(year), "2027-08-01"), []);
});
test("a new company's next quarter has no day to go by yet", () => {
  assert.deepEqual(nextResults(filings(year.slice(0, 4)), "2026-12-24"), []);
});
