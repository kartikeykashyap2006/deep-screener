import { fixScales } from "../pipeline/scales.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { dropFalseZeros, fixSlips, thousandfold } from "../pipeline/company.ts";
import { parseInstance } from "../pipeline/instance.ts";
import { tidyName } from "../pipeline/names.ts";
import { currentShares, buildStatements, type Fact, type Facts, ownReports } from "../pipeline/statements.ts";

let n = 0;
const fact = (start: string | undefined, end: string, val: number, form: string, filed: string, fy = 2025): Fact => ({ ...(start && { start }), end, val, form, filed, fy, fp: null, accn: `${form}-${filed}-${n++ && ""}` });
const usd = (list: Fact[], unit = "USD") => ({ units: { [unit]: list } });

// Two calendar years, then nine months of a third. Later quarters only come as year-to-date.
const flows = (scale: number): Fact[] => [
  fact("2024-01-01", "2024-12-31", 100 * scale, "10-K", "2025-02-01", 2024),
  fact("2025-01-01", "2025-03-31", 20 * scale, "10-Q", "2025-05-01"),
  fact("2025-01-01", "2025-06-30", 50 * scale, "10-Q", "2025-08-01"),
  fact("2025-01-01", "2025-09-30", 90 * scale, "10-Q", "2025-11-01"),
  fact("2025-01-01", "2025-12-31", 140 * scale, "10-K", "2026-02-01"),
  fact("2026-01-01", "2026-03-31", 60 * scale, "10-Q", "2026-05-01", 2026),
];
const facts: Facts = { Revenues: usd(flows(10)), NetIncomeLoss: usd(flows(1)), OperatingIncomeLoss: usd(flows(2)) };

