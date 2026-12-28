// Which SEC labels feed each line of the statements. Companies switch labels over the
// years, so each line lists every label we accept, best first.
//   exact: always the company's total when present, so it goes ahead of everything else
//   tags: use the first label that has a value for the period
//   max:  use the largest (a total such as Revenues is never smaller than its parts)
//   sum:  if nothing above matched, add these groups together (all must be present)
//   partial: use the largest of these when it is well above what the rest gave
//   parts: add these groups up, and use that where no exact label is there and it beats the rest
//   any:  like sum, but missing groups count as zero
import { OWN_CAPEX_TAG, OWN_CASH_TAG, OWN_DEBT_TAG, OWN_DEPRECIATION_TAG, OWN_INTEREST_TAG, OWN_SALES_TAG } from "./ownlabels.ts";

/** Profit less the part that belongs to minority owners, for those who only state the two (Hagerty). Worked out in statements.ts. */
export const OWNERS_PROFIT = "OwnersProfit";
export type Unit = "usd" | "perShare" | "shares";
const BORROWED = ["ShortTermBorrowings", "NotesAndLoansPayable", "CommercialPaper", "OtherShortTermBorrowings", "NotesPayableCurrent", "ConvertibleNotesPayableCurrent", "ConvertibleDebtCurrent", "LineOfCreditFacilityFairValueOfAmountOutstanding", "LinesOfCreditCurrent", "LoansPayableCurrent", "SeniorNotesCurrent"];
export type Item = { exact?: string[]; tags?: string[]; max?: string[]; sum?: string[][]; any?: string[][]; parts?: string[][]; partial?: string[]; unit?: Unit; average?: boolean };

