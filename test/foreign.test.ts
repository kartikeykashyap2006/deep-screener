import assert from "node:assert/strict";
import test from "node:test";
import { buildForeign, findMentions, parseCover, parseForeignInstance, parseRatio, quantity, ratioFromCover, upToBalance, type Cover } from "../pipeline/foreign.ts";
import { parseFx, usdRateAt } from "../pipeline/fx.ts";
import { bankParts, ifrsToUs, ownSplits, reportingCurrency } from "../pipeline/ifrs.ts";
import type { Fact, Facts } from "../pipeline/statements.ts";

const fact = (year: number, val: number, form = "20-F", filed = `${year + 1}-03-01`): Fact => ({ start: `${year}-01-01`, end: `${year}-12-31`, val, form, filed, fy: year, fp: "FY", accn: `${form}-${filed}` });
const at = (f: Fact): Fact => { const { start: _, ...rest } = f; return rest; };
const tag = (unit: string, list: Fact[]) => ({ units: { [unit]: list } });
// Two years, reported in Taiwan dollars with a dollar column for the latest year only.
const ifrs = (): Facts => {
  const small: Facts = {
    Revenue: { units: { TWD: [fact(2023, 1000), fact(2024, 1500), fact(2023, 1000, "20-F", "2025-03-01")], USD: [fact(2024, 50)] } },
    ProfitLoss: tag("TWD", [fact(2023, 210), fact(2024, 330)]),
    ProfitLossAttributableToNoncontrollingInterests: tag("TWD", [fact(2023, 10), fact(2024, 30)]),
    ProfitLossBeforeTax: tag("TWD", [fact(2023, 250), fact(2024, 400)]),
    CashFlowsFromUsedInOperatingActivities: tag("TWD", [fact(2023, 300), fact(2024, 500)]),
    PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities: tag("TWD", [fact(2023, -100), fact(2024, 120)]),
    BasicEarningsLossPerShare: tag("TWD/shares", [fact(2023, 2), fact(2024, 3)]),
    WeightedAverageShares: tag("shares", [fact(2023, 100), fact(2024, 100)]),
    Assets: { units: { TWD: [at(fact(2023, 5000)), at(fact(2024, 6000))], USD: [at(fact(2024, 200))] } },
    Equity: tag("TWD", [at(fact(2023, 3000)), at(fact(2024, 3300))]),
    NoncontrollingInterests: tag("TWD", [at(fact(2023, 100)), at(fact(2024, 300))]),
  };
  // Everything but earnings per share is in millions.
  for (const [t, { units }] of Object.entries(small)) if (!t.includes("PerShare")) for (const l of Object.values(units)) for (const f of l) f.val *= 1e6;
  return small;
};
const millions = (r: (number | null)[]) => r.map((v) => (v === null ? null : v / 1e6));
const none = { cik: -1, symbol: "TEST", name: "Test", form: "20-F" };