test("splits year-to-date figures into quarters, including the unreported fourth", () => {
  const { quarterly } = buildStatements(facts, [])!;
  assert.deepEqual(quarterly.labels, ["Q1 2025", "Q2 2025", "Q3 2025", "Q4 2025", "Q1 2026"]);
  assert.deepEqual(quarterly.rows.netIncome, [20, 30, 40, 50, 60]);
});
test("last 12 months = last year + this year so far - same months last year", () => {
  const { ttm, annual } = buildStatements(facts, [])!;
  assert.deepEqual(annual.labels, ["FY 2024", "FY 2025"]);
  assert.equal(ttm.rows.netIncome[0], 140 + 60 - 20);
  assert.equal(ttm.ends[0], "2026-03-31");
});
test("a later restatement replaces the first figure", () => {
  const more = { ...facts, NetIncomeLoss: usd([...flows(1), fact("2024-01-01", "2024-12-31", 95, "10-K", "2026-02-01")]) };
  assert.equal(buildStatements(more, [])!.annual.rows.netIncome[0], 95);
});
test("a fourth quarter comes from the nine months as first reported, not as restated after a sale", () => {
  const sold = (list: Fact[]) => usd([...list, fact("2025-01-01", "2025-03-31", 100, "10-Q", "2026-05-01", 2026)]);
  const out = buildStatements({ ...facts, Revenues: sold(flows(10)) }, [])!;
  assert.equal(out.ttm.rows.revenue[0], 1400 - 200 + 600); assert.equal(out.quarterly.rows.revenue[0], 100); assert.equal(out.rebased, 5);
  assert.equal(buildStatements(facts, [])!.rebased, undefined);
});
test("a producer's total sales can be below its customer sales; elsewhere the larger label wins", () => {
  const more = { ...facts, RevenueFromContractWithCustomerExcludingAssessedTax: usd(flows(14)) };
  assert.equal(buildStatements(more, [], false, true)!.annual.rows.revenue[1], 1400); assert.equal(buildStatements(more, [])!.annual.rows.revenue[1], 1960);
});
test("a full-year amount dated as the last quarter is ignored", () => {
  const out = buildStatements({ ...facts, NetIncomeLoss: usd([...flows(1), fact("2025-10-01", "2025-12-31", 140, "10-K", "2026-02-01")]) }, [])!;
  assert.equal(out.quarterly.rows.netIncome[3], 50);
});
test("figures filed before a split move to today's share basis; later ones don't", () => {
  const eps = { ...facts, EarningsPerShareDiluted: usd([
    fact("2024-01-01", "2024-12-31", 5, "10-K", "2025-02-01", 2024), fact("2025-01-01", "2025-12-31", 0.6, "10-K", "2026-02-01")], "USD/shares") };
  assert.deepEqual(buildStatements(eps, [{ date: "2025-07-01", ratio: 10 }])!.annual.rows.epsDiluted, [0.5, 0.6]);
});
test("a missing figure stays missing instead of becoming zero", () => {
  const { annual } = buildStatements({ ...facts, ResearchAndDevelopmentExpense: usd([fact("2025-01-01", "2025-12-31", 7, "10-K", "2026-02-01")]) }, [])!;
  assert.deepEqual(annual.rows.rnd, [null, 7]);
  assert.deepEqual(annual.rows.capex, [null, null]);
  assert.deepEqual(annual.rows.freeCashFlow, [null, null]);
});
test("no gross profit when the reported cost clearly covers only part of the business", () => {
  const cost = (v: number) => ({ ...facts, CostOfGoodsAndServicesSold: usd([fact("2025-01-01", "2025-12-31", v, "10-K", "2026-02-01")]) });
  assert.equal(buildStatements(cost(100), [])!.annual.rows.grossProfit[1], null);
  assert.equal(buildStatements(cost(1000), [])!.annual.rows.grossProfit[1], 400);
});
test("reads company totals, not segment figures, from a single report", () => {
  const xml = `<context id="a"><entity><identifier>1</identifier></entity><period><startDate>2026-01-01</startDate><endDate>2026-03-31</endDate></period></context>
    <context id="b"><entity><segment><xbrldi:explicitMember dimension="x">y:SegmentMember</xbrldi:explicitMember></segment></entity><period><startDate>2026-01-01</startDate><endDate>2026-03-31</endDate></period></context>
    <context id="c"><entity><segment><xbrldi:explicitMember dimension="x">us-gaap:CommonClassAMember</xbrldi:explicitMember></segment></entity><period><instant>2026-04-20</instant></period></context>
    <unit id="u"><measure>iso4217:USD</measure></unit><unit id="s"><measure>xbrli:shares</measure></unit>
    <us-gaap:Revenues contextRef="a" unitRef="u" decimals="-6">500</us-gaap:Revenues><us-gaap:Revenues contextRef="b" unitRef="u">200</us-gaap:Revenues>
    <dei:EntityCommonStockSharesOutstanding contextRef="c" unitRef="s">9</dei:EntityCommonStockSharesOutstanding>`;
  const { facts: f, classShares } = parseInstance(xml, { accn: "1", form: "10-Q", filed: "2026-05-01" });
  assert.deepEqual(f["us-gaap"].Revenues.units.USD.map((x) => [x.start, x.end, x.val]), [["2026-01-01", "2026-03-31", 500]]);
  assert.deepEqual(classShares, [{ member: "us-gaap:CommonClassAMember", end: "2026-04-20", val: 9 }]);
});
test("tidies SEC names", () => {
  assert.equal(tidyName("NVIDIA CORP"), "NVIDIA Corp");
  assert.equal(tidyName("COCA COLA CO"), "Coca Cola Co");
  assert.equal(tidyName("Apple Inc."), "Apple Inc.");
});

