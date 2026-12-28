import assert from "node:assert/strict";
import test from "node:test";
import { insiderSummary, outside, pricesThen, readBundle, readReport, settle, valued, type Deal } from "../pipeline/insiders.ts";

const deal = (o: Partial<Deal>): Deal => ({ cik: 1, date: "2026-11-02", filed: "2026-11-03", owner: "9", name: "Ann Lee", role: "Director", far: false, buy: true, shares: 100, value: 1000, planned: false, accn: "a", fix: false, ...o });

test("adds up one day's pieces of an order from the SEC's bundle, and skips share pay and other companies", () => {
  const sub = "ACCESSION_NUMBER\tFILING_DATE\tDOCUMENT_TYPE\tISSUERCIK\tAFF10B5ONE\nA\t04-NOV-2026\t4\t0000000007\t1\nB\t04-NOV-2026\t4\t0000000008\t0\n";
  const own = "ACCESSION_NUMBER\tRPTOWNERCIK\tRPTOWNERNAME\tRPTOWNER_RELATIONSHIP\tRPTOWNER_TITLE\nA\t0000000055\tLEE ANN\tDirector,Officer\tChief Executive Officer\nB\t56\tX\tDirector\t\n";
  const line = (a: string, code: string, n: number, p: string) => `${a}\t02-NOV-2026\t${code}\t${n}\t${p}\n`, trades = `ACCESSION_NUMBER\tTRANS_DATE\tTRANS_CODE\tTRANS_SHARES\tTRANS_PRICEPERSHARE\n${line("A", "P", 100, "10")}${line("A", "P", 300, "12")}${line("A", "A", 500, "0")}${line("B", "P", 1, "1")}`;
  assert.deepEqual(readBundle(sub, own, trades, new Set([7])), [deal({ cik: 7, filed: "2026-11-04", owner: "55", name: "Lee Ann", role: "Chief Executive Officer", shares: 400, value: 4600, planned: true, accn: "A" })]);
});

test("reads one report as filed", () => {
  const trade = (code: string) => `<nonDerivativeTransaction><transactionDate><value>2026-12-01</value></transactionDate><transactionCoding><transactionCode>${code}</transactionCode></transactionCoding><transactionShares><value>50</value></transactionShares><transactionPricePerShare><value>4</value></transactionPricePerShare></nonDerivativeTransaction>`;
  const xml = `<ownershipDocument><documentType>4</documentType><issuer><issuerCik>0000000007</issuerCik></issuer><reportingOwner><rptOwnerCik>5</rptOwnerCik><rptOwnerName>FUND LP</rptOwnerName><isDirector>0</isDirector><isTenPercentOwner>1</isTenPercentOwner></reportingOwner>${trade("S")}${trade("F")}</ownershipDocument>`;
  const [d, ...rest] = readReport(xml, 7, "2026-12-02", "Z");
  assert.equal(rest.length, 0);
  assert.deepEqual([d.buy, d.far, d.shares, d.value], [false, true, 50, 200]);
  assert.deepEqual(readReport(xml, 8, "2026-12-02", "Z"), []);
});

test("a correction replaces the first report, and a trade reported by two related people counts once", () => {
  const list = settle([deal({ value: 9 }), deal({ fix: true, filed: "2026-11-09", shares: 200, accn: "b" }), deal({ owner: "10", far: true, shares: 200, accn: "c" }), deal({ date: "2026-11-05", accn: "d" }), deal({ owner: "11", shares: 777 }), deal({ owner: "11", shares: 777, buy: false })]);
  assert.deepEqual(list.map((d) => d.accn), ["d", "b"]);
});

test("puts right a total typed as a price, using what the share cost then", () => {
  const then = pricesThen([{ date: "2026-11-01", close: 5 }], [{ date: "2026-12-01", ratio: 2 }]);
  assert.equal(then("2026-11-02"), 10);
  assert.deepEqual(valued([deal({}), deal({ value: 100_000 }), deal({ value: null })], then).map((d) => d.value), [1000, 1000]);
  assert.deepEqual(valued([deal({ value: 32_000 }), deal({ value: 1000 })], () => 50, 5).map((d) => d.value), [1000, 1000]);
  assert.deepEqual(valued([deal({}), deal({ value: 2e9 })], () => null).map((d) => d.value), [1000, null]);
});

test("sums leaders and directors by year and over six months, without big outside owners", () => {
  const { values, years, recent } = insiderSummary([deal({ value: 50_000 }), deal({ owner: "10", value: 5000 }), deal({ far: true, value: 9e6 }), deal({ buy: false, value: 700, date: "2026-07-01" }), deal({ buy: false, value: 300, date: "2024-05-05" })], "2026-12-24");
  assert.deepEqual(values, { insiderBuys: 55_000, insiderBuyers: 2, insiderSells: 700 });
  assert.deepEqual(years, { first: 2024, bought: [0, 0, 55_000], sold: [300, 0, 700], buyers: [0, 0, 2], sellers: [1, 0, 1] });
  assert.deepEqual(recent.map((r) => [r.value, !!r.far]), [[50_000, false], [9e6, true]]);
});

test("funds count as outside owners even with a seat on the board, leaders never do", () => {
  assert.equal(outside("Director,TenPercentOwner", ["Baker Julian", "667, L.P."]), true);
  assert.equal(outside("TenPercentOwner", ["Buffett Warren E"]), true);
  assert.equal(outside("Director", ["Wagner Susan"]), false);
  assert.equal(outside("Director,Officer,TenPercentOwner", ["Musk Elon", "Excession LLC"]), false);
});
