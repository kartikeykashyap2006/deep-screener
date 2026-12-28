import assert from "node:assert/strict";
import test from "node:test";
import { businessPart, describe, employees, openingOf, sentences, wordsOf } from "../pipeline/about.ts";
import { buildParts, partName, partShares, pickParts, readLabels, readParts, type PartFact } from "../pipeline/segments.ts";

const fact = (end: string, val: number, ...where: [string, string][]): PartFact => ({ tag: "Revenues", start: `${Number(end.slice(0, 4)) - 1}-12-31`, end, val, unit: "USD", where });

test("reads the sales of a year with the part they are for, and skips quarters and other splits", () => {
  const context = (id: string, start: string, end: string, dims = "") => `<context id="${id}"><entity>${dims && `<segment>${dims}</segment>`}</entity><period><startDate>${start}</startDate><endDate>${end}</endDate></period></context>`;
  const dim = (axis: string, member: string) => `<xbrldi:explicitMember dimension="${axis}">${member}</xbrldi:explicitMember>`;
  const xml = context("all", "2025-01-01", "2025-12-31") + context("p", "2025-01-01", "2025-12-31", dim("srt:ProductOrServiceAxis", "x:PhoneMember")) + context("q", "2025-10-01", "2025-12-31", dim("srt:ProductOrServiceAxis", "x:PhoneMember"))
    + context("o", "2025-01-01", "2025-12-31", dim("dei:LegalEntityAxis", "x:SubsidiaryMember")) + `<unit id="usd"><measure>iso4217:USD</measure></unit>`
    + ["all:100", "p:60", "q:20", "o:5"].map((s) => `<us-gaap:Revenues contextRef="${s.split(":")[0]}" decimals="-6" unitRef="usd">${s.split(":")[1]}</us-gaap:Revenues>`).join("");
  assert.deepEqual(readParts(xml).map((f) => [f.val, f.where]), [[100, []], [60, [["product", "x:PhoneMember"]]]]);
  assert.deepEqual(readLabels("", new Set()), {});
});

test("keeps the lines that add up to the total and drops subtotals", () => {
  const row = new Map([["Search", 60], ["Video", 20], ["Advertising", 80], ["Cloud", 20]]);
  assert.deepEqual(pickParts(row, 100)?.sort(), ["Cloud", "Search", "Video"]);
  assert.equal(pickParts(new Map([["Search", 60], ["Video", 5]]), 1000), null);
});

test("names parts the way people say them", () => {
  assert.equal(partName("aapl:IPhoneMember", "iPhone [Member]"), "iPhone");
  assert.equal(partName("country:US"), "United States");
});

test("splits sales by product and region, and gives the shares", () => {
  const facts = ["2024-12-31", "2025-12-31"].flatMap((end, i) => [
    fact(end, 100 + i * 20), fact(end, 60 + i * 15, ["product", "x:PhonesMember"]), fact(end, 40 + i * 5, ["product", "x:ServicesMember"]),
    fact(end, 70, ["region", "country:US"]), fact(end, 30 + i * 20, ["region", "us-gaap:NonUsMember"]),
  ]);
  const parts = buildParts([{ accn: "1", filed: "2026-02-01", facts, labels: {} }], "USD", (end) => (end === "2025-12-31" ? 120 : 100));
  assert.deepEqual(parts.product?.ends, ["2024-12-31", "2025-12-31"]);
  assert.deepEqual(parts.product?.rows.map((r) => [r.name, r.values]), [["Phones", [60, 75]], ["Services", [40, 45]]]);
  assert.deepEqual(partShares(parts), { usShare: 70 / 120, topShare: 75 / 120 });
  assert.deepEqual(partShares(undefined), { usShare: null, topShare: null });
});

const long = "It sells them to homes and businesses through its own stores, partners and website in more than forty countries, and it also repairs what it sells.";
const report = wordsOf(`<p>Item 1. Business</p><p>4</p><p>Item 1A. Risk Factors</p><p>12</p><p>Item 2. Properties</p>
  <p>ITEM 1. BUSINESS</p><p>General</p><p>Lamp Works, Inc. was incorporated in Ohio in 1950. Lamp Works, Inc. (together with its subsidiaries, &#8220;we&#8221; or the &#8220;Company&#8221;) is a leading maker of lamps and lighting products in the U.S. and Canada. ${long}</p>
  <p>${long}</p><p>As of December 31, 2025, we had approximately 1,250 full-time employees, of whom 300 were covered by union contracts.</p><p>${"More words here. ".repeat(200)}</p><p>Item 1A. Risk Factors</p>`);

test("finds the business part past the table of contents", () => {
  assert.match(businessPart(report)!, /^\s*General\nLamp Works/);
  assert.deepEqual(sentences("We sell lamps in the U.S. and Canada. Sales were $2.1 million. Acme Inc. Lamps is ours."), ["We sell lamps in the U.S. and Canada.", "Sales were $2.1 million.", "Acme Inc. Lamps is ours."]);
});

test("describes a company in its own words and counts its staff", () => {
  const o = openingOf(report, "Lamp Works, Inc.");
  assert.match(describe(o, "Lamp Works, Inc.")!, /^Lamp Works, Inc\. is a leading maker of lamps and lighting products in the U\.S\. and Canada\./);
  assert.equal(employees(o), 1250);
  assert.equal(employees({ people: ["As of December 31, 2025 and 2024, our Company had approximately 65,900 and 69,700 employees, respectively."] }), 65900);
  assert.equal(employees({ people: ["We employ approximately 2.1 million associates worldwide as of January 31, 2026."] }), 2.1e6);
  assert.equal(employees({ people: ["Our 401(k) plan is open to employees after 90 days."] }), null);
  const now = new Date().getFullYear(), one = (s: string) => employees({ people: [s] });
  assert.equal(one(`As of December 31, ${now - 3}, ${now - 2} and ${now - 1}, we had 22,234, 17,113 and 12,587 full-time employees, respectively.`), 12587);
  assert.equal(one(`As of December 28, ${now}, we employed approximately 3,600 full-time staff members in the United States and an additional 1,300 in our international locations.`), 4900);
  assert.equal(one("As of December 31, 2012, the Company had 5,723 employees."), null);
  assert.equal(one(`As of December 31, ${now}, our R&D team consisted of 582 professionals.`), null);
  assert.equal(one("Under Executive Order 14210 the Department had a reduction in force of approximately 3,500 employees at the FDA."), null);
  assert.equal(one("Additionally, we own 28.9% of a business that employs over 42,000 people worldwide."), null);
});