test("a report filed a thousand times too big is put back in step with the others", () => {
  const facts: any = {};
  for (let k = 0; k < 6; k++) facts[`T${k}`] = { units: { USD: [2021, 2022, 2023].flatMap((y) => [y - 1, y].map((p) => ({ start: `${p}-01-01`, end: `${p}-12-31`, val: (k + 1) * p * (y === 2023 ? 1000 : 1), accn: `a${y}`, fy: y, fp: "FY", form: "10-K", filed: `${y + 1}-02-01` }))) } };
  assert.equal(fixScales([facts]), 1);
  assert.deepEqual(facts.T0.units.USD.map((f: any) => f.val), [2020, 2021, 2021, 2022, 2022, 2023]);
  assert.equal(fixScales([facts]), 0);
});
test("sales filed as zero beside real costs become unknown, and a stray minus sign goes", () => {
  const t = { labels: [], ends: [], rows: { revenue: [115e6, -127e6, 143e6, 0, 5e6, 0], costOfRevenue: [null, null, null, 90e6, null, null] } };
  fixSlips(t); assert.deepEqual(t.rows.revenue, [115e6, 127e6, 143e6, null, 5e6, 0]);
});

test("spending split by kind is added up, unless the total is there", () => {
  const split = { ...facts, PaymentsToAcquireOtherPropertyPlantAndEquipment: usd(flows(1)), PaymentsToAcquireOilAndGasPropertyAndEquipment: usd(flows(5)) };
  delete (split as Record<string, unknown>).PaymentsToAcquirePropertyPlantAndEquipment;
  const plain = buildStatements({ ...facts, PaymentsToAcquirePropertyPlantAndEquipment: usd(flows(1)) }, [])!.annual.rows.capex[1]!;
  assert.equal(buildStatements(split, [])!.annual.rows.capex[1], 6 * plain);
  assert.equal(buildStatements({ ...split, PaymentsToAcquirePropertyPlantAndEquipment: usd(flows(3)) }, [])!.annual.rows.capex[1], 3 * plain);
});

test("a zero between years of heavy spending is a missing line, not thrift", () => {
  const t = { labels: [], ends: ["2019", "2020", "2021", "2022", "2023"], rows: { capex: [6e9, 0, 6e9, 1e6, 0], freeCashFlow: [1, 2, 3, 4, 5] } };
  dropFalseZeros(t); assert.deepEqual([t.rows.capex, t.rows.freeCashFlow], [[6e9, null, 6e9, 1e6, null], [1, null, 3, 4, null]]);
  const small = { labels: [], ends: ["2019", "2020"], rows: { capex: [2e6, 0] } }; dropFalseZeros(small); assert.deepEqual(small.rows.capex, [2e6, 0]);
});

test("debt listed kind by kind is added up, once each", () => {
  const at = (val: number) => usd([fact(undefined, "2025-12-31", val, "10-K", "2026-02-01")]);
  const long = (tags: Record<string, unknown>) => buildStatements({ ...facts, ...tags } as typeof facts, [])!.annual.rows.longDebt.at(-1);
  assert.equal(long({ UnsecuredDebt: at(30), SeniorNotes: at(29), SecuredDebt: at(12), NotesPayable: at(5) }), 47); // the notes are the unsecured debt
  assert.equal(long({ SeniorNotes: at(30), LineOfCredit: at(500) }), 30); // the size of the line, not what was drawn
  assert.equal(long({ LongTermDebt: at(40), LongTermDebtCurrent: at(4) }), 36);
  assert.equal(long({ LineOfCredit: at(0) }), null);
});

test("another company's figures in merger papers are left out", () => {
  const f = (val: number, form: string, accn: string) => ({ ...fact("2024-01-01", "2024-12-31", val, form, "2025-02-01"), accn });
  const kept = ownReports({ NetIncomeLoss: usd([f(616, "10-K", "a"), f(1111, "8-K", "b")]), Revenues: usd([f(2400, "10-K", "a"), f(7000, "8-K", "b"), f(2390, "8-K", "c")]) } as typeof facts);
  assert.deepEqual([kept.NetIncomeLoss.units.USD.length, kept.Revenues.units.USD.map((x) => x.val)], [1, [2400, 2390]]);
});

