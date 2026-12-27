// Companies that file their capital spending, or sales, under names of their own, which the SEC's combined file leaves out.
// It is read from the reports themselves. Where several lines make up the total, all of them are listed and added.
// A "|" separates names used in different years.
export const OWN_CAPEX_TAG = "OwnCapitalSpending", OWN_SALES_TAG = "OwnSales";
const OWN_CAPEX: Record<string, string[]> = {
  ABG: ["PaymentsToAcquirePropertyPlantAndEquipmentExcludingRealEstate"],
  ACCO: ["PaymentsToAcquirePropertyPlantAndEquipmentExcludesAccruedAmount"],
  AHR: ["PaymentsToDevelopRealEstateAssetsAndPaymentsForCapitalExpenditures"],
  ALX: ["PaymentsForCapitalImprovementsAndConstructionInProcessAndOther"],
  AM: ["CapitalExpendituresForSegmentPropertyAndEquipment"],
  AMBQ: ["PurchasesOfPropertyEquipmentAndSoftware"],
  ARLO: ["PaymentsToAcquirePropertyPlantAndEquipmentIncludingCapitalizedSoftware"],
  AVAH: ["PaymentsToAcquirePropertyPlantAndEquipmentAndInternalUseSoftware"],
  BMBL: ["PaymentToCapitalExpenditures"],
  CAR: ["PropertyAndEquipmentAdditions"],
  CBL: ["PaymentsToAdditionsToRealEstateAssets"],
  CDNA: ["PaymentsToAcquireCapitalExpendituresNet"],
  CI: ["PaymentsForProceedsFromPropertyPlantAndEquipment"],
  CNH: ["ExpendituresForPropertyPlantAndEquipmentNetOfAssetsUnderLeaseOrSoldWithBuyBack"],
  COP: ["PaymentToAcquireProductiveAssetsAndInvestments"],
  CRCT: ["PaymentsToAcquirePropertyPlantEquipmentAndDevelopmentOfInternalUseSoftware"],
  CTRE: ["PaymentsToAcquireEquipmentFurnitureAndFixturesAndDevelopRealEstateAssets"],
  CWH: ["PaymentsToAcquirePropertyAndEquipmentExcludingRealProperty", "PaymentsToAcquireRealProperty"],
  DBD: ["PaymentsToAcquirePropertyPlantAndEquipmentIncludingSoftware"],
  DEA: ["PaymentsToAcquireAndDevelopRealEstateNet"],
  DTE: ["PlantAndEquipmentExpendituresUtility", "PlantAndEquipmentExpendituresNonUtility"],
  EGY: ["PaymentToAcquirePropertyAndEquipmentExpendituresIncludingExplorationExpense"],
  ENSG: ["PaymentsToAcquirePropertyAndEquipment"],
  EVLV: ["PaymentsToAcquirePropertyPlantAndEquipmentNet"],
  FRT: ["CapitalExpendituresDevelopmentRedevelopment", "CapitalExpendituresOther"],
  GATX: ["PaymentstoAcquireInvestmentsandPropertyPlantandEquipment"],
  HTO: ["PaymentsToAcquireWaterSystemsUsingCompanyFunds"],
  INVX: ["PaymentsToAcquireCapitalExpenditures"],
  JBGS: ["PaymentsToDevelopRealEstateAssetsConstructionInProgressAndRealEstateAdditions"],
  LYFT: ["PaymentsToAcquirePropertyAndEquipmentAndScooterFleet"],
  MSEX: ["PaymentForUtilityPlantCapitalExpenditures"],
  NEE: ["CapitalExpendituresOfFPL", "CapitalExpendituresIndependentPowerInvestmentsAndNuclearFuelPurchases"],
  PDM: ["PaymentsForTenantImprovementsCapitalImprovementsAndToDevelopRealEstateAssets"],
  PSX: ["CapitalExpendituresAndInvestments"],
  SYM: ["PaymentsToAcquirePropertyPlantAndEquipmentAndDevelopSoftware"],
  TITN: ["PaymentsToAcquirePropertyAndEquipmentExcludingRentalFleet"],
  TKO: ["PaymentsToAcquirePropertyPlantAndEquipmentAndOther"],
  UFPT: ["PaymentsToAcquirePropertyAndEquipmentNet"],
  URI: ["PaymentsToAcquirePropertySubjectToOrAvailableForOperatingLease", "PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets|PaymentsToAcquirePropertyPlantAndEquipment|PaymentsToAcquireOtherPropertyPlantAndEquipment"],
  VC: ["PaymentsToAcquirePropertyPlantEquipmentAndIntangibleAssets"],
  VSAT: ["PaymentsToAcquirePropertyPlantEquipmentAndAcquireIntangibleAssets"],
  WHD: ["PaymentsForCapitalExpenditures"],
  ZWS: ["PaymentsToAcquirePropertyPlantAndEquipmentIncludingDiscontinuedOperations"],
};
const OWN_SALES: Record<string, string[]> = { APA: ["RevenuesAndOther"] };
/** The names to look for in this company's reports, by the label they are filed under here. */
export const ownLabels = (symbol: string): Record<string, string[]> => ({ ...(OWN_CAPEX[symbol] && { [OWN_CAPEX_TAG]: OWN_CAPEX[symbol] }), ...(OWN_SALES[symbol] && { [OWN_SALES_TAG]: OWN_SALES[symbol] }) });
export const hasOwnLabels = (symbol: string) => symbol in OWN_CAPEX || symbol in OWN_SALES;
