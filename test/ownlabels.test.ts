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