test("the last 12 months follow quarters corrected in the yearly report", () => {
  const list = [...flows(1).filter((f) => f.end !== "2025-09-30"), fact("2025-01-01", "2025-09-30", 110, "10-Q", "2025-11-01"), fact("2025-07-01", "2025-09-30", 60, "10-Q", "2025-11-01"),
    fact("2025-07-01", "2025-09-30", 40, "10-K", "2026-02-01"), fact("2025-10-01", "2025-12-31", 50, "10-K", "2026-02-01")];
  const { quarterly, ttm } = buildStatements({ ...facts, NetIncomeLoss: usd(list) }, [])!;
  assert.deepEqual(quarterly.rows.netIncome, [20, 30, 40, 50, 60]); assert.equal(ttm.rows.netIncome[0], 180);
});

test("sales are the label that squares with costs and profit", () => {
  const tags = { ...facts, Revenues: usd(flows(12)), RevenueFromContractWithCustomerExcludingAssessedTax: usd(flows(10)), CostsAndExpenses: usd(flows(8)) };
  assert.equal(buildStatements(tags, [])!.annual.rows.revenue[1], 1400);
  assert.equal(buildStatements({ ...tags, CostsAndExpenses: usd(flows(7)) }, [])!.annual.rows.revenue[1], 1680); // nothing fits: the largest stays
});

test("a full year dated as the last quarter becomes the year", () => {
  const list = flows(10).filter((f) => f.end !== "2025-12-31"); list.push(fact("2025-10-01", "2025-12-31", 1400, "10-K", "2026-02-01"));
  const { annual, quarterly } = buildStatements({ ...facts, Revenues: usd(list) }, [])!;
  assert.deepEqual([annual.rows.revenue[1], quarterly.rows.revenue[3]], [1400, 500]);
});

test("quarters go on after a change of year-end", () => {
  const more = [fact("2026-01-01", "2026-06-30", 700, "10-KT", "2026-08-01"), fact("2026-07-01", "2026-09-30", 410, "10-Q", "2026-11-01"), fact("2026-10-01", "2026-12-31", 415, "10-Q", "2027-02-01"), fact("2027-01-01", "2027-03-31", 420, "10-Q", "2027-05-01")];
  const { annual, quarterly } = buildStatements({ ...facts, Revenues: usd([...flows(10), ...more]) }, [])!;
  assert.equal(annual.ends.at(-1), "2025-12-31"); // the short year is no yearly column
  assert.equal(quarterly.ends.at(-1), "2027-03-31");
  assert.equal(quarterly.rows.revenue.at(-1), 420);
  assert.equal(new Set(quarterly.labels).size, quarterly.labels.length);
});

test("a year-end moved by a month: own quarters, and the same months a year before", () => {
  // As FedEx did: the year ends in December 2025, then January is a leftover before quarters that end in April.
  const list = [...flows(1).filter((f) => f.end < "2026"),
    fact("2026-01-01", "2026-04-30", 90, "10-Q", "2026-06-01", 2026), fact("2026-02-01", "2026-04-30", 70, "10-Q", "2026-06-01", 2026),
    fact("2025-01-01", "2025-04-30", 30, "10-Q", "2026-06-01", 2026), fact("2025-02-01", "2025-04-30", 24, "10-Q", "2026-06-01", 2026)];
  const { quarterly, ttm } = buildStatements({ Revenues: usd(list), NetIncomeLoss: usd(list) }, [])!;
  assert.deepEqual(quarterly.ends, ["2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31", "2026-04-30"]);
  assert.deepEqual(quarterly.rows.netIncome, [20, 30, 40, 50, 70]);
  assert.equal(ttm.rows.netIncome[0], 140 + 90 - 30);
});
test("the 12 months before, for a company with half-years only", () => {
  const half = (y: number, val: number) => fact(`${y}-01-01`, `${y}-06-30`, val, "10-Q", `${y}-08-01`, y), full = (y: number, val: number) => fact(`${y}-01-01`, `${y}-12-31`, val, "10-K", `${y + 1}-02-01`, y);
  const list = [half(2024, 45), full(2024, 100), half(2025, 50), full(2025, 120), half(2026, 90)];
  const { ttm, before } = buildStatements({ Revenues: usd(list), NetIncomeLoss: usd(list) }, [])!;
  assert.deepEqual([ttm.rows.revenue[0], before.revenue[0]], [160, 105]);
});
test("no quarter with less than nothing spent", () => {
  const spent = flows(1).map((f) => (f.end === "2025-09-30" ? { ...f, val: 45 } : f)); // restated after a sale, below the half-year
  const { quarterly } = buildStatements({ ...facts, PaymentsToAcquirePropertyPlantAndEquipment: usd(spent) }, [])!;
  assert.deepEqual(quarterly.rows.capex.slice(0, 3), [20, 30, null]);
});