test("picks the reporting currency, not the convenience translation", () => assert.equal(reportingCurrency([ifrs()]), "TWD"));
test("a company that changed currency uses the one it reports in now", () => {
  assert.equal(reportingCurrency([{ Assets: { units: { EUR: [2018, 2019, 2020, 2021].map((y) => at(fact(y, 1))), USD: [2022, 2023].map((y) => at(fact(y, 1))) } } }]), "USD");
});
test("yearly-only company: no quarters, and the last 12 months are the latest year", async () => {
  const b = (await buildForeign({ facts: { "ifrs-full": ifrs() }, company: none, splits: [] }))!;
  assert.deepEqual(b.annual.labels, ["FY 2023", "FY 2024"]);
  assert.deepEqual(millions(b.annual.rows.revenue), [1000, 1500]);
  assert.deepEqual(millions(b.annual.rows.netIncome), [200, 300], "profit belonging to other owners is taken off");
  assert.deepEqual(millions(b.annual.rows.equity), [2900, 3000]);
  assert.deepEqual(millions(b.annual.rows.freeCashFlow), [200, 380], "a payment tagged as a negative is still a payment");
  assert.deepEqual(b.quarterly.labels, []);
  assert.equal(b.ttm.ends[0], "2024-12-31");
  assert.equal(b.ttm.rows.revenue[0], 1500e6);
  assert.equal(b.currency, "TWD");
  assert.equal(b.shares, 100e6);
  assert.equal(b.adrRatio, null, "unknown stays unknown");
  assert.equal(b.annual.rows.rnd[0], null);
});
test("a later restatement wins, and a tag that is missing one year falls back to the next", () => {
  const f = ifrs();
  f.Revenue.units.TWD.push(fact(2023, 990e6, "20-F", "2026-03-01"));
  delete f.ProfitLossAttributableToNoncontrollingInterests;
  f.ProfitLossAttributableToOwnersOfParent = tag("TWD", [fact(2024, 300e6)]);
  const us = ifrsToUs(f, "TWD");
  assert.equal(us.Revenues.units.USD.filter((x) => x.end === "2023-12-31").sort((a, b) => (a.filed < b.filed ? 1 : -1))[0].val, 990e6);
  assert.deepEqual(us.NetIncomeLoss.units.USD.map((x) => [x.end.slice(0, 4), x.val]).sort(), [["2023", 210e6], ["2024", 300e6]]);
  assert.equal(us.NetIncomeLoss.units.USD[0].form, "10-K");
});
const restated = (shares: [number, number], eps: [number, number]): Facts => ({
  WeightedAverageNumberOfSharesOutstandingBasic: tag("shares", [fact(2023, shares[0]), fact(2023, shares[1], "20-F", "2025-03-01")]),
  EarningsPerShareBasic: tag("USD/shares", [fact(2023, eps[0]), fact(2023, eps[1], "20-F", "2025-03-01")]),
});
test("finds a real share split in the restated figures, and uses Yahoo only for its date", () => {
  const split = [{ date: "2024-10-09", ratio: 5 }];
  assert.deepEqual(ownSplits(restated([100, 500], [10, 2]), split), split);
  assert.deepEqual(ownSplits(restated([100, 500], [10, 2]), []), [{ date: "2025-03-01", ratio: 5 }]);
});
test("a change in the depositary share ratio is not a share split", () => assert.deepEqual(ownSplits(restated([100, 100], [10, 10]), [{ date: "2024-10-09", ratio: 5 }]), []));
test("shares tagged in thousands by mistake are put right", async () => {
  const f = ifrs();
  f.ProfitLoss = tag("TWD", [fact(2023, 210e6), fact(2024, 330e6)]);
  f.ProfitLossAttributableToNoncontrollingInterests = tag("TWD", [fact(2023, 10e6), fact(2024, 30e6)]);
  f.WeightedAverageShares = tag("shares", [fact(2023, 1e5), fact(2024, 1e5)]);
  const b = (await buildForeign({ facts: { "ifrs-full": f }, company: none, splits: [] }))!;
  assert.deepEqual(b.annual.rows.sharesBasic, [1e8, 1e8]);
});

