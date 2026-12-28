// Everything that can be added as a filter, with the everyday words people search for.
import { GROUPS, METRICS } from "../../../shared/metrics.ts";
import type { Filter } from "../../../shared/types.ts";
import type { YearsFilter } from "../screens.ts";

export type Item = { key: string; name: string; short?: string; group: string; help: string; words: string[]; draft: Filter; popular?: boolean };

const WORDS: Record<string, string[]> = {
  marketCap: ["size", "market value", "capitalization", "big companies", "small companies"], enterpriseValue: ["takeover price"], ebitda: ["operating profit"], operatingIncome: ["operating profit", "ebit"],
  netIncome: ["profit", "earnings", "bottom line"], freeCashFlow: ["fcf", "cash"], totalDebt: ["borrowing", "loans"], equity: ["book value", "net worth"], cashAndInvestments: ["cash pile"],
  pe: ["pe", "price earnings", "price to earnings", "multiple", "cheap"], pe10: ["shiller", "cape", "ten year earnings"], peVs10y: ["cheaper than usual", "historical pe"], ps: ["price to sales"], pb: ["price to book"], pfcf: ["price to cash flow"],
  magicRank: ["magic formula", "greenblatt"], earningsYield: ["cheap"], fcfYield: ["cash yield", "cheap"], grossMargin: ["markup"], operatingMargin: ["profitability", "profit margin"], netMargin: ["profit margin", "profitability"],
  roe: ["roe", "profitability"], roic: ["roic", "return on capital", "roce"], roa: ["roa"], debtToEquity: ["leverage", "gearing", "borrowing"], netDebtToEbitda: ["leverage", "net cash"], currentRatio: ["liquidity"], quickRatio: ["liquidity", "acid test"],
  interestCover: ["interest coverage"], piotroski: ["f score", "quality"], altmanZ: ["bankruptcy", "z score", "distress"], dividendYield: ["yield", "income"], payoutRatio: ["dividend cover"], buybackYield: ["repurchase", "buybacks"], sharesCagr5: ["dilution", "buybacks"], sharesChange10: ["dilution", "buybacks"],
  dividendYearsGrown: ["dividend aristocrats", "dividend streak"], price: ["stock price"], change1D: ["today", "movers", "gainers", "losers"], fromHigh52: ["52 week high", "drawdown", "near high"], fromLow52: ["52 week low"],
  vsSma50: ["moving average", "sma", "trend"], vsSma200: ["moving average", "sma", "trend"], rsi14: ["momentum", "overbought", "oversold"], beta: ["risk", "market sensitivity"], bigShare: ["institutional ownership", "institutions", "13f", "funds"], bigCount: ["institutional holders", "13f"], bigChange: ["institutional buying", "13f"], insiderBuys: ["insider buying", "form 4"], insiderBuyers: ["insider cluster buying", "form 4"], insiderSells: ["insider selling", "form 4"], shortShare: ["short interest", "short float", "squeeze"], shortCover: ["short interest", "short ratio", "squeeze"], shortChange: ["short interest"], volatility1Y: ["risk"], avgVolume: ["liquidity", "trading volume"], relVolume: ["unusual volume"],
};
const byPattern = (id: string): string[] => [
  ...(/^revenue/.test(id) ? ["sales", "turnover", "top line"] : []), ...(/^eps/.test(id) ? ["earnings", "profit", "earnings per share"] : []), ...(/^fcf/.test(id) ? ["free cash flow", "cash"] : []),
  ...(/^(return|change)/.test(id) ? ["performance", "momentum", "price change"] : []), ...(/Cagr/.test(id) ? ["cagr", "compound growth"] : []), ...(/^dividend/.test(id) ? ["income"] : []), ...(/Streak|Years/.test(id) ? ["consistent", "every year"] : []),
];
const POPULAR = ["sector", "industry", "marketCap", "pe", "fcfYield", "peVs10y", "revenueCagr5", "revenueCagr10", "operatingMargin", "roe", "debtToEquity", "dividendYield", "dividendYearsGrown", "return1Y"];

const years = (key: string, name: string, help: string, words: string[], id: string, test: YearsFilter["test"], than: number | null, atLeast: number, of = 10): Item =>
  ({ key: `years-${key}`, name, group: "Year by year", help, words: ["track record", "consistent", "every year", "history", "10 years", ...words], draft: { type: "years", id, test, than, atLeast, of } });
