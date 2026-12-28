// Foreign companies report in 20-F and 40-F forms, often under international rules (IFRS) and in
// their own currency. This rewrites such facts into the labels, forms and unit that
// buildStatements already understands, so there is one set of rules for building statements.
import { day, type Fact, type Facts, type Split } from "./statements.ts";

/** One US label, and what may fill it: best first, looked up period by period. A list inside is a sum. */
type Source = string | { all: string[][] } | { any: string[][] } | { less: [string, string] };
type Line = { to: string; from: Source[]; outflow?: boolean; most?: boolean; unit?: "perShare" | "shares" };

const DA = [["AdjustmentsForDepreciationExpense", "DepreciationExpense", "DepreciationPropertyPlantAndEquipment"], ["AdjustmentsForAmortisationExpense", "AmortisationExpense", "AmortisationIntangibleAssetsOtherThanGoodwill"]];
const LINES: Line[] = [
  { to: "Revenues", from: ["Revenue", "RevenueFromContractsWithCustomers", "RevenueAndOperatingIncome", { all: [["RevenueFromSaleOfGoods"], ["RevenueFromRenderingOfServices"]] }, "RevenueFromSaleOfGoods", "RevenueFromRenderingOfServices", "RevenueFromRenderingOfTelecommunicationServices", "RevenueFromSaleOfGold", "RevenueFromRenderingOfTransportServices"] },
  { to: "InterestIncomeExpenseNet", from: ["InterestRevenueExpense"] },
  { to: "CostOfRevenue", from: ["CostOfSales"] },
  { to: "GrossProfit", from: ["GrossProfit"] },
  { to: "ResearchAndDevelopmentExpense", from: ["ResearchAndDevelopmentExpense"] },
  { to: "SellingGeneralAndAdministrativeExpense", from: ["SellingGeneralAndAdministrativeExpense", "DistributionAndAdministrativeExpense", { all: [["SalesAndMarketingExpense", "DistributionCosts", "SellingExpense"], ["AdministrativeExpense", "GeneralAndAdministrativeExpense"]] }] },
  { to: "ProvisionForLoanLeaseAndOtherLosses", from: ["ImpairmentLossImpairmentGainAndReversalOfImpairmentLossDeterminedInAccordanceWithIFRS9", "AdjustmentsForImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLossLoansAndAdvances", "ImpairmentLossOnFinancialAssets"] },
  { to: "OperatingIncomeLoss", from: ["ProfitLossFromOperatingActivities"] },
  { to: "InterestExpense", from: ["InterestExpense", "FinanceCosts", "InterestExpenseOnBorrowings"], outflow: true },
  { to: "InvestmentIncomeInterest", from: ["RevenueFromInterest", "FinanceIncome"] },
  { to: "IncomeLossFromContinuingOperationsBeforeIncomeTaxes", from: ["ProfitLossBeforeTax"] },
  { to: "IncomeTaxExpenseBenefit", from: ["IncomeTaxExpenseContinuingOperations"] },
  { to: "NetIncomeLoss", from: ["ProfitLossAttributableToOwnersOfParent", { less: ["ProfitLoss", "ProfitLossAttributableToNoncontrollingInterests"] }, "ProfitLossAttributableToOrdinaryEquityHoldersOfParentEntity", "ProfitLoss"] },
  { to: "EarningsPerShareBasic", from: ["BasicEarningsLossPerShare", "BasicAndDilutedEarningsLossPerShare", "BasicEarningsLossPerShareFromContinuingOperations"], unit: "perShare" },
  { to: "EarningsPerShareDiluted", from: ["DilutedEarningsLossPerShare", "BasicAndDilutedEarningsLossPerShare", "DilutedEarningsLossPerShareFromContinuingOperations"], unit: "perShare" },
  { to: "WeightedAverageNumberOfSharesOutstandingBasic", from: ["WeightedAverageShares"], unit: "shares" },
  { to: "WeightedAverageNumberOfDilutedSharesOutstanding", from: ["AdjustedWeightedAverageShares"], unit: "shares" },
  { to: "CommonStockDividendsPerShareDeclared", from: ["DividendsRecognisedAsDistributionsToOwnersPerShare", "DividendsPaidOrdinarySharesPerShare"], unit: "perShare" },

  { to: "NetCashProvidedByUsedInOperatingActivities", from: ["CashFlowsFromUsedInOperatingActivities", "CashFlowsFromUsedInOperatingActivitiesContinuingOperations"] },
  { to: "DepreciationDepletionAndAmortization", from: ["AdjustmentsForDepreciationAndAmortisationExpense", "DepreciationAndAmortisationExpense", { all: DA }, "AdjustmentsForDepreciationAndAmortisationExpenseAndImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss", { any: DA }], outflow: true },
  { to: "ShareBasedCompensation", from: ["AdjustmentsForSharebasedPayments", "ExpenseFromSharebasedPaymentTransactionsWithEmployees"] },
  { to: "PaymentsToAcquirePropertyPlantAndEquipment", from: ["PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities", "PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets", "PurchaseOfOtherLongtermAssetsClassifiedAsInvestingActivities", "PurchaseOfMiningAssets"], outflow: true },
  { to: "PaymentsToAcquireBusinessesNetOfCashAcquired", from: ["CashFlowsUsedInObtainingControlOfSubsidiariesOrOtherBusinessesClassifiedAsInvestingActivities"] },
  { to: "NetCashProvidedByUsedInInvestingActivities", from: ["CashFlowsFromUsedInInvestingActivities", "CashFlowsFromUsedInInvestingActivitiesContinuingOperations"] },
  { to: "PaymentsOfDividendsCommonStock", from: ["DividendsPaidToEquityHoldersOfParentClassifiedAsFinancingActivities", "DividendsPaidClassifiedAsFinancingActivities", "DividendsPaidOrdinaryShares"], outflow: true, most: true },
  { to: "PaymentsForRepurchaseOfCommonStock", from: ["PaymentsToAcquireOrRedeemEntitysShares", "PurchaseOfTreasuryShares"], outflow: true },
  { to: "NetCashProvidedByUsedInFinancingActivities", from: ["CashFlowsFromUsedInFinancingActivities", "CashFlowsFromUsedInFinancingActivitiesContinuingOperations"] },

  { to: "CashAndCashEquivalentsAtCarryingValue", from: ["CashAndCashEquivalents", { all: [["Cash"], ["CashEquivalents", "ShorttermDepositsClassifiedAsCashEquivalents"]] }, "CashAndCashEquivalentsIfDifferentFromStatementOfFinancialPosition", "Cash"] },
  { to: "ShortTermInvestments", from: ["CurrentInvestments", "ShorttermDepositsNotClassifiedAsCashEquivalents"] },
  { to: "AccountsReceivableNetCurrent", from: ["TradeAndOtherCurrentReceivables", "CurrentTradeReceivables"] },
  { to: "InventoryNet", from: ["Inventories"] },
  { to: "AssetsCurrent", from: ["CurrentAssets"] },
  { to: "PropertyPlantAndEquipmentNet", from: ["PropertyPlantAndEquipment", "PropertyPlantAndEquipmentIncludingRightofuseAssets"] },
  { to: "Goodwill", from: ["Goodwill"] },
  { to: "IntangibleAssetsNetExcludingGoodwill", from: ["IntangibleAssetsOtherThanGoodwill"] },
  { to: "Assets", from: ["Assets", { all: [["NoncurrentAssets"], ["CurrentAssets"]] }] },
  { to: "AccountsPayableCurrent", from: ["TradeAndOtherCurrentPayables", "TradeAndOtherCurrentPayablesToTradeSuppliers"] },
  { to: "ContractWithCustomerLiabilityCurrent", from: ["CurrentContractLiabilities"] },
  { to: "DebtCurrent", from: ["CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings", { any: [["ShorttermBorrowings"], ["CurrentPortionOfLongtermBorrowings"]] }] },
  { to: "LiabilitiesCurrent", from: ["CurrentLiabilities"] },
  { to: "LongTermDebtNoncurrent", from: ["LongtermBorrowings", { any: [["NoncurrentPortionOfNoncurrentBondsIssued"], ["NoncurrentPortionOfNoncurrentLoansReceived"], ["NoncurrentPortionOfNoncurrentNotesAndDebenturesIssued"], ["NoncurrentPortionOfOtherNoncurrentBorrowings"]] }] },
  { to: "DebtLongtermAndShorttermCombinedAmount", from: ["Borrowings"] },
  { to: "Liabilities", from: ["Liabilities"] },
  { to: "LiabilitiesAndStockholdersEquity", from: ["EquityAndLiabilities"] },
  { to: "RetainedEarningsAccumulatedDeficit", from: ["RetainedEarnings"] },
  { to: "StockholdersEquity", from: ["EquityAttributableToOwnersOfParent"] },
  { to: "MinorityInterest", from: ["NoncontrollingInterests"] },
  { to: "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", from: ["Equity"] },
];
// A bank's "revenue" is its total income after paying interest on deposits, tagged in several ways.
const BANK_REVENUE: Line = { to: "Revenues", from: ["Revenue", "GrossProfit", "RevenueAndOperatingIncome"] };
// For those that never state that total: what lending and fees bring in. Never mixed with a stated total, which can count more.
const BANK_PARTS: Line = { to: "Revenues", from: [{ all: [["InterestRevenueExpense"], ["FeeAndCommissionIncomeExpense", "FeeAndCommissionIncome"]] }] };

