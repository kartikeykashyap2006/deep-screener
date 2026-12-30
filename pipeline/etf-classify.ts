// Plain rules that say who runs a fund and what kind of fund it is, from its name and what it holds.

/** The exchange's name for a fund without its legal wrapping. */
export const plainFundName = (s: string) => s.replace(/\s+/g, " ").replace(/^Common (Shares|Units) of Beneficial Interest of (the )?/i, "").replace(/ - (Common Shares|Shares) of Beneficial Interest.*$/i, "")
  // Signs the exchange's list has lost: "1a??10 Year" and "-3? Short".
  .replace(/(\d)[a-zâ]?\?{2,}(\d)/g, "$1-$2").replace(/(\d)\?(?= )/g, "$1x").trim();
/** Two spellings of one fund's name give the same key. */
export const matchKey = (s: string) => s.replace(/&amp;/g, "&").toLowerCase().replace(/[®™]/g, "").replace(/\b(etf|fund|trust|the|shares|series|u\.?s\.?)\b/g, "").replace(/[^a-z0-9]/g, "");
/** A company name without its legal form, so "NVIDIA CORP" and "NVIDIA Corporation" agree. */
export const companyKey = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").replace(/['’.]/g, "").replace(/\([^)]*\)|\/.*$/g, " ").replace(/[^a-z0-9]+/g, " ")
  .replace(/\b(the|incorporated|inc|corporation|corp|company|co|companies|limited|ltd|plc|sa|nv|ag|se|spa|ab|asa|oyj|holdings?|group|lp|llc|trust|class [a-c]|cl [a-c]|com|new|del|adr|ads|sponsored|ordinary shares?|common stock|reit)\b/g, " ").replace(/\band\b/g, " ").replace(/\s+/g, " ").trim();

const ISSUERS: [RegExp, string][] = [
  [/^(FT Vest|First Trust)/i, "First Trust"], [/^(State Street|SPDR)|\bSPDR\b/i, "State Street"], [/^iShares/i, "iShares"], [/^T\. Rowe/i, "T. Rowe Price"], [/^T-REX/i, "T-REX"],
  [/^American Century/i, "American Century"], [/^Goldman Sachs/i, "Goldman Sachs"], [/^Capital Group/i, "Capital Group"], [/^John Hancock/i, "John Hancock"], [/^Northern Trust/i, "Northern Trust"],
  [/^Janus Henderson/i, "Janus Henderson"], [/^Global X/i, "Global X"], [/^BNY/i, "BNY"], [/^Morgan Stanley/i, "Morgan Stanley"], [/^Eaton Vance/i, "Eaton Vance"], [/^Leverage Shares/i, "Leverage Shares"], [/^Alpha Architect/i, "Alpha Architect"],
  [/^Motley Fool/i, "Motley Fool"], [/^(United States .*(Oil|Gas|Gasoline|Copper|Commodity)|USCF)/i, "USCF"], [/^Cohen & Steers/i, "Cohen & Steers"], [/^F\/m/i, "F/m"], [/^Horizon Kinetics/i, "Horizon Kinetics"], [/^Baillie Gifford/i, "Baillie Gifford"],
  [/^Neuberger/i, "Neuberger Berman"], [/^Federated/i, "Federated Hermes"], [/^AB /, "AB"], [/^Day Hagan/i, "Day Hagan"], [/^Truth Social/i, "Truth Social"], [/^Overlay Shares/i, "Overlay Shares"], [/^Timothy Plan/i, "Timothy Plan"], [/^Angel Oak/i, "Angel Oak"], [/^Bahl/i, "Bahl & Gaynor"],
];
const NOT_A_BRAND = /^(the|u\.?s\.?|us|2x|3x|common|return|alpha|portfolio|short|long|inverse|vix|strategy|dynamic|global|international|core|return|stratified|man|sterling|united|focused|main|ea|etc|first|infrastructure|adaptive|volatility|max|defined|sp|north|brown|day|smart|applied|fis)$/i;
/** `count` says how many listed funds start with a word: one-off names aren't worth a filter of their own. */
export function issuerOf(name: string, count: (word: string) => number): string | undefined {
  const known = ISSUERS.find(([r]) => r.test(name));
  if (known) return known[1];
  const first = name.split(/[\s:]/)[0];
  return !NOT_A_BRAND.test(first) && count(first) >= 5 ? first : undefined;
}