test("profit before interest and tax is worked out when no operating income is filed", () => {
  const { ttm, annual } = buildStatements({ Revenues: usd(flows(10)), NetIncomeLoss: usd(flows(1)), IncomeLossFromContinuingOperationsBeforeIncomeTaxes: usd(flows(3)), InterestIncomeExpenseNonoperatingNet: usd(flows(-0.5)), DepreciationDepletionAndAmortization: usd(flows(1)) }, [])!;
  const before = annual.rows.pretaxIncome[1]!;
  assert.ok(Math.abs(annual.rows.ebit[1]! - before * (3.5 / 3)) < 1e-6);
  assert.ok(Math.abs(annual.rows.ebitda[1]! - before * (4.5 / 3)) < 1e-6);
  assert.equal(annual.rows.operatingIncome[1], null); // never shown as a filed figure
  assert.equal("netInterest" in ttm.rows, false);
});

test("a year and its quarters are taken from the same label", () => {
  // Spending: the usual label covers land for the whole year only, another one every period.
  const own = { ...facts, PaymentsToAcquirePropertyPlantAndEquipment: usd([fact("2025-01-01", "2025-12-31", 5000, "10-K", "2026-02-01")]), PaymentsForCapitalImprovements: usd(flows(1)) };
  const { annual, quarterly, ttm } = buildStatements(own, [])!;
  assert.deepEqual(quarterly.rows.capex.slice(0, 4), [20, 30, 40, 50]);
  assert.equal(annual.rows.capex[1], 140); assert.equal(ttm.rows.capex[0], 180);
});
test("what was bought is written off on a line of its own", () => {
  const { annual } = buildStatements({ ...facts, DepreciationDepletionAndAmortization: usd(flows(1)), Depreciation: usd(flows(1)), AmortizationOfIntangibleAssets: usd(flows(3)) }, [])!;
  assert.equal(annual.rows.depreciation[1], 560);
  const whole = buildStatements({ ...facts, DepreciationDepletionAndAmortization: usd(flows(4)), Depreciation: usd(flows(1)), AmortizationOfIntangibleAssets: usd(flows(3)) }, [])!;
  assert.equal(whole.annual.rows.depreciation[1], 560);
});
test("a loss filed without its minus sign, and an interest bill filed with one", () => {
  const loss = (val: number) => [fact("2025-01-01", "2025-03-31", 20, "10-Q", "2025-05-01"), fact("2025-01-01", "2025-06-30", 50, "10-Q", "2025-08-01"), fact("2025-07-01", "2025-09-30", val, "10-Q", "2025-11-01"), fact("2025-01-01", "2025-09-30", 40, "10-Q", "2025-11-01"), fact("2025-01-01", "2025-12-31", 60, "10-K", "2026-02-01")];
  const { quarterly, annual } = buildStatements({ ...facts, NetIncomeLoss: usd(loss(10)), InterestExpense: usd(flows(-1)) }, [])!;
  assert.deepEqual(quarterly.rows.netIncome.slice(0, 4), [20, 30, -10, 20]);
  assert.equal(annual.rows.interestExpense[1], 140);
});