const ANNUAL = /^(10-K|20-F|40-F)/;
const key = (f: Fact) => `${f.start ?? ""}|${f.end}`;
type ByPeriod = Map<string, Fact[]>;

const byPeriod = (list: Fact[]): ByPeriod => {
  const m: ByPeriod = new Map();
  for (const f of list) { const k = key(f); if (m.has(k)) m.get(k)!.push(f); else m.set(k, [f]); }
  return m;
};

/** Fits one IFRS line from several tags together, keeping only reports that carry every part it needs. */
function combine(parts: { facts: ByPeriod; sign: number }[], needAll: boolean): ByPeriod {
  const out: ByPeriod = new Map();
  for (const k of new Set(parts.flatMap((p) => [...p.facts.keys()]))) {
    const have = parts.filter((p) => p.facts.has(k));
    if (needAll && have.length < parts.length) continue;
    const reports = new Map<string, { base: Fact; sum: number; n: number }>();
    for (const p of have) {
      const seen = new Set<string>();
      for (const f of p.facts.get(k)!) {
        if (seen.has(f.accn)) continue;
        seen.add(f.accn);
        const r = reports.get(f.accn) ?? { base: f, sum: 0, n: 0 };
        r.sum += p.sign * f.val; r.n++;
        reports.set(f.accn, r);
      }
    }
    // A part tagged in one report but not in another would make the later sum too small.
    const most = Math.max(...[...reports.values()].map((r) => r.n));
    const list = [...reports.values()].filter((r) => r.n === most).map((r) => ({ ...r.base, val: r.sum }));
    if (list.length) out.set(k, list);
  }
  return out;
}