/** Shares of net assets (1 = 100%) that say what kind of fund this is. */
export type Mix = { stocks: number; bonds: number; funds: number; abroad: number; topCountry?: [string, number]; large: number; mid: number; small: number; treasuries: number; municipal: number; mortgages: number; corporate: number; foreignBonds: number };

export const CATEGORIES = [
  "US large blend", "US large growth", "US large value", "US mid cap", "US small cap", "US total market", "Dividend", "US stocks, other",
  "Technology", "Health care", "Financials", "Energy", "Utilities", "Real estate", "Industrials", "Materials & mining", "Consumer", "Communication", "Theme",
  "International", "Emerging markets", "Single country", "Global stocks",
  "US bonds, broad", "Treasury bonds", "Corporate bonds", "High-yield bonds", "Municipal bonds", "Mortgage & asset-backed", "International bonds", "Cash & ultra-short bonds", "Bonds, other",
  "Mixed assets", "Options income", "Buffered", "Leveraged & inverse", "Commodity", "Crypto", "Currency", "Volatility & hedging", "Other",
] as const;
export type Category = (typeof CATEGORIES)[number];

const LEVERED = /\b-?[1-5](\.\d+)?x\b|\bultra ?pro\b|\binverse\b|\bleveraged?\b(?! loan)|\b(bull|bear)\b(?!ish)|\bweeklypay\b|\bdaily (target|short|long)\b/i;
const BONDISH = /\bbonds?\b|\btreasur(y|ies)\b|\bfixed.income\b|\bmunicipal\b|\bmuni\b|\btax[- ](exempt|free)\b|\bdebt\b|\bcredit\b|\bcorporate\b|\bCLO\b|\bMBS\b|\bmortgage\b|\bsenior loan\b|\bleveraged loan\b|\bbank loan\b|\bfloating[- ]rate\b|\bTIPS\b|\binflation[- ]protected\b|\biBonds\b|\bbulletshares\b|\bmoney market\b|\bt-?bills?\b|\bduration\b|\baggregate\b|\bsukuk\b|\bfallen angels?\b|\bpreferred\b|\bhigh yield\b(?!.*\b(dividend|equity)\b)/i;
const COUNTRY = /\b(Japan|China|Chinese|India|Korea|Taiwan|Germany|France|United Kingdom|Canada|Brazil|Mexico|Australia|Switzerland|Sweden|Spain|Italy|Netherlands|Hong Kong|Singapore|Vietnam|Indonesia|Thailand|Malaysia|Philippines|Turkey|Poland|Israel|Saudi Arabia|South Africa|Argentina|Chile|Peru|Colombia|Greece|Austria|Belgium|Denmark|Norway|Finland|Ireland|New Zealand|Qatar|UAE|Kuwait)\b/i;
const SECTORS: [RegExp, Category][] = [
  [/health ?care|biotech|pharma|medical|genomic|life science|healthcare/i, "Health care"],
  [/real estate|\bREITs?\b/i, "Real estate"],
  [/semiconductor|software|technolog|\btech\b|cloud|cyber ?security|internet|\bdigital infrastructure\b|quantum|data center|photonic|memory/i, "Technology"],
  [/\b(banks?|banking|financials?( services| select)?|insurance|broker|capital markets|fintech|bdc)\b/i, "Financials"],
  [/gold miners|silver miners|gold & silver miners|\bminers?\b|mining|\bmaterials\b|\bmetals\b|lithium|rare earth|steel|copper|uranium|natural resources|timber/i, "Materials & mining"],
  [/\benergy\b|\boil\b|natural gas|\bMLP\b|midstream|pipeline|solar|wind\b|nuclear/i, "Energy"],
  [/\butilit(y|ies)\b/i, "Utilities"],
  [/industrial|aerospace|defense|airlines?|\bjets\b|transport|infrastructure|shipping/i, "Industrials"],
  [/\bconsumer\b|retail|food|beverage|homebuilder|home construction|leisure|gaming|luxury|travel/i, "Consumer"], [/communication|telecom|\bmedia\b|social media/i, "Communication"],
];
const THEME = /robot|artificial intelligence|\bAI\b|innovat|blockchain|crypto|clean|climate|water|space|\bIPO\b|cannabis|disrupt|metaverse|autonomous|electric vehicle|battery|agri|drone|thematic|future|nanotech|millennial|genera?tion|esports|magnificent|opportunit(y|ies) zone/i;
const FUTURES_ONLY = /\b(gold|silver|platinum|palladium|precious metals?|oil|gasoline|natural gas|copper|corn|wheat|soybean|sugar|cocoa|coffee|agriculture|commodit(y|ies)|bitcoin|ether)\b/i;

