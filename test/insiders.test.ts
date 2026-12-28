import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { announcements, guessNext, reaction } from "../web/src/stock/earningsDates.ts";
import { assemble, insiders, parseForm4, titleOf, toFilings, type Keep } from "../worker/sec.ts";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const v = (name: string, value: string | number) => `<${name}><value>${value}</value><footnoteId id="F1"/></${name}>`;
const trade = (code: string, shares: number, price: number | "", left: number, kind = "nonDerivative", date = "2026-12-10") => `<${kind}Transaction>${v("securityTitle", "Common Stock")}${v("transactionDate", date)}
  <transactionCoding><transactionFormType>4</transactionFormType><transactionCode>${code}</transactionCode></transactionCoding>
  <transactionAmounts>${v("transactionShares", shares)}${price === "" ? "<transactionPricePerShare><footnoteId id=\"F2\"/></transactionPricePerShare>" : v("transactionPricePerShare", price)}${v("transactionAcquiredDisposedCode", "D")}</transactionAmounts>
  <postTransactionAmounts>${v("sharesOwnedFollowingTransaction", left)}</postTransactionAmounts><ownershipNature>${v("directOrIndirectOwnership", "D")}</ownershipNature></${kind}Transaction>`;
const owner = (name: string, id: number, more = "<isOfficer>1</isOfficer><officerTitle>EVP &amp; CFO</officerTitle>") => `<reportingOwner><reportingOwnerId><rptOwnerCik>${id}</rptOwnerCik><rptOwnerName>${name}</rptOwnerName></reportingOwnerId><reportingOwnerRelationship>${more}</reportingOwnerRelationship></reportingOwner>`;
const form = (rows: string, { who = owner("KRESS COLETTE", 7), type = "4", plan = 0, cik = "0000000042" } = {}) => `<?xml version="1.0"?><ownershipDocument><documentType>${type}</documentType><issuer><issuerCik>${cik}</issuerCik></issuer>${who}<aff10b5One>${plan}</aff10b5One><nonDerivativeTable>${rows}</nonDerivativeTable></ownershipDocument>`;
const read = (xml: string, filed = "2026-12-11") => parseForm4(xml, 42, filed, "https://www.sec.gov/x.xml");

test("many small fills become one trade at the average price", () => {
  const { trades } = read(form(trade("S", 100, 10, 900) + trade("S", 300, 20, 600), { plan: 1 }));
  assert.deepEqual(trades, [{ date: "2026-12-10", filed: "2026-12-11", name: "Kress Colette", role: "EVP & CFO", kind: "Sell", shares: 400, price: 17.5, value: 7000, held: 600, url: "https://www.sec.gov/x.xml", planned: true }]);
});
test("codes map to plain kinds, and awards and gifts have no price", () => {
  const { trades } = read(form(["P", "A", "F", "G", "J"].map((c) => trade(c, 10, 5, 50)).join("")));
  assert.deepEqual(trades.map((t) => [t.kind, t.price]), [["Buy", 5], ["Award", null], ["Tax", 5], ["Gift", null], ["Other", 5]]);
});
test("used options count once, and option trades are never share trades", () => {
  assert.deepEqual(read(form(trade("M", 10, 1, 50) + trade("M", 10, "", 0, "derivative"))).trades.map((t) => [t.kind, t.option]), [["Exercise", undefined]]);
  assert.deepEqual(read(form(trade("P", 10, 1, 50, "derivative"))).trades.map((t) => [t.kind, t.option, t.value]), [["Other", true, null]]);
});
test("several owners, another issuer, and a missing price", () => {
  assert.equal(read(form(trade("S", 1, 1, 1), { who: owner("Big Fund LP", 1, "<isTenPercentOwner>true</isTenPercentOwner>") + owner("GP LLC", 2, "") })).trades[0].name, "Big Fund LP and 1 other");
  assert.equal(read(form(trade("S", 1, 1, 1), { cik: "99" })).trades.length, 0);
  assert.deepEqual(read(form(trade("S", 5, "", 1))).trades.map((t) => [t.price, t.value]), [[null, null]]);
});
test("a corrected filing replaces the rows it corrects, and only those", () => {
  const first = read(form(trade("S", 100, 10, 900) + trade("G", 5, "", 895))), fixed = read(form(trade("S", 120, 10, 880), { type: "4/A" }), "2026-12-20"), other = read(form(trade("S", 7, 10, 1), { who: owner("HUANG", 8) }));
  assert.deepEqual(assemble([first, fixed, other]).map((t) => [t.kind, t.shares]).sort(), [["Gift", 5], ["Sell", 120], ["Sell", 7]]);
});