function gather(facts: Facts, line: Line, units: string[]): Fact[] {
  const read = (tag: string) => byPeriod(units.flatMap((u) => facts[tag]?.units[u] ?? []));
  const firstOf = (tags: string[]): ByPeriod => {
    const m: ByPeriod = new Map();
    for (const t of tags) for (const [k, v] of read(t)) if (!m.has(k)) m.set(k, v);
    return m;
  };
  const chosen: ByPeriod = new Map();
  for (const s of line.from) {
    const found = typeof s === "string" ? read(s)
      : "less" in s ? combine([{ facts: read(s.less[0]), sign: 1 }, { facts: read(s.less[1]), sign: -1 }], true)
      : combine(("all" in s ? s.all : s.any).map((g) => ({ facts: firstOf(g), sign: 1 })), "all" in s);
    // Equinor files a part of its dividends under the first label.
    for (const [k, v] of found) if (!chosen.has(k) || (line.most && Math.abs(v[0].val) > 3 * Math.abs(chosen.get(k)![0].val))) chosen.set(k, v);
  }
  return [...chosen.values()].flat().map((f) => (line.outflow ? { ...f, val: Math.abs(f.val) } : f));
}

const asUs = (f: Fact): Fact => ({ ...f, form: ANNUAL.test(f.form) ? "10-K" : /^6-K/.test(f.form) ? "10-Q" : f.form });

