// Turns the SEC's industry codes into one of 11 sectors and an industry name people use.
import type { SECTORS } from "../shared/metrics.ts";
type Sector = (typeof SECTORS)[number];
type Place = [Sector, string];

const T = "Technology", C = "Communication Services", D = "Consumer Discretionary", S = "Consumer Staples", H = "Health Care", F = "Financials", I = "Industrials", E = "Energy", M = "Materials", R = "Real Estate", U = "Utilities";

// First code to last code. When ranges overlap, the later line wins, so exceptions follow the rule.
const CODES: [number, number, Sector, string][] = [
  [100, 999, S, "Farm products"], [700, 799, S, "Farm services"], [800, 899, M, "Forestry"],
  [1000, 1099, M, "Metals & mining"], [1040, 1040, M, "Gold & silver"], [1044, 1044, M, "Gold & silver"], [1090, 1099, M, "Uranium & specialty metals"],
  [1200, 1241, E, "Coal"], [1220, 1220, M, "Gold & silver"], [1300, 1311, E, "Oil & gas producers"], [1381, 1381, E, "Oil & gas drilling"], [1382, 1389, E, "Oilfield services"],
  [1400, 1499, M, "Building materials"],
  [1500, 1531, D, "Homebuilding"], [1540, 1540, I, "Construction & engineering"], [1600, 1799, I, "Construction & engineering"],
  [2000, 2099, S, "Packaged foods"], [2010, 2015, S, "Meat & poultry"], [2060, 2068, S, "Candy & snacks"], [2052, 2052, S, "Candy & snacks"], [2070, 2079, S, "Farm products"],
  [2080, 2087, S, "Soft drinks"], [2080, 2085, S, "Beer, wine & spirits"], [2100, 2199, S, "Tobacco"],
  [2200, 2299, D, "Textiles"], [2300, 2399, D, "Clothing"], [2400, 2439, M, "Lumber & wood"], [2450, 2459, D, "Homebuilding"],
  [2500, 2599, D, "Furniture"], [2520, 2599, I, "Office furniture & supplies"], [2600, 2649, M, "Paper"], [2650, 2673, M, "Packaging"],
  [2700, 2799, C, "Publishing"], [2750, 2780, I, "Printing services"],
  [2800, 2829, M, "Chemicals"], [2833, 2834, H, "Drug makers"], [2835, 2835, H, "Diagnostics & research"], [2836, 2836, H, "Biotech"],
  [2840, 2844, S, "Household & personal care"], [2850, 2869, M, "Specialty chemicals"], [2860, 2869, M, "Chemicals"], [2870, 2879, M, "Fertilizers & farm chemicals"], [2890, 2899, M, "Specialty chemicals"],
  [2900, 2999, E, "Oil refining"], [2950, 2990, M, "Building materials"],
  [3000, 3099, I, "Rubber & plastics"], [3011, 3011, D, "Car parts"], [3021, 3021, D, "Shoes"], [3080, 3089, M, "Packaging"],
  [3100, 3199, D, "Shoes & leather goods"], [3140, 3149, D, "Shoes"],
  [3200, 3299, M, "Building materials"], [3210, 3231, M, "Glass & packaging"], [3300, 3329, M, "Steel"], [3330, 3399, M, "Aluminum & other metals"], [3350, 3357, I, "Metal products"], [3357, 3357, T, "Electronic components"],
  [3400, 3499, I, "Metal products"], [3410, 3412, M, "Packaging"], [3420, 3429, I, "Tools & hardware"], [3430, 3442, I, "Building products"], [3480, 3489, I, "Aerospace & defense"],
  [3500, 3599, I, "Industrial machinery"], [3520, 3529, I, "Farm machinery"], [3530, 3532, I, "Construction machinery"], [3533, 3533, E, "Oilfield equipment"], [3537, 3537, I, "Construction machinery"],
  [3559, 3559, T, "Chip-making equipment"], [3570, 3579, T, "Computer hardware"], [3576, 3576, T, "Networking equipment"], [3580, 3585, I, "Heating & cooling"],
  [3600, 3699, I, "Electrical equipment"], [3630, 3639, D, "Home appliances"], [3650, 3652, D, "Consumer electronics"], [3660, 3669, T, "Networking equipment"], [3670, 3679, T, "Electronic components"], [3674, 3674, T, "Semiconductors"],
  [3700, 3716, D, "Car makers"], [3713, 3713, I, "Trucks & trailers"], [3714, 3714, D, "Car parts"], [3715, 3715, I, "Trucks & trailers"], [3716, 3716, D, "Recreational vehicles"],
  [3720, 3729, I, "Aerospace & defense"], [3730, 3732, I, "Shipbuilding & boats"], [3743, 3743, I, "Rail equipment"], [3750, 3751, D, "Recreational vehicles"], [3760, 3769, I, "Aerospace & defense"], [3790, 3799, D, "Recreational vehicles"],
  [3800, 3812, I, "Aerospace & defense"], [3820, 3829, T, "Scientific instruments"], [3822, 3822, I, "Heating & cooling"], [3826, 3826, H, "Lab equipment"], [3840, 3859, H, "Medical devices"], [3860, 3861, T, "Computer hardware"], [3873, 3873, D, "Watches & jewelry"],
  [3900, 3999, D, "Consumer goods"], [3910, 3911, D, "Watches & jewelry"], [3942, 3949, D, "Toys & sporting goods"], [3990, 3999, I, "Diversified manufacturing"],
  [4000, 4099, I, "Railroads"], [4100, 4199, I, "Passenger transport"], [4200, 4299, I, "Trucking"], [4210, 4210, I, "Parcel delivery"], [4400, 4499, I, "Shipping"], [4500, 4599, I, "Airlines"], [4513, 4513, I, "Parcel delivery"], [4581, 4581, I, "Airports & aviation services"],
  [4600, 4699, E, "Oil & gas pipelines"], [4700, 4799, D, "Travel services"], [4731, 4731, I, "Freight & logistics"],
  [4800, 4899, C, "Telecom"], [4832, 4833, C, "TV & radio"], [4841, 4841, C, "Cable & streaming"], [4899, 4899, C, "Satellite & communication services"],
  [4900, 4999, U, "Electric utilities"], [4922, 4922, E, "Oil & gas pipelines"], [4923, 4925, U, "Gas utilities"], [4931, 4939, U, "Multi-utilities"], [4941, 4949, U, "Water utilities"], [4950, 4959, I, "Waste management"], [4961, 4961, U, "Electric utilities"], [4991, 4991, U, "Power producers"],
  [5000, 5199, I, "Industrial distribution"], [5010, 5013, D, "Car parts"], [5020, 5023, D, "Furniture"], [5030, 5031, I, "Building materials distribution"], [5045, 5045, T, "Technology distribution"], [5047, 5047, H, "Medical distribution"], [5051, 5051, M, "Steel"], [5064, 5064, D, "Consumer electronics"], [5065, 5065, T, "Technology distribution"], [5090, 5099, D, "Consumer goods"],
  [5110, 5119, I, "Office furniture & supplies"], [5122, 5122, H, "Medical distribution"], [5130, 5139, D, "Clothing"], [5140, 5149, S, "Food distribution"], [5150, 5159, S, "Farm products"], [5160, 5169, M, "Chemicals"], [5170, 5172, E, "Fuel distribution"], [5180, 5182, S, "Beer, wine & spirits"], [5190, 5199, D, "Consumer goods"],
  [5200, 5999, D, "Specialty stores"], [5200, 5271, D, "Home improvement stores"], [5300, 5399, S, "Discount & warehouse stores"], [5311, 5311, D, "Department stores"], [5400, 5499, S, "Grocery stores"], [5500, 5599, D, "Car dealers"], [5531, 5531, D, "Car parts stores"],
  [5600, 5699, D, "Clothing stores"], [5700, 5719, D, "Furniture stores"], [5731, 5735, D, "Electronics stores"], [5810, 5813, D, "Restaurants"], [5912, 5912, S, "Drugstores"], [5944, 5944, D, "Watches & jewelry"], [5960, 5969, D, "Online stores"],
  [6000, 6099, F, "Banks"], [6021, 6029, F, "Banks"], [6035, 6036, F, "Savings banks"], [6099, 6099, F, "Payments"], [6110, 6199, F, "Consumer & business lending"], [6162, 6163, F, "Mortgage lending"], [6199, 6199, F, "Financial services"],
  [6200, 6299, F, "Brokers & investment banks"], [6200, 6200, F, "Exchanges & financial data"], [6282, 6282, F, "Asset management"],
  [6300, 6399, F, "Insurance"], [6311, 6311, F, "Life insurance"], [6321, 6321, F, "Health & accident insurance"], [6324, 6324, H, "Health insurers"], [6331, 6331, F, "Property & casualty insurance"], [6351, 6351, F, "Mortgage & credit insurance"], [6361, 6361, F, "Title insurance"], [6411, 6411, F, "Insurance brokers"],
  [6500, 6599, R, "Real estate services"], [6500, 6519, R, "Property owners"], [6552, 6552, R, "Land & property developers"], [6770, 6770, F, "Blank-check companies"], [6792, 6792, E, "Oil & gas royalties"], [6794, 6794, I, "Licensing & franchising"], [6795, 6795, M, "Mining royalties"], [6798, 6798, R, "REITs"], [6799, 6799, F, "Asset management"],
  [7000, 7099, D, "Hotels & lodging"], [7200, 7299, D, "Personal services"], [7310, 7319, C, "Advertising"], [7320, 7329, I, "Data & credit bureaus"], [7330, 7349, I, "Business services"], [7350, 7359, I, "Equipment rental"], [7360, 7369, I, "Staffing"],
  [7370, 7379, T, "IT services"], [7370, 7370, C, "Internet platforms"], [7371, 7372, T, "Software"], [7374, 7374, T, "Data & payment processing"], [7377, 7377, I, "Equipment rental"], [7380, 7389, I, "Business services"], [7381, 7381, I, "Security services"],
  [7500, 7599, D, "Car rental & services"], [7600, 7699, I, "Business services"], [7800, 7899, C, "Movies & entertainment"], [7900, 7999, D, "Leisure & recreation"],
  [8000, 8099, H, "Medical care facilities"], [8071, 8071, H, "Diagnostics & research"], [8082, 8082, H, "Home health care"], [8090, 8090, H, "Health services"], [8100, 8199, I, "Business services"], [8200, 8299, D, "Education"], [8300, 8399, D, "Child care & social services"], [8600, 8699, I, "Business services"],
  [8700, 8799, I, "Consulting"], [8711, 8711, I, "Construction & engineering"], [8731, 8734, H, "Diagnostics & research"], [8734, 8734, I, "Testing & inspection"], [8880, 9999, I, "Diversified manufacturing"],
];
const byCode = new Map<number, Place>();
for (const [from, to, sector, industry] of CODES) for (let c = from; c <= to; c++) byCode.set(c, [sector, industry]);