test("a newly listed company shows its quarters, last year's too, before any yearly report", () => {
  // Honeywell Aerospace's shape: the first report covers the half year, so the first quarter is what it leaves over.
  const f = (start: string, end: string, val: number, accn: string) => ({ start, end, val, accn, fy: 2026, fp: "Q2", form: "10-Q", filed: accn === "a" ? "2026-08-01" : "2026-11-01" });
  const facts = { NetIncomeLoss: { units: { USD: [
    f("2025-01-01", "2025-06-28", 1621, "a"), f("2025-03-30", "2025-06-28", 844, "a"), f("2026-01-01", "2026-06-27", 880, "a"), f("2026-03-29", "2026-06-27", 246, "a"),
    f("2025-01-01", "2025-09-27", 2265, "b"), f("2025-06-29", "2025-09-27", 644, "b"), f("2026-01-01", "2026-09-26", 1606, "b"), f("2026-06-28", "2026-09-26", 726, "b"), f("2026-01-01", "2026-07-31", 1000, "b"),
  ] } } };
  const s = buildStatements(facts, [], false)!;
  assert.deepEqual(s.quarterly.ends, ["2025-03-29", "2025-06-28", "2025-09-27", "2025-12-31", "2026-03-28", "2026-06-27", "2026-09-26"]);
  assert.deepEqual(s.quarterly.rows.netIncome, [777, 844, 644, null, 634, 246, 726]);
  assert.equal(s.annual.rows.netIncome.at(-1), null);
});

test("sales before beer tax give way to the figure that costs and gross profit add up to", () => {
  const beer = { ...facts, RevenueFromContractWithCustomerIncludingAssessedTax: usd(flows(110)), Revenues: usd(flows(100)), CostOfRevenue: usd(flows(60)), GrossProfit: usd(flows(40)) };
  const net = buildStatements({ ...facts, Revenues: usd(flows(100)) }, [])!.annual.rows.revenue, rows = buildStatements(beer, [])!.annual.rows;
  assert.deepEqual(rows.revenue, net);
  assert.equal(rows.grossProfit.at(-1)! + rows.costOfRevenue.at(-1)!, rows.revenue.at(-1));
});

test("profit that partly belongs to others is given without their part", () => {
  const { NetIncomeLoss, EarningsPerShareBasic, EarningsPerShareDiluted, ...rest } = facts as Record<string, never>;
  const both = { ...rest, ProfitLoss: usd(flows(10)), NetIncomeLossAttributableToNoncontrollingInterest: usd(flows(3)) } as typeof facts;
  const own = buildStatements({ ...rest, NetIncomeLoss: usd(flows(7)) } as typeof facts, [])!;
  assert.deepEqual(buildStatements(both, [])!.annual.rows.netIncome, own.annual.rows.netIncome);
});

test("a share count a thousand times off is put right, but few shares before a listing stay", () => {
  const t = (sharesDiluted: number[], netIncome: number[], epsDiluted: number[]) => { const x = { labels: [], ends: [], rows: { sharesDiluted, netIncome, epsDiluted } }; thousandfold(x); return [x.rows.sharesDiluted, x.rows.epsDiluted]; };
  assert.deepEqual(t([100, 105_000, 110], [200, 210, 220], [2, 0.002, 2]), [[100, 105, 110], [2, 2, 2]]);
  assert.deepEqual(t([17, 17_000], [-34_000, 17_000], [-2, 1]), [[17_000, 17_000], [-2, 1]]);
  assert.deepEqual(t([17, 17_000], [-34, 17_000], [-2, 1]), [[17, 17_000], [-2, 1]]);
});