/** IFRS facts under US labels, with the chosen currency in the place of dollars. */
export function ifrsToUs(ifrs: Facts, currency: string, isBank = false): Facts {
  // Insurers such as Manulife label only their fees "Revenue". What they earn from insurance is the larger line.
  const small = new Map((ifrs.Revenue?.units[currency] ?? []).map((f) => [`${f.accn}|${key(f)}`, f]));
  const larger = (ifrs.InsuranceRevenue?.units[currency] ?? []).filter((f) => f.val > (small.get(`${f.accn}|${key(f)}`)?.val ?? Infinity));
  if (larger.length) {
    const swap = new Map(larger.map((f) => [key(f), f.val]));
    ifrs = { ...ifrs, Revenue: { units: { ...ifrs.Revenue.units, [currency]: ifrs.Revenue.units[currency].map((f) => (swap.has(key(f)) ? { ...f, val: swap.get(key(f))! } : f)) } } };
  }
  const out: Facts = {};
  for (const line of LINES) {
    if (isBank && line.to === "GrossProfit") continue;
    const l = isBank && line.to === "Revenues" ? BANK_REVENUE : line;
    // Some companies forget the "per share" part of the unit on earnings per share.
    const units = l.unit === "shares" ? ["shares"] : l.unit === "perShare" ? [`${currency}/shares`, currency, "pure"] : [currency];
    const list = gather(ifrs, l, units).map(asUs);
    if (list.length) out[l.to] = { units: { [l.unit === "shares" ? "shares" : l.unit === "perShare" ? "USD/shares" : "USD"]: list } };
  }
  return out;
}

/** A bank's revenue from its two main sources. */
export const bankParts = (ifrs: Facts, currency: string): Fact[] => gather(ifrs, BANK_PARTS, [currency]).map(asUs);

/** US-rules facts with the chosen currency in the place of dollars. */
export function usInCurrency(facts: Facts, currency: string): Facts {
  const out: Facts = {};
  for (const [tag, { units }] of Object.entries(facts)) {
    const kept: Record<string, Fact[]> = {};
    if (units[currency]) kept.USD = units[currency].map(asUs);
    if (units[`${currency}/shares`]) kept["USD/shares"] = units[`${currency}/shares`].map(asUs);
    if (units.shares) kept.shares = units.shares.map(asUs);
    if (Object.keys(kept).length) out[tag] = { units: kept };
  }
  return out;
}

const CORE = ["Revenue", "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractsWithCustomers", "ProfitLoss", "ProfitLossAttributableToOwnersOfParent", "NetIncomeLoss", "ProfitLossBeforeTax",
  "CashFlowsFromUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivities", "Assets", "Equity", "StockholdersEquity", "EquityAndLiabilities", "LiabilitiesAndStockholdersEquity"];

