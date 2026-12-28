// SEC names are often in capitals ("NVIDIA CORP"). Make them readable.
const KEEP = new Set(["IBM", "AT&T", "CVS", "CSX", "CME", "CBRE", "CDW", "UBS", "HCA", "AES", "NRG", "PPL", "MSCI", "KKR", "EQT", "PNC", "PPG", "TJX", "MGM", "IQVIA", "NVR", "DTE", "CMS", "WEC", "RTX", "KLA", "GE", "HP", "EOG", "S&P", "US", "U.S.", "USA", "II", "III", "IDEXX", "ASML", "AMETEK", "NVIDIA", "AECOM", "CF", "BNY", "STERIS", "SBA", "SLM", "SLB", "TKO", "VICI", "EPAM", "DTE", "LPL", "LKQ", "L3HARRIS", "NXP", "ON", "TE", "LLC", "LP", "N.V.", "NV", "PLC", "FMC", "MSC"]);
const WORDS: Record<string, string> = { CORP: "Corp", CO: "Co", INC: "Inc", LTD: "Ltd", AND: "and", OF: "of", THE: "The", DE: "", JPMORGAN: "JPMorgan", MCDONALDS: "McDonald's", NEXTERA: "NextEra", UNITEDHEALTH: "UnitedHealth", PEPSICO: "PepsiCo", LOWES: "Lowe's" };
// How companies write their own names, where capitals inside a word can't be guessed.
for (const w of "PACCAR HEICO AI ONEOK SAP ORIX CGI IDEX CACI SEI QXO IAMGOLD UMB ADT IDACORP AAON ESCO AGCO BOK GATX IREN VSE RLI FTI MGIC MYR RXO AAR ACI AGI ICU MDU UFP CECO AZZ HNI AMC ABM OSI MGE IPG IMAX LCI NETSTREIT AXT DRDGOLD OFG ANI CRA EZCORP CONMED UMH OPKO MFA AECOM STERIS XPO CNA UDR BXP OGE CAE UGI NOV WEX EPR GEO AMN BCE ITT ATI NIO UFJ ING LATAM CEMEX YPF POSCO TELUS WPP BBB TTM NRG AXA BNP ABB ESAB VEON".split(" ")) KEEP.add(w);
for (const w of "AstraZeneca McKesson McLennan McMoRan McCormick McGrath FedEx MetLife AutoZone eBay ConocoPhillips MercadoLibre ResMed L3Harris CenterPoint FirstEnergy GlobalFoundries PulteGroup NiSource KeyCorp MasTec SiTime RenaissanceRe CoStar BioMarin FactSet EastGroup DaVita BorgWarner AptarGroup BitMine CarMax HealthEquity HubSpot BlackBerry AppFolio B2Gold NewMarket MarketAxess FormFactor AutoNation TeraWulf PriceSmart TransAlta MaxLinear UniFirst BancFirst SkyWest WesBanco BancSystem AllianceBernstein ArcBest TriNet NetScout nLight NeoGenomics BellRing BioCryst WaFd LeMaitre NextNav OceanFirst BlackLine FirstSun AnaptysBio CleanSpark MannKind TriMas JetBlue NuScale SoundHound ChipMOS SolarEdge QuinStreet iRadimed MillerKnoll ScanSource OrthoPediatrics TrustCo HealthStream LegalZoom SmartFinancial NexGen InterContinental LaSalle XPeng PagSeguro ServiceTitan GoDaddy GoodRx TripAdvisor WisdomTree SoFi AvalonBay CubeSmart CareDx CyberArk DigitalOcean DraftKings DoubleVerify EchoStar EnerSys EnPro ExlService FirstCash FirstService GameStop GeneDx GigaCloud HighPeak iHeartMedia InMode InvenTrust KinderCare LendingClub LendingTree LivaNova LiveRamp MasterCraft MediaAlpha MicroStrategy MiMedx NetEase NewtekOne NovoCure OmniAb OppFi OptimizeRx PagerDuty PennyMac PepGen PetMed PubMatic PureCycle RadNet RingCentral SanDisk SelectQuote SentinelOne SilverBow SiteOne SmartRent SpartanNash SunCoke SunOpta SunPower SurModics TechTarget TransMedics TransUnion TrueBlue UroGen WillScot WideOpenWest ZipRecruiter ZoomInfo WaterBridge".split(" ")) WORDS[w.toUpperCase()] = w;
/** The SEC sorts some names by family name ("HUNT J B"), drops marks ("COCA COLA") or keeps a name nobody uses. By ticker. */
const NAMES: Record<string, string> = {
  SPCX: "SpaceX", SYY: "Sysco Corp", ADIG: "ADI Global Distribution Inc.", ITG: "ITG, Inc.", LIME: "Lime (Neutron Holdings, Inc.)", INIO: "INNIO N.V.", AIOK: "AI OKTO Corp.", BIP: "Brookfield Infrastructure", REAX: "Real REMAX Group Inc.",
  AMZN: "Amazon.com, Inc.", KO: "Coca-Cola Co", SCHW: "Charles Schwab Corp", CL: "Colgate-Palmolive Co", KMB: "Kimberly-Clark Corp", SHW: "Sherwin-Williams Co", ORLY: "O'Reilly Automotive Inc", MCO: "Moody's Corp", TTWO: "Take-Two Interactive Software Inc", MTD: "Mettler-Toledo International Inc", ERIC: "Ericsson", FNV: "Franco-Nevada Corp",
  DHI: "D.R. Horton Inc", WRB: "W. R. Berkley Corp", JBHT: "J.B. Hunt Transport Services Inc", TROW: "T. Rowe Price Group Inc", SJM: "J.M. Smucker Co", AOS: "A. O. Smith Corp", VFC: "VF Corp", FUL: "H.B. Fuller Co", FSTR: "L.B. Foster Co", MAYS: "J.W. Mays Inc", USPH: "U.S. Physical Therapy Inc", GROW: "U.S. Global Investors Inc", RFIL: "RF Industries Ltd", JBSS: "John B. Sanfilippo & Son Inc",
  NVO: "Novo Nordisk A/S", TKC: "Turkcell", NTZ: "Natuzzi S.p.A.", E: "Eni S.p.A.", USB: "U.S. Bancorp", PBR: "Petrobras", SBS: "Sabesp", DB: "Deutsche Bank AG", CRH: "CRH plc", VOD: "Vodafone Group plc", TLK: "Telkom Indonesia", RDY: "Dr. Reddy's Laboratories Ltd", KOF: "Coca-Cola FEMSA", FMX: "FEMSA", AMX: "America Movil", CIG: "Cemig", ELPC: "Copel", CCU: "CCU", SID: "CSN", BVN: "Buenaventura", YPF: "YPF S.A.", "AKO-A": "Embotelladora Andina", ASR: "ASUR", TGS: "Transportadora de Gas del Sur", CMBT: "CMB.TECH NV", ITUB: "Itau Unibanco",
  CASY: "Casey's General Stores Inc", KSS: "Kohl's Corp", CRI: "Carter's Inc", ALX: "Alexander's Inc", BJRI: "BJ's Restaurants Inc", PPC: "Pilgrim's Pride Corp", BCO: "Brink's Co", DPZ: "Domino's Pizza Inc", CW: "Curtiss-Wright Corp", WSM: "Williams-Sonoma Inc", "BF-B": "Brown-Forman Corp", MAA: "Mid-America Apartment Communities Inc.", GRC: "Gorman-Rupp Co", WDFC: "WD-40 Co", GIII: "G-III Apparel Group Ltd", RGR: "Sturm, Ruger & Co Inc", IPAR: "Interparfums Inc", PTEN: "Patterson-UTI Energy Inc",
  FLWS: "1-800-Flowers.com, Inc.", LIFE: "aTyr Pharma Inc", CVM: "CEL-SCI Corp", BKYI: "BIO-key International Inc", VSAT: "Viasat Inc", AYI: "Acuity Inc.", OLED: "Universal Display Corp", RUSHA: "Rush Enterprises Inc", JOE: "St. Joe Co", SRCE: "1st Source Corp", TRST: "TrustCo Bank Corp NY", NHC: "National HealthCare Corp", CSTM: "Constellium SE", GPGI: "GPGI, Inc.", LEVI: "Levi Strauss & Co", PLUS: "ePlus Inc", GIB: "CGI Inc", TS: "Tenaris S.A.", ITT: "ITT Inc.",
};
/** The name to show for a listed company. */
export const companyName = (symbol: string, name: string, report = "") => NAMES[symbol] ?? asWritten(name, tidyName(name), report);
/** Takes each word's capitals from the company's own report, when the SEC only has the name in capitals: "USANA", "FuelCell". */
function asWritten(raw: string, name: string, report: string): string {
  const letters = raw.replace(/[^a-z]/gi, "");
  if (!report || letters.replace(/[a-z]/g, "").length < letters.length * 0.9) return name;
  return name.split(" ").map((w, i) => {
    const bare = w.replace(/[,.]+$/, ""), up = bare.toUpperCase();
    if (!/^[A-Za-z]{3,}$/.test(bare) || KEEP.has(up) || up in WORDS || (i > 0 && /^(?:and|of|the|for|in|ltd|plc|group|corp|inc|holdings?|company|trust|bancorp|international|enterprises)$/i.test(bare))) return w;
    const seen = new Map<string, number>();
    for (const m of report.matchAll(new RegExp(`(?<![A-Za-z])${[...bare].map((c) => `[${c.toLowerCase()}${c.toUpperCase()}]`).join("")}(?![A-Za-z])`, "g"))) if (m[0] !== bare.toLowerCase()) seen.set(m[0], (seen.get(m[0]) ?? 0) + 1);
    const total = [...seen.values()].reduce((a, b) => a + b, 0), [best, times] = [...seen].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
    // Capitals alone may only be a heading, so they need to be how the name is nearly always written.
    return best && best !== bare && times >= 3 && times >= total * (best === up ? 0.85 : 0.5) ? best + w.slice(bare.length) : w;
  }).join(" ");
}
const ENDINGS: [RegExp, string][] = [
  [/ (?:\\[a-z]{2}\\?|\((?:de|pa|nv|md)\))$/i, ""], [/ public ltd co$/i, " plc"], [/ aktiengesellschaft$/i, " AG"], [/ sociedad anonima$/i, " S.A."], [/ a s$/i, " A/S"], [/ s p a$/i, " S.p.A."], [/ s a$/i, " S.A."], [/ n v$/i, " N.V."],
  [/ spa$/i, " S.p.A."], [/ asa$/i, " ASA"], [/ ag$/i, " AG"], [/ se$/i, " SE"], [/ sa$/i, " SA"], [/ saa$/i, " S.A.A."], [/ ab$/i, " AB"], [/ corp$/i, " Corp"], [/ inc$/i, " Inc"], [/ co$/i, " Co"],
];
export function tidyName(name: string): string {
  return ENDINGS.reduce((n, [from, to]) => n.replace(from, to), cased(name));
}
function cased(name: string): string {
  const clean = name.replace(/\s*\/\s*[A-Z]{2,3}\s*\/?\s*$/i, "").replace(/\/$/, "").replace(/\s+/g, " ").trim();
  const letters = clean.replace(/[^a-z]/gi, ""), capitals = letters.replace(/[a-z]/g, "");
  if (capitals.length / letters.length < 0.6) return clean;
  return clean.split(" ").map((w) => {
    const bare = w.replace(/,$/, ""), comma = w.endsWith(",") ? "," : "";
    if (KEEP.has(bare)) return w;
    if (bare in WORDS) return WORDS[bare] + comma;
    if (bare !== bare.toUpperCase()) return w;
    if (/^[^AEIOUY]{2,4}$/.test(bare) && !/[.&]/.test(bare)) return w;
    if (/\d|&/.test(bare) && bare.length < 5) return w;
    return bare.toLowerCase().replace(/(^|[-'’.&/(])([a-z])/g, (m, p, c, at) => p === "'" || p === "’" ? (bare.length - at > 3 ? p + c.toUpperCase() : m) : p + c.toUpperCase()) + comma;
  }).filter(Boolean).join(" ");
}