test("reads quantities in words, digits and fractions", () => {
  for (const [text, value] of [["five common", 5], ["one-half of one", 0.5], ["1/10th of", 0.1], ["0.25 of a", 0.25], ["two (2) ordinary", 2], ["twenty-five ordinary", 25], ["one hundred ordinary", 100], ["three-fifths of", 0.6], ["an ordinary", 1], ["one ordinary", 1], ["2,000 shares", 2000], ["one tenth of", 0.1]] as const)
    assert.ok(Math.abs(quantity(text)!.value - value) < 1e-9, `${text} -> ${quantity(text)?.value}`);
  assert.equal(quantity("such ordinary"), null);
});
test("reads the ratio from cover wording", () => {
  for (const [text, value] of [
    ["American Depositary Shares, each representing five common shares, par value NT$10 each", 5], ["American Depositary Shares, each representing 0.5 of an ordinary share", 0.5],
    ["American Depositary Shares, each representing one-tenth of one ordinary share", 0.1], ["Each ADS represents two (2) Class A ordinary shares", 2],
    ["American Depositary Shares, every ten representing one ordinary share", 0.1], ["every ten American Depositary Shares representing one ordinary share", 0.1],
    ["American Depositary Shares (evidenced by American Depositary Receipts), each representing one common share", 1], ["American Depositary Shares", null],
    ["American Depositary Shares, each representing 10 CPOs, each CPO representing two A shares and one B share", null], ["American Depositary Shares representing such ordinary shares", null],
    ["American Depositary Shares, each representingone common share", 1], ["American depositary shares, 13 of which represent 10 Class A ordinary shares", 0.769231],
    ["American Depositary Shares, every threerepresenting two Class A ordinary shares", 0.666667], ["each representing one and one quarter (1.25) of our ordinary shares", 1.25], ["there were 25,480,585 ADSs equivalent to 50,961,170 ordinary shares", 2],
    ["American depositary shares, each representing 60,000 class A ordinary shares", 60000], ["we bought 274,057 of our ADSs, representing 1,370,285 common shares", null], ["BDRs of the company, each representing 1/5 of a Class A common share", null],
    ["ADSs, each representing one common share; ADSs, each representing two preferred shares", null],
  ] as const) assert.equal(parseRatio(text), value, text);
  assert.equal(findMentions("The profit rose. Each ADS represents six ordinary shares. It represents a change.").length, 1);
});
test("reads securities and shares from the SEC's cover page", () => {
  const row = (t: string, label: string, v: string) => `<tr class="re"><td class="pl" valign="top"><a onclick="Show.showAR( this, 'defref_dei_${t}', window );">${label}</a></td><td class="text">${v}<span></span></td></tr>`;
  const c = parseCover(row("DocumentInformationLineItems", "Document Information [Line Items]", "&#160;") + row("Security12bTitle", "Title", "American Depositary Shares representing two ordinary shares with a nominal value of &#8364;0.07 each") + row("TradingSymbol", "Trading Symbol", "TEST")
    + row("DocumentInformationLineItems", "Document Information [Line Items]", "") + row("Security12bTitle", "Title", "2.5% Notes due 2026") + row("TradingSymbol", "Trading Symbol", "TEST/26") + row("EntityCommonStockSharesOutstanding", "Shares", "5,689,891,670"));
  assert.deepEqual(c.securities.map((s) => s.symbol), ["TEST", "TEST/26"]);
  assert.equal(c.shares[0].val, 5689891670);
  const cover = (over: Partial<Cover>): Cover => ({ accn: "", form: "20-F", filed: "", period: "", securities: [], shares: [], ...over });
  assert.equal(ratioFromCover(cover(c), "TEST", "20-F"), 2);
  assert.equal(ratioFromCover(cover({ securities: [{ title: "Ordinary Shares", symbol: "TEST" }] }), "TEST", "20-F"), 1);
  assert.equal(ratioFromCover(cover({ securities: [{ title: "American Depositary Shares", symbol: "TEST" }] }), "TEST", "20-F"), null);
  assert.equal(ratioFromCover(null, "TEST", "40-F"), 1);
  assert.equal(ratioFromCover(null, "TEST", "20-F"), null);
});
test("reads IFRS figures from a single report", () => {
  const xml = `<context id="a"><entity/><period><startDate>2025-04-01</startDate><endDate>2026-03-31</endDate></period></context><unit id="u"><measure>iso4217:JPY</measure></unit><unit id="p"><divide><unitNumerator><measure>iso4217:JPY</measure></unitNumerator><unitDenominator><measure>xbrli:shares</measure></unitDenominator></divide></unit>
    <ifrs-full:Revenue contextRef="a" unitRef="u" decimals="-6">500</ifrs-full:Revenue><ifrs-full:BasicEarningsLossPerShare contextRef="a" unitRef="p" decimals="2">2.5</ifrs-full:BasicEarningsLossPerShare>`;
  const f = parseForeignInstance(xml, { accn: "1", form: "20-F", filed: "2026-06-20" })["ifrs-full"];
  assert.equal(f.Revenue.units.JPY[0].val, 500);
  assert.equal(f.BasicEarningsLossPerShare.units["JPY/shares"][0].val, 2.5);
});

test("exchange rates: turns yen per dollar around, and dollars are always 1", () => {
  const t = (iso: string) => Date.parse(iso) / 1000;
  const fx = parseFx({ chart: { result: [{ meta: { regularMarketPrice: 160, regularMarketTime: t("2026-12-24") }, timestamp: [t("2026-10-31T23:00:00Z"), t("2026-12-01")], indicators: { quote: [{ close: [150, null] }] } }] } }, true)!;
  assert.equal(fx.latest, 1 / 160);
  assert.deepEqual(fx.months, [["2026-11-01", 1 / 150]]);
  assert.equal(usdRateAt("USD", "2001-01-01"), 1);
  assert.equal(usdRateAt("XXX", "2020-01-01"), null);
  assert.equal(parseFx({}, false), null);
});

test("an interim report's figures stop at its balance sheet date", () => {
  const flow = (start: string, end: string): Fact => ({ start, end, val: 5, form: "6-K", filed: "2026-08-10", fy: null, fp: null, accn: "a" });
  const { "ifrs-full": kept } = upToBalance({ "ifrs-full": { Assets: tag("EUR", [{ end: "2026-06-30", val: 9, form: "6-K", filed: "2026-08-10", fy: null, fp: null, accn: "a" }]), Revenue: tag("EUR", [flow("2026-01-01", "2026-06-30"), flow("2026-07-01", "2026-08-06")]) } });
  assert.deepEqual(kept.Revenue.units.EUR.map((f) => f.end), ["2026-06-30"]);
});

test("a foreign bank's lending and fees are added up, for one that states no total income", () => {
  const tag = (...list: Fact[]) => ({ units: { KRW: list } });
  const parts = { InterestRevenueExpense: tag(fact(2024, 80), fact(2025, 90)), FeeAndCommissionIncomeExpense: tag(fact(2024, 20), fact(2025, 25)) };
  assert.deepEqual(bankParts(parts, "KRW").map((x) => x.val), [100, 115]);
});