/** The currency the latest annual reports are in. Many add a dollar column for one year "for convenience", so the one with the most figures wins. */
export function reportingCurrency(spaces: Facts[]): string | null {
  const facts: { currency: string; end: string }[] = [];
  for (const s of spaces) for (const tag of CORE) for (const [unit, list] of Object.entries(s[tag]?.units ?? {})) {
    if (/^[A-Z]{3}$/.test(unit)) for (const f of list) if (ANNUAL.test(f.form)) facts.push({ currency: unit, end: f.end });
  }
  if (!facts.length) return null;
  const last = facts.reduce((a, f) => (f.end > a ? f.end : a), "");
  const newest = new Map<string, string>(), count = new Map<string, number>();
  for (const f of facts) {
    if ((newest.get(f.currency) ?? "") < f.end) newest.set(f.currency, f.end);
    if (day(last) - day(f.end) < 3 * 366) count.set(f.currency, (count.get(f.currency) ?? 0) + 1);
  }
  return [...count].filter(([c]) => day(last) - day(newest.get(c)!) < 40).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Which rulebook the newest annual report uses, and the first year end it covers. */
export function rulebook(ifrs: Facts, us: Facts): { main: "ifrs" | "us"; since: string } {
  const ends = (s: Facts, tags: string[]) => tags.flatMap((t) => Object.values(s[t]?.units ?? {}).flat()).filter((f) => ANNUAL.test(f.form)).map((f) => f.end).sort();
  const a = ends(ifrs, ["Assets", "ProfitLoss", "CashFlowsFromUsedInOperatingActivities"]), b = ends(us, ["Assets", "NetIncomeLoss", "ProfitLoss", "NetCashProvidedByUsedInOperatingActivities"]);
  const main = (a.at(-1) ?? "") >= (b.at(-1) ?? "") && a.length ? "ifrs" : "us";
  const flows = main === "ifrs" ? [ifrs.ProfitLoss, ifrs.CashFlowsFromUsedInOperatingActivities] : [us.NetIncomeLoss, us.ProfitLoss, us.NetCashProvidedByUsedInOperatingActivities];
  const since = flows.flatMap((t) => Object.values(t?.units ?? {}).flat()).filter((f) => f.start && ANNUAL.test(f.form) && day(f.end) - day(f.start) > 340).map((f) => f.end).sort()[0] ?? "";
  return { main, since };
}

/** Adds the older rulebook's figures for periods before the switch, so the history stays long. */
export function joinHistory(now: Facts, before: Facts, since: string): Facts {
  const out: Facts = { ...now };
  for (const [tag, { units }] of Object.entries(before)) for (const [unit, list] of Object.entries(units)) {
    const old = list.filter((f) => f.end < since);
    if (old.length) out[tag] = { units: { ...out[tag]?.units, [unit]: [...(out[tag]?.units[unit] ?? []), ...old] } };
  }
  return out;
}

const SPLITS = [...Array.from({ length: 49 }, (_, i) => i + 2), 60, 75, 80, 100, 1.5, 1.25, 2.5];
const cleanRatio = (r: number, slack: number) => {
  const up = r >= 1 ? r : 1 / r, n = SPLITS.find((s) => Math.abs(up / s - 1) < slack);
  return n === undefined ? null : r >= 1 ? n : 1 / n;
};

/** Splits of the shares the company reports on, seen where a later report restates an earlier year's share
 *  count and earnings per share. Yahoo's list is about the US-listed receipt, whose splits are often only a
 *  change in how many ordinary shares it stands for, so it's used for the date and never on its own. */
export function ownSplits(us: Facts, listed: Split[]): Split[] {
  type Seen = { from: string; to: string; ratio: number; sure: boolean };
  const pairs = (tag: string, unit: string) => {
    const out = new Map<string, Fact[]>();
    for (const [k, l] of byPeriod(us[tag]?.units[unit] ?? [])) out.set(k, [...l].sort((a, b) => (a.filed < b.filed ? -1 : 1)));
    return out;
  };
  const seen: Seen[] = [];
  for (const [sharesTag, epsTag] of [["WeightedAverageNumberOfSharesOutstandingBasic", "EarningsPerShareBasic"], ["WeightedAverageNumberOfDilutedSharesOutstanding", "EarningsPerShareDiluted"]]) {
    const shares = pairs(sharesTag, "shares"), eps = pairs(epsTag, "USD/shares");
    for (const k of new Set([...shares.keys(), ...eps.keys()])) {
      const s = shares.get(k) ?? [], e = eps.get(k) ?? [];
      const changes = (l: Fact[], up: boolean) => l.slice(1).flatMap((f, i) => {
        const r = up ? f.val / l[i].val : l[i].val / f.val;
        return f.filed > l[i].filed && Number.isFinite(r) && r > 0 && Math.abs(r - 1) > 0.15 ? [{ from: l[i].filed, to: f.filed, r }] : [];
      });
      const bySales = changes(s, true), byEps = changes(e, false);
      for (const c of bySales) {
        const ratio = cleanRatio(c.r, 0.012), same = byEps.find((x) => x.from < c.to && x.to > c.from);
        if (ratio === null) continue;
        // Earnings that were restated by the same factor confirm it; ones that stayed put rule it out.
        if (same ? Math.abs(same.r / ratio - 1) > 0.12 : e.some((f) => f.filed <= c.from) && e.some((f) => f.filed >= c.to) && Math.abs(e[0].val) > 0) continue;
        seen.push({ from: c.from, to: c.to, ratio, sure: !!same });
      }
      if (s.length < 2) for (const c of byEps) {
        const ratio = cleanRatio(c.r, 0.03), match = listed.some((y) => y.date > c.from && y.date <= c.to && ratio !== null && Math.abs(y.ratio / ratio - 1) < 0.01);
        if (ratio !== null) seen.push({ from: c.from, to: c.to, ratio, sure: match });
      }
    }
  }
  // Several years show the same split. Narrow it down to the time they all agree on.
  const groups: (Seen & { votes: number })[] = [];
  for (const s of seen.sort((a, b) => (a.to < b.to ? -1 : 1))) {
    const g = groups.find((x) => x.ratio === s.ratio && x.from < s.to && s.from < x.to);
    if (!g) groups.push({ ...s, votes: 1 });
    else { g.from = g.from > s.from ? g.from : s.from; g.to = g.to < s.to ? g.to : s.to; g.votes++; g.sure ||= s.sure; }
  }
  return groups.filter((g) => g.sure || g.votes >= 2).map((g) => ({
    date: listed.find((y) => y.date > g.from && y.date <= g.to && Math.abs(y.ratio / g.ratio - 1) < 0.01)?.date ?? g.to, ratio: g.ratio,
  }));
}