const owed = (...list: number[]) => usd(list.map((v, i) => fact(undefined, ["2024-12-31", "2025-12-31"][i], v, "10-K", ["2025-02-01", "2026-02-01"][i])));
const debt = (more: Facts) => buildStatements({ ...facts, Assets: owed(5000, 5000), Liabilities: owed(4000, 4000), ...more }, [])!.annual.rows.totalDebt;
test("the same debt under two labels counts once", () => {
  // The part due soon, filed again as short-term borrowing. Really different amounts are added.
  assert.deepEqual(debt({ LongTermDebtNoncurrent: owed(900, 900), LongTermDebtCurrent: owed(100, 100), ShortTermBorrowings: owed(100, 60) }), [1000, 1060]);
  // All of it is due within a year, and the total repeats it.
  assert.deepEqual(debt({ LongTermDebtCurrent: owed(200, 200), DebtInstrumentCarryingAmount: owed(201, 201) }), [200, 200]);
  // "Notes and loans payable" as the whole debt, not a short-term loan.
  assert.deepEqual(debt({ LongTermDebt: owed(1000, 1000), NotesAndLoansPayable: owed(1000, 800) }), [1000, 1000]);
});
test("a newest report that puts another year's figure on an old date is not believed", () => {
  const year = (y: number, val: number, filed: number) => fact(`${y}-01-01`, `${y}-12-31`, val, "10-K", `${filed}-02-01`, y);
  const profit = [year(2023, -25, 2024), year(2023, -25, 2025), year(2024, 14, 2025), year(2025, 150, 2026), year(2023, 150, 2026)];
  assert.deepEqual(buildStatements({ NetIncomeLoss: usd(profit) }, [])!.annual.rows.netIncome, [-25, 14, 150]);
});
test("the years before a listing come from the offering papers until there is a yearly report", () => {
  const offer = [fact("2024-01-01", "2024-12-31", 80, "S-1", "2026-03-01", 2026), fact("2025-01-01", "2025-12-31", 100, "S-1", "2026-03-01", 2026)];
  const quarters = [fact("2025-01-01", "2025-03-31", 20, "10-Q", "2026-05-01", 2026), fact("2026-01-01", "2026-03-31", 30, "10-Q", "2026-05-01", 2026)];
  const { annual, ttm } = buildStatements({ NetIncomeLoss: usd([...offer, ...quarters]) }, [])!;
  assert.deepEqual([annual.labels, annual.rows.netIncome, ttm.rows.netIncome], [["FY 2024", "FY 2025"], [80, 100], [110]]);
});
test("earnings filed in cents or without their minus sign are put right", () => {
  const years = [2023, 2024, 2025], yearly = (vals: number[], unit = "USD") => usd(years.map((y, i) => fact(`${y}-01-01`, `${y}-12-31`, vals[i], "10-K", `${y + 1}-02-01`, y)), unit);
  const run = (profit: number[], each: number[]) => buildStatements({ NetIncomeLoss: yearly(profit), EarningsPerShareDiluted: yearly(each, "USD/shares"), WeightedAverageNumberOfDilutedSharesOutstanding: yearly([1e8, 1e8, 1e8], "shares") }, [])!.annual.rows;
  assert.deepEqual(run([5e7, 6e7, 7e7], [50, 60, 70]).epsDiluted, [0.5, 0.6, 0.7]);
  assert.deepEqual(run([-5e7, -6e7, 7e7], [-0.5, 0.6, 0.7]).epsDiluted, [-0.5, -0.6, 0.7]);
});
test("a partnership's units count as its shares, and a date still to come does not", () => {
  const units = (end: string, val: number, filed: string) => fact(undefined, end, val, "10-Q", filed, 2026);
  assert.equal(currentShares({}, { LimitedPartnersCapitalAccountUnitsOutstanding: usd([units("2026-09-30", 105, "2026-11-05")], "shares") }, []), 105);
  assert.equal(currentShares({ EntityCommonStockSharesOutstanding: usd([units("2033-10-31", 195, "2023-11-08"), units("2026-11-10", 261, "2026-11-12")], "shares") }, {}, []), 261);
});