export function categoryOf(name: string, mix: Mix | null): Category {
  const m = mix, said = name.replace(/^(Global X|Leverage Shares)\b/i, ""), has = (r: RegExp) => r.test(said); // these brands would read as a description
  // What a fund does with its holdings comes first: a 3x technology fund is a leveraged fund.
  if (has(LEVERED) || has(/^ProShares (Ultra|UltraShort|Short)\b(?![- ](term|maturity|duration))/i) || has(/^Tradr\b/i)) return "Leveraged & inverse";
  if (has(/\bbuffer(ed)?\d*\b|defined (outcome|protection)|structured (outcome|alt)|power buffer|dual directional|\bfloor\b|target outcome|accelerated|\bbarrier\b.*\bbuffer|\bswan sos\b|\bmax buffer\b/i)) return "Buffered";
  if (has(/covered call|buy-?write|option income|options income|premium income|yieldmax|yieldboost|autocallable|0dte|income edge|enhanced income|high income.*option|weekly income|put-?write/i)) return "Options income";
  const crypto = has(/bitcoin|\bether(eum)?\b|\bcrypto\b|solana|\bxrp\b|dogecoin|litecoin|chainlink|avalanche|cardano|hedera|stellar|polkadot|hyperliquid|\bstak(ed|ing)\b|\bdigital assets?\b/i);
  if (crypto) return m && m.stocks > 0.5 ? "Theme" : "Crypto";
  if (has(/\bVIX\b|volatility (futures|strategy)|tail risk|managed futures|long\/short|market neutral|merger|arbitrage|absolute return|global macro/i) && !has(/low volatility|minimum volatility|min vol/i)) return "Volatility & hedging";
  // Funds that invest abroad and hedge only the currency stay with their region.
  if (has(/hedged equity/i) && !has(/MSCI|EAFE|international|europe|japan|india|emerging|currency/i)) return "Volatility & hedging";
  if (has(/currency ?shares|\b(yen|euro|pound|franc|renminbi|yuan) (trust|fund|strategy)|\busd index|\bdollar index|us dollar .*(bull|bear)|emerging currency/i)) return "Currency";
  if (has(FUTURES_ONLY) && !has(/miner|mining|producer|explor|equit|infrastructure|stocks?/i) && !(m && m.stocks > 0.4)) return "Commodity";

  const bonds = m ? m.bonds > 0.6 || (m.bonds > 0.3 && has(BONDISH)) || (m.stocks < 0.2 && has(BONDISH)) : has(BONDISH);
  if (bonds && !(m && m.stocks > 0.35)) {
    if (has(/ultra[- ]?short|money market|0-?[13] ?(month|year|yr)|1-?3 ?month|3-?month|6-?month|t-?bill|\bcash\b(?! flow)|\bbox\b/i)) return has(/muni|tax[- ](exempt|free)/i) ? "Municipal bonds" : "Cash & ultra-short bonds";
    if (has(/\bmuni(cipal)?\b|tax[- ](exempt|free)/i) || (m && m.municipal > 0.6)) return "Municipal bonds";
    if (has(/emerging|international|global|ex[- ]us|\beuro\b|world/i) || (m && m.foreignBonds > 0.6)) return "International bonds";
    if (has(/high[- ]yield|senior loan|bank loan|leveraged loan|fallen angel|floating[- ]rate loan/i)) return "High-yield bonds";
    if (has(/\bCLO\b|\bMBS\b|mortgage|securitized|asset[- ]backed/i) || (m && m.mortgages > 0.6)) return "Mortgage & asset-backed";
    if (has(/treasur|\bTIPS\b|inflation[- ](protected|linked|indexed)|government bond/i) || (m && m.treasuries > 0.8)) return "Treasury bonds";
    if (has(/corporate|\bcredit\b|investment grade/i) || (m && m.corporate > 0.7)) return "Corporate bonds";
    if (has(/aggregate|total bond|core bond|core plus|\bbond\b|fixed income|total return/i)) return "US bonds, broad";
    return "Bonds, other";
  }
  if (has(/allocation|balanced|target date|lifepath|multi-?asset|all weather|risk parity|\b\d0\/\d0\b/i) || (m && m.bonds > 0.15 && m.stocks > 0.15)) return "Mixed assets";
  const sector = SECTORS.find(([r]) => has(r));
  if (sector && !has(/dow jones industrial|\bdividend\b|ex[- ](technology|energy|financials)/i)) return sector[1];
  if (has(/emerging|frontier|\bBRIC\b/i)) return "Emerging markets";
  if (has(/dividend|shareholder yield|aristocrat|equity income/i)) return "Dividend";
  if (has(THEME)) return "Theme";
  if (has(COUNTRY) && !has(/ex[- ](japan|china)/i)) return "Single country";
  if (has(/\bEAFE\b|international|\bintl\b|ex[- ]?u\.?s\.?\b|developed|europe|eurozone|pacific|\basia\b|latin america|foreign/i)) return "International";
  if (has(/\bglobal\b|\bworld\b|\bACWI\b|all country/i)) return "Global stocks";
  if (m && m.abroad > 0.6 && m.stocks > 0.6) return m.topCountry && m.topCountry[1] > 0.8 * m.abroad ? "Single country" : "International";
  if (m && m.abroad > 0.3 && m.stocks > 0.6) return "Global stocks";

  if (has(/small[- /]?cap|small\/mid|\bsmid\b|russell 2000|micro[- ]?cap|smallcap|s&p 600/i)) return "US small cap";
  if (has(/total (stock )?market|broad market|russell 3000|1500/i)) return "US total market";
  if (has(/mid[- ]?cap|midcap|s&p 400/i)) return "US mid cap";
  const large = has(/large[- ]?cap|largecap|mega[- ]?cap|s&p 500|russell (1000|top)|\b(500|1000)\b|nasdaq[- ]?100|\bQQQ\b|dow (jones industrial|30)|\bDJIA\b|top (20|50|200)|S&P 100/i) || (m !== null && m.large > 0.6);
  if (large) {
    // The Nasdaq-100 is about nine-tenths large growth companies, so it sits with growth funds.
    if (has(/growth|nasdaq|\bQQQ\b/i) && !has(/value/i)) return "US large growth";
    return has(/value/i) && !has(/growth/i) ? "US large value" : "US large blend";
  }
  if (m && m.stocks > 0.6) {
    if (m.small > 0.35 && m.small >= m.mid) return "US small cap";
    if (m.mid > 0.35) return "US mid cap";
    return "US stocks, other";
  }
  if (m && m.funds > 0.6) return "Mixed assets";
  return m || has(/equity|stock|growth|value|quality|momentum/i) ? "US stocks, other" : "Other";
}