export const YEAR_ITEMS: Item[] = [
  years("revenue", "Revenue grew, year after year", "Counts how many years sales went up.", ["sales"], "revenue", "grew", null, 9),
  years("eps", "Earnings per share grew, year after year", "Counts how many years profit per share went up.", ["eps", "profit"], "epsDiluted", "grew", null, 7),
  years("roe", "Return on equity stayed high", "Counts how many years return on equity was above a level you choose.", ["roe"], "roe", "above", 0.15, 9),
  years("fcf", "Free cash flow stayed positive", "Counts how many years more cash came in than was spent.", ["fcf", "cash"], "freeCashFlow", "above", 0, 10),
  years("profit", "Made a profit every year", "Counts how many years ended with a profit.", ["net income", "earnings"], "netIncome", "above", 0, 10),
  years("dividend", "Dividend raised, year after year", "Counts how many years the dividend per share went up.", ["dividend growth", "aristocrats"], "dividendPerShare", "grew", null, 9),
  years("steady", "Sales never dropped much", "No single year with a big fall in sales.", ["revenue", "resilient", "recession"], "revenue", "grew", -0.05, 10),
  years("margin", "Operating margin stayed high", "Counts how many years operating margin was above a level you choose.", ["profitability"], "operatingMargin", "above", 0.1, 9),
  years("roic", "Return on invested capital stayed high", "Counts how many years it was above a level you choose.", ["roic", "roce"], "roic", "above", 0.12, 9),
  years("shares", "Share count fell, year after year", "Counts how many years the company ended with fewer shares.", ["buybacks", "dilution"], "sharesDiluted", "fell", null, 7),
  years("debt", "Debt stayed low against equity", "Counts how many years debt / equity was below a level you choose.", ["leverage"], "debtToEquity", "below", 1, 9),
];
const text = (id: "sector" | "industry" | "country" | "exchange", name: string, help: string, words: string[]): Item => ({ key: id, name, group: "Company", help, words, draft: { type: "text", id, any: [] }, popular: POPULAR.includes(id) });

export const ITEMS: Item[] = [
  ...YEAR_ITEMS,
  text("sector", "Sector", "The broad part of the economy a company works in.", ["area", "category"]), text("industry", "Industry", "What a company does, more exactly than its sector.", ["business", "category"]),
  text("country", "Country", "Where the company is based.", ["region", "location"]), text("exchange", "Exchange", "The stock exchange it trades on.", ["nyse", "nasdaq", "market"]),
  ...METRICS.map((m): Item => ({ key: m.id, name: m.name, short: m.short, group: m.group, help: m.help, words: [...(WORDS[m.id] ?? []), ...byPattern(m.id)], draft: { type: "range", id: m.id, min: null, max: null }, popular: POPULAR.includes(m.id) })),
];
export const GROUP_NAMES = ["Popular", "Year by year", "Company", ...GROUPS];
export const inGroup = (items: Item[], group: string) => group === "Popular" ? POPULAR.flatMap((k) => items.filter((i) => i.key === k)) : items.filter((i) => i.group === group);

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), tight = (s: string) => plain(s).replaceAll(" ", "");
/** Best matches first: names, then everyday words, then explanations. */
export function searchItems(items: Item[], query: string): Item[] {
  const q = plain(query), joined = tight(query);
  if (!q) return [];
  const score = (i: Item) => {
    const names = [i.name, i.short ?? "", i.key], phrases = i.words;
    if (names.some((n) => tight(n) === joined) || phrases.some((w) => plain(w) === q)) return 0;
    if (names.some((n) => tight(n).startsWith(joined))) return 1;
    if (phrases.some((w) => plain(w).startsWith(q))) return 2;
    const all = plain([...names, ...phrases, i.group].join(" ")).split(" ");
    // Single letters, as in "P/E", would match almost anything.
    if (q.split(" ").every((t) => t.length > 1) && q.split(" ").every((t) => all.some((w) => w.startsWith(t)))) return 3;
    return q.length > 2 && plain(i.help).includes(q) ? 4 : 9;
  };
  return items.map((i, n) => ({ i, n, s: score(i) - (i.popular ? 0.5 : 0) })).filter((x) => x.s < 8).sort((a, b) => a.s - b.s || a.n - b.n).map((x) => x.i);
}