const list = (n: number) => ({ filings: { recent: {
  form: Array(n).fill("4"), accessionNumber: Array.from({ length: n }, (_, i) => `0000000042-26-${String(i).padStart(6, "0")}`), filingDate: Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 11, 20) - i * 864e5).toISOString().slice(0, 10)),
  primaryDocument: Array(n).fill("xslF345X06/form4.xml"), reportDate: Array(n).fill(""), items: Array(n).fill(""),
} } });
test("filing names: 8-K items in words, corrections and unknown forms", () => {
  assert.equal(titleOf("8-K", "2.02,9.01"), "Quarterly results"); assert.equal(titleOf("8-K/A", "5.02"), "Leadership change (corrected)");
  assert.equal(titleOf("8-K", "9.01"), "Company news"); assert.equal(titleOf("XYZ"), "Form XYZ");
});
test("odd file names fall back to the filing's own page", () => {
  const j = list(1); j.filings.recent.primaryDocument = ["../../evil"];
  assert.match(toFilings(42, j)[0].url, /\/000000004226000000\/0000000042-26-000000-index\.htm$/);
});
test("reads a few filings per call, continues where it stopped, and keeps what it read", async () => {
  const kept = new Map<string, any>(), keep: Keep = { get: (k) => kept.get(k), set: (k, x) => { kept.set(k, structuredClone(x)); } }, asked: string[] = [];
  globalThis.fetch = (async (u: string) => { asked.push(u); return u.includes("submissions") ? Response.json(list(14)) : new Response(form(trade("S", 1, 1, 1))); }) as typeof fetch;
  const now = Date.UTC(2026, 11, 28), one = await insiders(42, "t", keep, now);
  assert.deepEqual([one.read, one.total, one.complete, one.since], [12, 14, false, "2026-12-09"]);
  assert.ok(asked.slice(1).every((u) => u.endsWith("/form4.xml") && !u.includes("xsl")));
  const two = await insiders(42, "t", keep, now);
  assert.deepEqual([two.read, two.complete, asked.length], [14, true, 15]);
  await insiders(42, "t", keep, now);
  assert.equal(asked.length, 15);
});

test("earnings dates: first results filing after the quarter, price move and next guess", () => {
  const f = (date: string, accepted: string, items = ["2.02", "9.01"]): any => ({ form: "8-K", date, accepted, items, title: "", url: "" });
  const list = [f("2026-11-18", "2026-11-18T21:21:00.000Z"), f("2026-12-01", "2026-12-01T21:00:00.000Z"), f("2026-02-25", "2026-02-25T21:20:00.000Z"), f("2026-11-02", "2026-11-02T21:00:00.000Z", ["5.02"])];
  const ends = ["2026-01-25", "2026-04-26", "2026-07-26", "2026-10-25"];
  assert.deepEqual(announcements(ends, list).map((x) => x?.date ?? null), ["2026-02-25", null, null, "2026-11-18"]);
  const t = ["2026-11-17", "2026-11-18", "2026-11-19"].map((d) => Date.parse(`${d}T14:30:00Z`) / 1000), days = { t, c: [100, 110, 99] };
  assert.deepEqual(reaction("2026-11-18T21:21:00.000Z", days), { day: "2026-11-19", change: 99 / 110 - 1 });
  assert.equal(reaction("2026-11-18T12:00:00.000Z", days)!.day, "2026-11-18");
  assert.equal(reaction("2026-11-19T21:21:00.000Z", days), null);
  const expected = ["2027-02-24a", "2027-05-19"];
  assert.deepEqual(guessNext(expected, list, "2026-12-28"), { day: "2027-02-24", when: "after the market closes" });
  // Out already: the next one is the quarter after.
  assert.deepEqual(guessNext(expected, [...list, { ...list.find((f) => f.items?.includes("2.02"))!, date: "2027-02-22" }], "2027-02-25"), { day: "2027-05-19", when: "" });
  assert.equal(guessNext(undefined, list, "2026-12-28"), null);
});