// Companies whose official code is out of date or misleading. By hand, largest first.
const LIST: [Sector, string, string][] = [
  [T, "Semiconductors", "NVDA AVGO AMD INTC QCOM TXN MU MRVL ADI NXPI MCHP ON TSM ARM SITM ALAB CRDO WOLF GFS SMTC RMBS LSCC MPWR SWKS QRVO"],
  [T, "Chip-making equipment", "AMAT LRCX KLAC ASML TER ENTG ONTO MKSI AMKR ACLS COHU FORM UCTT ICHR CAMT NVMI ACMR AEIS"],
  [T, "Consumer electronics", "AAPL SONY"], [D, "Consumer electronics", "SONO GPRO GRMN"],
  [T, "Computer hardware", "DELL HPQ HPE SMCI STX WDC SNDK NTAP PSTG IONQ RGTI QBTS LOGI"],
  [T, "Networking equipment", "CSCO ANET CIEN LITE JNPR FFIV UI MSI NOK ERIC ZBRA COMM VIAV"],
  [T, "Electronic components", "APH GLW TEL COHR JBL FLEX CLS SANM FN LFUS TTMI PLXS"],
  [T, "Software", "MSFT ORCL CRM ADBE NOW INTU PLTR APP PANW CRWD SNPS CDNS ADSK WDAY FTNT DDOG SNOW TEAM NET ZS HUBS MDB SHOP SAP FICO TYL PTC ROP GEN AKAM OKTA TWLO DOCU ZM U DUOL TTD VEEV BSY MSTR VRSN GDDY FIG CRWV NBIS PATH IOT GTLB S RBRK TOST DT MANH GWRE ESTC NTNX DBX BOX PEGA SOUN AI BBAI"],
  [T, "IT services", "IBM ACN CTSH IT EPAM INFY WIT LDOS CDW SAIC CACI DXC GLOB G KD"], [T, "Data & payment processing", "ADP PAYX BR PAYC PCTY"],
  [C, "Internet platforms", "GOOGL META SNAP PINS RDDT MTCH BIDU SPOT TME BILI WB YELP IAC NBIS"], [C, "Cable & streaming", "NFLX CMCSA CHTR ROKU"], [C, "Movies & entertainment", "DIS WBD PSKY FOXA NWSA LYV TKO WMG FWONA LLYVA MSGS MSGE UMG CNK AMC IMAX LION"],
  [C, "Video games", "EA TTWO RBLX NTES PLTK SOHU"], [C, "Telecom", "T VZ TMUS LUMN SATS"], [C, "Satellite & communication services", "ASTS GSAT IRDM VSAT"], [C, "Advertising", "OMC IPG WPP MGNI DV IAS"],
  [D, "Online stores", "AMZN BABA PDD JD MELI EBAY ETSY CPNG CHWY W SE VIPS GLBE"], [D, "Car makers", "TSLA F GM TM HMC STLA RIVN LCID RACE NIO LI XPEV PSNY"], [D, "Travel services", "BKNG ABNB EXPE TRIP TCOM VIK RCL CCL NCLH"], [D, "Food delivery", "DASH CART GRAB"],
  [D, "Restaurants", "MCD SBUX CMG YUM DRI QSR DPZ BROS CAVA WING YUMC"], [D, "Casinos & betting", "LVS WYNN MGM DKNG FLUT PENN CZR BYD CHDN GENI SRAD MLCO RRR"], [D, "Home improvement stores", "HD LOW FND"], [D, "Specialty stores", "ULTA TSCO BBY DKS GME CASY WSM RH"], [D, "Clothing stores", "TJX ROST BURL GAP URBN ANF AEO"], [D, "Clothing", "LULU RL TPR PVH VFC UAA LEVI AS CPRI"], [D, "Shoes", "NKE DECK ONON SKX CROX BIRK"], [D, "Car dealers", "CVNA KMX AN PAG LAD CPRT"], [D, "Car parts stores", "ORLY AZO GPC AAP"], [D, "Hotels & lodging", "MAR HLT H WH CHH HGV"], [D, "Watches & jewelry", "SIG"],
  [D, "Homebuilding", "DHI LEN PHM NVR TOL"], [D, "Personal services", "HRB SCI ROL"],
  [S, "Discount & warehouse stores", "WMT COST TGT DG DLTR BJ OLLI"], [S, "Soft drinks", "KO PEP MNST KDP CCEP CELH FIZZ"], [S, "Beer, wine & spirits", "BUD STZ TAP DEO SAM BF-B"], [S, "Tobacco", "PM MO BTI TPB"], [S, "Household & personal care", "PG UL CL KMB EL CLX CHD KVUE COTY"], [S, "Packaged foods", "MDLZ KHC GIS K HSY MKC SJM CAG CPB LW HRL"], [S, "Food distribution", "SYY USFD PFGC"], [S, "Farm products", "ADM BG CTVA"],
  [H, "Drug makers", "LLY JNJ ABBV MRK PFE BMY AMGN GILD NVO AZN NVS SNY GSK TAK ZTS HLN TEVA VTRS RPRX"], [H, "Biotech", "VRTX REGN BIIB MRNA ALNY ARGX BNTX INSM INCY BMRN NBIX EXEL UTHR SMMT NTRA CRSP"], [H, "Medical devices", "ABT MDT SYK BSX ISRG EW BDX DXCM GEHC IDXX RMD ZBH STE PODD ALGN BAX COO HOLX TFX MMM"], [H, "Lab equipment", "TMO DHR A WAT MTD AVTR RVTY TECH BRKR ILMN"], [H, "Diagnostics & research", "IQV DGX LH CRL MEDP ICLR EXAS GH TEM"], [H, "Health insurers", "UNH ELV CI CNC HUM MOH OSCR ALHC CLOV"], [H, "Medical distribution", "MCK COR CAH HSIC"], [H, "Medical care facilities", "HCA THC DVA UHS EHC ENSG"], [H, "Drugstores", "CVS"], [H, "Health services", "HIMS TDOC DOCS"],
  [F, "Payments", "V MA PYPL XYZ FISV FIS GPN AXP CPAY TOST AFRM WU FOUR SEZL"], [F, "Diversified holdings", "BRK-B"], [F, "Banks", "JPM BAC WFC C USB PNC TFC HSBC RY TD BMO BNS CM MUFG SMFG COF"], [F, "Brokers & investment banks", "GS MS SCHW IBKR HOOD LPLA RJF UBS"], [F, "Crypto", "COIN MARA RIOT CLSK BMNR GLXY HUT CIFR BITF CRCL BLSH SBET WULF CORZ"], [F, "Asset management", "BLK BX KKR APO ARES TROW BAM BN CG OWL TPG AMP STT BK NTRS BEN IVZ"], [F, "Exchanges & financial data", "SPGI MCO MSCI ICE CME NDAQ CBOE FDS TW MKTX MORN"], [F, "Consumer & business lending", "SOFI ALLY SYF UPST LC"],
  [F, "Insurance brokers", "MRSH MMC AON AJG WTW BRO"], [F, "Property & casualty insurance", "PGR CB TRV ALL AIG HIG ACGL WRB CINF L MKL"], [F, "Life insurance", "MET PRU AFL MFC SLF"], [F, "Financial services", "RKT TREE"],
  [I, "Diversified manufacturing", "GE HON ITW EMR ETN PH DOV JCI"], [I, "Aerospace & defense", "GE RTX LMT NOC GD LHX BA HWM TDG HEI AXON RKLB AVAV KTOS LOAR SARO"], [I, "Electrical equipment", "GEV ETN VRT HUBB AME NVT BE AOS"], [I, "Heating & cooling", "TT CARR JCI LII"], [I, "Construction machinery", "CAT PCAR CMI"], [I, "Farm machinery", "DE AGCO CNH"], [I, "Industrial distribution", "FAST GWW FERG WSO"], [I, "Business services", "CTAS UBER LYFT CPRT RBA"], [I, "Data & credit bureaus", "VRSK EFX TRU EXPGY TRI"], [I, "Parcel delivery", "UPS FDX"], [I, "Passenger transport", "UBER LYFT GRAB"], [I, "Equipment rental", "URI"], [I, "Waste management", "WM RSG WCN CLH"], [I, "Construction & engineering", "PWR EME J FIX ACM"], [I, "Building products", "MAS ALLE BLDR CSL"],
  [M, "Building materials", "CRH VMC MLM"], [M, "Specialty chemicals", "LIN APD ECL SHW PPG IFF DD ALB"], [M, "Farm chemicals & seeds", "CTVA"], [M, "Metals & mining", "FCX BHP RIO VALE SCCO TECK MP"], [M, "Gold & silver", "NEM AEM B GOLD WPM FNV KGC AU GFI"], [M, "Packaging", "AVY AMCR IP PKG SW BALL"],
  [E, "Oil majors", "XOM CVX SHEL TTE BP EQNR E PBR EC SU CVE IMO"], [E, "Oilfield services", "SLB HAL BKR"], [E, "Oil & gas pipelines", "WMB KMI OKE ENB TRP EPD ET MPLX LNG TRGP CQP VG KNTK"], [E, "Oil & gas royalties", "TPL VNOM"], [E, "Uranium", "CCJ UEC LEU NXE UUUU DNN LIS"], [E, "Oil & gas producers", "COP EOG OXY FANG DVN EQT EXE CTRA"], [E, "Solar", "FSLR ENPH SEDG RUN NXT ARRY SHLS"],
  [U, "Power producers", "CEG VST NRG TLN OKLO SMR"], [R, "Real estate services", "CBRE CSGP Z JLL OPEN COMP"], [R, "REITs", "AMT CCI SBAC EQIX DLR IRM WY VICI PLD WELL"],
  // Newer on the market, filed under a code that doesn't fit.
  [I, "Aerospace & defense", "SPCX HAWK DETX"], [U, "Power producers", "XE NWCL STDN"], [U, "Multi-utilities", "BIP"], [T, "Data & payment processing", "CSQR IOND AIBZ AIB"], [T, "Computer hardware", "IQMX QNT"],
  [F, "Consumer & business lending", "NAVI"], [F, "Brokers & investment banks", "LCLN"], [D, "Car rental & services", "LIME"], [H, "Health services", "GMRS"], [I, "Data & credit bureaus", "MBGL"], [I, "Industrial machinery", "MFP"],
  [S, "Soft drinks", "SUJA"], [M, "Chemicals", "VYLR"], [F, "Blank-check companies", "BCCQ ACGC ARCL APUR FXAC AMAN RACC"], [T, "Software", "LFTO DMRC"], [I, "Trucks & trailers", "ENRD"],
];
const byHand = new Map<string, Place>();
for (const [sector, industry, symbols] of LIST) for (const s of symbols.split(" ")) byHand.set(s, [sector, industry]);

