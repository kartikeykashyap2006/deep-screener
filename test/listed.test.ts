import assert from "node:assert/strict";
import test from "node:test";
import { formOf, isCommodityFund, joinFilings } from "../pipeline/listed.ts";

test("new companies count before their first yearly report, funds don't", () => {
  assert.equal(formOf(["8-K", "10-Q", "S-1"]), "10-K");
  assert.equal(formOf(["6-K", "F-1"]), "20-F");
  assert.equal(formOf(["6-K", "40-F", "20-F"]), "40-F");
  assert.equal(formOf(["10-Q", "10-K"]), "10-K");
  assert.equal(formOf(["NPORT-P", "N-CSR", "10-Q"]), null);
  assert.equal(formOf(["D", "8-K"]), null);
  assert.equal(formOf(["4", "8-K", "424B4", "8-A12B", "S-1"]), "10-K");
  assert.equal(formOf(["424B4", "8-A12B", "F-1/A"]), "20-F");
  assert.equal(formOf(["424B2", "424B3"]), null);
  assert.equal(formOf(["13F-HR", "N-PX", "10-Q"]), "10-K");
  assert.ok(isCommodityFund("6221", "iShares Gold Trust") && !isCommodityFund("6221", "AIB Data Centers Inc.") && !isCommodityFund("6798", "Realty Trust"));
});
test("a new legal entity carries on with the old one's filings, once", () => {
  const recent = { accessionNumber: ["n2", "n1"], form: ["8-K", "10-Q"], filingDate: ["2026-12-01", "2026-10-01"] }, old = { accessionNumber: ["o3", "n1", "o2", "o1"], form: ["8-K", "10-Q", "10-K", "10-K"], filingDate: ["2026-11-01", "2026-10-01", "2026-08-01", "2015-08-01"] };
  assert.equal(joinFilings(recent, old, "2024-01-01", 7), true);
  assert.deepEqual(recent, { accessionNumber: ["n2", "o3", "n1", "o2"], form: ["8-K", "8-K", "10-Q", "10-K"], filingDate: ["2026-12-01", "2026-11-01", "2026-10-01", "2026-08-01"], filer: [0, 7, 0, 7] });
  assert.equal(joinFilings(recent, old, "2024-01-01", 7), false); assert.equal(joinFilings(recent, undefined, "", 7), false);
});
