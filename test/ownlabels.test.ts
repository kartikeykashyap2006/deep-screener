import assert from "node:assert/strict";
import { test } from "node:test";
import { parseInstance } from "../pipeline/instance.ts";

const context = (id: string, start: string, end: string, extra = "") => `<context id="${id}"><entity><identifier>1</identifier>${extra}</entity><period><startDate>${start}</startDate><endDate>${end}</endDate></period></context>`;
const line = (tag: string, id: string, value: number) => `<own:${tag} contextRef="${id}" decimals="-6" unitRef="usd">${value}</own:${tag}>`;

test("a company's own spending lines are added up, only for periods where all are there", () => {
  const part = '<segment><xbrldi:explicitMember dimension="x">own:EastMember</xbrldi:explicitMember></segment>';
  const xml = `<xbrl>${context("a", "2025-01-01", "2025-12-31")}${context("b", "2024-01-01", "2024-12-31")}${context("c", "2025-01-01", "2025-12-31", part)}<unit id="usd"><measure>iso4217:USD</measure></unit>
${line("Plants", "a", 70)}${line("Offices", "a", 30)}${line("Plants", "b", 60)}${line("Plants", "c", 5)}${line("Offices", "c", 5)}</xbrl>`;
  const report = { accn: "1", form: "10-K", filed: "2026-02-01" }, read = (names?: string[]) => parseInstance(xml, report, "", names && { OwnCapitalSpending: names }).facts["us-gaap"].OwnCapitalSpending?.units.USD.map((f) => [f.start, f.end, f.val]);
  assert.deepEqual(read(["Plants", "Offices"]), [["2025-01-01", "2025-12-31", 100]]);
  assert.equal(read(["Plants"])!.length, 2);
  assert.deepEqual(read(["Plants", "Shops|Offices"]), [["2025-01-01", "2025-12-31", 100]]);
  assert.equal(read(), undefined);
});

test("money spent counts as spent whatever its sign, and each currency stays apart", () => {
  const xml = `<xbrl>${context("a", "2025-01-01", "2025-12-31")}<unit id="usd"><measure>iso4217:USD</measure></unit><unit id="cny"><measure>iso4217:CNY</measure></unit>
${line("Plants", "a", -70)}${line("Plants", "a", -500).replace('"usd"', '"cny"')}</xbrl>`;
  const { units } = parseInstance(xml, { accn: "1", form: "20-F", filed: "2026-02-01" }, "", { OwnCapitalSpending: ["Plants"] }).facts["us-gaap"].OwnCapitalSpending;
  assert.deepEqual([units.USD.map((f) => f.val), units.CNY.map((f) => f.val)], [[70], [500]]);
});

test("a parent named by its ticker is the company itself", () => {
  const parent = '<segment><xbrldi:explicitMember dimension="dei:LegalEntityAxis">cnk:CnkMember</xbrldi:explicitMember></segment>';
  const xml = `<xbrl>${context("a", "2025-01-01", "2025-12-31", parent)}<unit id="usd"><measure>iso4217:USD</measure></unit><us-gaap:ProfitLoss contextRef="a" unitRef="usd">124</us-gaap:ProfitLoss></xbrl>`;
  const read = (symbol?: string) => parseInstance(xml, { accn: "1", form: "10-Q", filed: "2026-02-01" }, "Cinemark Holdings", {}, symbol).facts["us-gaap"].ProfitLoss?.units.USD[0].val;
  assert.deepEqual([read("CNK"), read()], [124, undefined]);
});

test("debt told only for each half of the company is added up, for a day on which both halves are known", () => {
  const at = (id: string, end: string, member: string) => `<context id="${id}"><entity><segment><xbrldi:explicitMember dimension="us-gaap:StatementBusinessSegmentsAxis">x:${member}</xbrldi:explicitMember></segment></entity><period><instant>${end}</instant></period></context>`;
  const debt = (c: string, n: number) => `<us-gaap:LongTermDebt contextRef="${c}" unitRef="usd">${n}</us-gaap:LongTermDebt>`;
  const xml = `<xbrl>${at("a", "2025-12-31", "MakerMember")}${at("b", "2025-12-31", "BankMember")}${at("c", "2024-12-31", "BankMember")}<unit id="usd"><measure>iso4217:USD</measure></unit>${debt("a", 3)}${debt("b", 4)}${debt("c", 9)}</xbrl>`;
  const { units } = parseInstance(xml, { accn: "1", form: "10-K", filed: "2026-02-01" }, "", { OwnDebt: ["LongTermDebt@MakerMember", "LongTermDebt@BankMember"] }).facts["us-gaap"].OwnDebt;
  assert.deepEqual(units.USD.map((f) => [f.end, f.val]), [["2025-12-31", 7]]);
});