export const FLOWS: Record<string, Item> = {
  revenue: {
    exact: [OWN_SALES_TAG],
    max: [
      "Revenues", "RegulatedAndUnregulatedOperatingRevenue", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet", "RevenueFromContractWithCustomerIncludingAssessedTax",
      "SalesRevenueGoodsNet", "SalesRevenueServicesNet", "RevenuesNetOfInterestExpense", "RealEstateRevenueNet", "OperatingLeasesIncomeStatementLeaseRevenue", "OperatingLeaseLeaseIncome",
      "RegulatedOperatingRevenue", "RegulatedOperatingRevenueWater", "RegulatedOperatingRevenueElectricNonNuclear", "RegulatedOperatingRevenueGas", "ElectricUtilityRevenue", "OilAndGasRevenue", "HealthCareOrganizationRevenue", "ContractsRevenue", "RoyaltyRevenue", "LicensesRevenue",
    ],
    tags: ["SalesRevenueServicesGross", "RevenueMineralSales", "HealthCareOrganizationPatientServiceRevenueLessProvisionForBadDebts"],
    // Funds, insurers and lenders without a total. Skipped when the labels above cover most of it.
    partial: ["GrossInvestmentIncomeOperating", "PremiumsEarnedNet", "InterestAndDividendIncomeOperating", "InterestAndFeeIncomeLoansAndLeases"],
  },
  netInterestIncome: { tags: ["InterestIncomeExpenseNet"] },
  nonInterestIncome: { tags: ["NoninterestIncome"] },
  costOfRevenue: { tags: ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold", "CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization", "CostOfServices"] },
  grossProfit: { tags: ["GrossProfit"] },
  rnd: { tags: ["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"] },
  sga: {
    tags: ["SellingGeneralAndAdministrativeExpense"],
    sum: [["SellingAndMarketingExpense", "MarketingExpense", "SellingExpense"], ["GeneralAndAdministrativeExpense"]],
  },
  provision: { tags: ["ProvisionForLoanLeaseAndOtherLosses", "ProvisionForLoanAndLeaseLosses", "ProvisionForCreditLosses", "FinancingReceivableCreditLossExpenseReversal", "CreditLossExpenseReversal"] },
  nonInterestExpense: { tags: ["NoninterestExpense"] },
  operatingIncome: { tags: ["OperatingIncomeLoss"] },
  // Interest received less interest paid, for those who give nothing else (Nike). Used for derived lines only.
  netInterest: { tags: ["InterestIncomeExpenseNonoperatingNet", "InterestRevenueExpenseNet", "InterestIncomeExpenseNet"] },
  netPaid: { tags: ["InterestIncomeExpenseNet", "InterestRevenueExpenseNet"] },
  otherIncome: { tags: ["NonoperatingIncomeExpense"] },
  allProfit: { tags: ["ProfitLoss", "NetIncomeLoss"] },
  interestExpense: { exact: [OWN_INTEREST_TAG], tags: ["InterestExpense", "InterestExpenseNonoperating", "InterestAndDebtExpense", "InterestExpenseDebt", "InterestExpenseOperating", "InterestExpenseDebtExcludingAmortization", "InterestExpenseBorrowings"] },
  interestOther: { tags: ["InterestExpenseOther", "InterestCostsIncurred"] },
  interestIncome: { tags: ["InvestmentIncomeInterest", "InvestmentIncomeInterestAndDividend", "InterestIncomeOther", "InvestmentIncomeNonoperating"] },
  pretaxIncome: {
    tags: [
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
      "IncomeLossIncludingPortionAttributableToNoncontrollingInterestBeforeTax",
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxes",
    ],
    sum: [["IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic"], ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesForeign"]],
  },
  incomeTax: { tags: ["IncomeTaxExpenseBenefit", "IncomeTaxExpenseBenefitContinuingOperations"] },
  netIncome: { tags: ["NetIncomeLoss", "NetIncomeLossAvailableToCommonStockholdersBasic", OWNERS_PROFIT, "ProfitLoss"] },
  epsBasic: { tags: ["EarningsPerShareBasic", "EarningsPerShareBasicAndDiluted", "IncomeLossFromContinuingOperationsPerBasicShare", "NetIncomeLossPerOutstandingLimitedPartnershipUnitBasicNetOfTax", "NetIncomeLossPerOutstandingLimitedPartnershipUnitBasic"], unit: "perShare" },
  epsDiluted: { tags: ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "IncomeLossFromContinuingOperationsPerDilutedShare", "EarningsPerShareBasic", "NetIncomeLossNetOfTaxPerOutstandingLimitedPartnershipUnitDiluted", "NetIncomeLossPerOutstandingLimitedPartnershipUnitBasicNetOfTax", "NetIncomeLossPerOutstandingLimitedPartnershipUnitBasic", "NetIncomeLossPerOutstandingLimitedPartnershipAndGeneralPartnershipUnitBasicAndDiluted"], unit: "perShare" },
  sharesBasic: { tags: ["WeightedAverageNumberOfSharesOutstandingBasic", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted", "WeightedAverageNumberOfSharesOutstandingBasicAndDiluted", "WeightedAverageLimitedPartnershipUnitsOutstanding"], unit: "shares", average: true },
  sharesDiluted: { tags: ["WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted", "WeightedAverageNumberOfSharesOutstandingBasicAndDiluted", "WeightedAverageNumberOfSharesOutstandingBasic", "WeightedAverageLimitedPartnershipUnitsOutstandingDiluted", "WeightedAverageLimitedPartnershipUnitsOutstanding", "WeightedAverageNumberOfLimitedPartnershipAndGeneralPartnershipUnitOutstandingBasicAndDiluted"], unit: "shares", average: true },
  dividendPerShare: { tags: ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"], unit: "perShare" },

  operatingCashFlow: { exact: [OWN_CASH_TAG], tags: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"] },
  depreciation: {
    exact: [OWN_DEPRECIATION_TAG],
    max: ["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAndAmortization"],
    tags: ["DepreciationAmortizationAndOther", "OtherDepreciationAndAmortization", "UtilitiesOperatingExpenseDepreciationAndAmortization", "CostOfGoodsAndServicesSoldDepreciationAndAmortization", "ResultsOfOperationsDepreciationDepletionAmortizationAndAccretion", "DepletionOfOilAndGasProperties"],
    any: [["Depreciation", "DepreciationNonproduction"], ["AmortizationOfIntangibleAssets", "AdjustmentForAmortization"]],
  },
  stockComp: { tags: ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"] },
  capex: {
    exact: [OWN_CAPEX_TAG, "PaymentsToAcquirePropertyPlantAndEquipment"],
    tags: [
      "PaymentsToAcquireProductiveAssets", "PaymentsForCapitalImprovements",
      "PaymentsToAcquireOtherPropertyPlantAndEquipment", "PaymentsToAcquireOilAndGasPropertyAndEquipment", "PaymentsToExploreAndDevelopOilAndGasProperties",
      "PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets", "PaymentsToAcquireAndDevelopRealEstate", "PaymentsToDevelopRealEstateAssets", "PaymentsToAcquireOtherProductiveAssets", "PaymentsForProceedsFromProductiveAssets", "PaymentsToAcquireMachineryAndEquipment", "PaymentsForConstructionInProcess", "PaymentsToAcquireProductiveAssetsNet", "PaymentsToAcquireBuildings",
      "PaymentsToAcquireWaterAndWasteWaterSystems", "PaymentsForFlightEquipment", "PaymentsToAcquireOilAndGasProperty", "PaymentsToAcquireOilAndGasEquipment", "PaymentsToAcquireMiningAssets", "PaymentsToDevelopSoftware", "PaymentsForSoftware",
    ],
    // Oil producers, airlines and utilities split it by kind.
    parts: [
      ["PaymentsToAcquireOilAndGasPropertyAndEquipment", "PaymentsToExploreAndDevelopOilAndGasProperties"], ["PaymentsForFlightEquipment"], ["PaymentsForConstructionInProcess"],
      ["PaymentsToAcquireOtherPropertyPlantAndEquipment", "PaymentsToAcquireMachineryAndEquipment"], ["PaymentsToAcquireOtherProductiveAssets"], ["PaymentsForCapitalImprovements"], ["PaymentsToAcquireBuildings"],
    ],
  },
  acquisitions: { tags: ["PaymentsToAcquireBusinessesNetOfCashAcquired", "PaymentsToAcquireBusinessesAndInterestInAffiliates"] },
  investingCashFlow: { tags: ["NetCashProvidedByUsedInInvestingActivities", "NetCashProvidedByUsedInInvestingActivitiesContinuingOperations"] },
  dividendsPaid: { tags: ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends", "PaymentsOfOrdinaryDividends", "PaymentsOfDividendsAndDividendEquivalentsOnCommonStockAndRestrictedStockUnits", "DistributionMadeToLimitedPartnerCashDistributionsPaid", "PartnersCapitalAccountDistributions", "PaymentsOfCapitalDistribution", "DividendsCommonStockCash", "DividendsCommonStock"] },
  buybacks: { tags: ["PaymentsForRepurchaseOfCommonStock", "PaymentsForRepurchaseOfEquity", "TreasuryStockValueAcquiredCostMethod"] },
  financingCashFlow: { tags: ["NetCashProvidedByUsedInFinancingActivities", "NetCashProvidedByUsedInFinancingActivitiesContinuingOperations"] },
};

export const BALANCES: Record<string, Item> = {
  cash: { tags: ["CashAndCashEquivalentsAtCarryingValue", "Cash", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsIncludingDisposalGroupAndDiscontinuedOperations"],
    // Banks before 2018: what they hold themselves, and what lies with the central bank.
    sum: [["CashAndDueFromBanks"], ["InterestBearingDepositsInBanks", "InterestBearingDepositsInFederalReserveAndOtherBanks"]], any: [["CashAndDueFromBanks"]] },
  shortInvestments: { tags: ["ShortTermInvestments", "MarketableSecuritiesCurrent", "DebtSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent", "AvailableForSaleSecuritiesCurrent", "OtherShortTermInvestments"] },
  receivables: { tags: ["AccountsReceivableNetCurrent", "ReceivablesNetCurrent", "AccountsAndOtherReceivablesNetCurrent", "AccountsNotesAndLoansReceivableNetCurrent"] },
  inventory: { tags: ["InventoryNet", "InventoryFinishedGoodsNetOfReserves", "RetailRelatedInventoryMerchandise"] },
  currentAssets: { tags: ["AssetsCurrent"] },
  ppe: { tags: ["PropertyPlantAndEquipmentNet", "PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization", "PublicUtilitiesPropertyPlantAndEquipmentNet", "RealEstateInvestmentPropertyNet"] },
  goodwill: { tags: ["Goodwill"] },
  intangibles: { tags: ["IntangibleAssetsNetExcludingGoodwill", "FiniteLivedIntangibleAssetsNet"] },
  totalAssets: { tags: ["Assets"] },
  payables: { tags: ["AccountsPayableCurrent", "AccountsPayableTradeCurrent", "AccountsPayableAndAccruedLiabilitiesCurrent"] },
  deferredRevenue: { tags: ["ContractWithCustomerLiabilityCurrent", "DeferredRevenueCurrent"] },
  shortDebt: { tags: ["DebtCurrent"], any: [["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent"], BORROWED] },
  currentLiabilities: { tags: ["LiabilitiesCurrent"] },
  longDebt: { tags: ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations", "LongTermNotesAndLoans"] },
  // Totals under other names. The first includes short-term debt, the second only the part of long-term debt due soon.
  allDebt: { tags: ["DebtLongtermAndShorttermCombinedAmount", "DebtAndCapitalLeaseObligations"] },
  ownDebt: { exact: [OWN_DEBT_TAG] },
  dueSoon: { tags: ["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent"] },
  borrowed: { tags: BORROWED },
  mostDebt: { tags: ["LongTermDebt", "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities"] },
  // Kinds of debt, for companies that list each one and no total. Property companies do this a lot.
  bonds: { max: ["UnsecuredDebt", "SeniorNotes", "SeniorLongTermNotes", "UnsecuredLongTermDebt"] },
  secured: { max: ["SecuredDebt", "SecuredLongTermDebt"] },
  longLoans: { max: ["LongTermNotesPayable", "LongTermLoansPayable", "LongTermLoansFromBank", "OtherLoansPayableLongTerm"] },
  loans: { max: ["LoansPayable", "NotesPayable"] },
  convertibles: { max: ["ConvertibleDebtNoncurrent", "ConvertibleNotesPayable", "ConvertibleLongTermNotesPayable", "ConvertibleDebt"] },
  longLine: { tags: ["LongTermLineOfCredit"] },
  creditLine: { tags: ["LineOfCredit"] },
  otherDebt: { tags: ["OtherLongTermDebtNoncurrent"] },
  statedDebt: { tags: ["DebtInstrumentCarryingAmount"] },
  reportedLiabilities: { tags: ["Liabilities"] },
  liabilitiesAndEquity: { tags: ["LiabilitiesAndStockholdersEquity"] },
  retainedEarnings: { tags: ["RetainedEarningsAccumulatedDeficit"] },
  equity: { tags: ["StockholdersEquity", "CommonStockholdersEquity", "PartnersCapital", "MembersEquity"] },
  minority: { tags: ["MinorityInterest", "PartnersCapitalAttributableToNoncontrollingInterest"] },
  equityWithMinority: { tags: ["StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest", "LimitedLiabilityCompanyLlcMembersEquityIncludingPortionAttributableToNoncontrollingInterest", "StockholdersEquity", "PartnersCapital"] },
};