export function placeOf(symbol: string, sic: string | number | null | undefined, name = ""): { sector: string; industry: string } {
  const place = byHand.get(symbol) ?? byCode.get(Number(sic || NaN))
    // A few companies have no code. Their names usually say enough.
    ?? (/\b(bdc|capital|lending|fund|finance|investment)\b/i.test(name) ? [F, "Investment funds"] : /\b(bank|bancorp|bancshares|financial)\b/i.test(name) ? [F, "Banks"] : /pharma|therapeutics|bio|medic/i.test(name) ? [H, "Biotech"] : /acquisition/i.test(name) ? [F, "Blank-check companies"] : ["", ""]);
  return { sector: place[0], industry: place[1] };
}

const RENAMED: Record<string, string> = {
  "Korea, Republic of": "South Korea", "Virgin Islands, British": "British Virgin Islands", "Russian Federation": "Russia", "Viet Nam": "Vietnam", "Taiwan, Province of China": "Taiwan",
  "Macedonia, the Former Yugoslav Republic of": "North Macedonia", "Tanzania, United Republic of": "Tanzania", "Moldova, Republic of": "Moldova", "Macau": "Macao", "United States": "United States",
};
const place = (code?: string | null, text?: string | null): string | null => {
  if (!code && !text) return null;
  // US states come as two letters, foreign places as a letter and a digit with a full name.
  if (/^[A-Z]{2}$/.test(code ?? "") || code === "X1") return "United States";
  if (!text || text === code) return null;
  if (RENAMED[text]) return RENAMED[text];
  if (/canada/i.test(text)) return "Canada";
  return text;
};
export function countryOf(submission: any, form: string): string {
  const a = submission?.addresses ?? {};
  // Some foreign addresses leave the usual fields empty and fill in "country" instead.
  const from = (x: any) => place(x?.stateOrCountry, x?.stateOrCountryDescription) ?? place(x?.countryCode, x?.country);
  return from(a.business) ?? from(a.mailing)
    ?? place(submission?.stateOfIncorporation, submission?.stateOfIncorporationDescription) ?? (form === "10-K" ? "United States" : "");
}
