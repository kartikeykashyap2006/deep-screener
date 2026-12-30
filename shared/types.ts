export type Value = number | null;
export type Table = { labels: string[]; ends: string[]; rows: Record<string, Value[]> };
/** The latest four or five quarters of a company whose own reports here are yearly only, oldest first, in its currency and per ordinary share. */
export type Recent = { ends: string[]; netIncome: number[]; eps: number[]; revenue?: Value[] };
export type Company = {
  symbol: string; name: string; exchange: string; industry: string; cik: number; aliases: string[];
  shares: Value; annual: Table; quarterly: Table; ttm: Table;
  sector?: string; country?: string; form?: "10-K" | "20-F" | "40-F";
  /** Currency the statements are in. Left out for US dollars. */
  currency?: string;
  /** US dollars for one unit of `currency`, and how many ordinary shares one US-listed share stands for. */
  usdRate?: number; adrRatio?: number | null;
  /** Remarks for the reader about where the figures come from or what is left out. */
  notes?: string[];
  /** A merger since the latest report moved the share count by over 15%: ratios of market cap to the old figures are left out. */
  merged?: true;
  /** Past share counts are on another basis than today's, often one class instead of all: past market value can't be compared with today's. */
  mixedShares?: true;
  /** The screener's own figures for the last 12 months, so that no page disagrees with it. */
  latest?: Partial<Record<"revenueGrowth" | "epsGrowth" | "roe" | "roa" | "roic", Value>>;
  /** Where the sales come from, out of the yearly reports. */
  parts?: PartsBy;
  about?: About;
  shorts?: Shorts;
  recent?: Recent;
  results?: string[]; /** No statements a computer can read. */ bare?: boolean; /** Too new to have filed a yearly report. */ young?: boolean; owners?: Owners; insiderYears?: InsiderYears;
};
/** Open-market trades by leaders and directors in each year from `first` on, in dollars and in people. */
export type InsiderYears = { first: number; bought: number[]; sold: number[]; buyers: number[]; sellers: number[] };
/** `who` is the same number for reports by the same person, or by the same group of funds. */
export type InsiderBuy = { date: string; name: string; who: number; role: string; far?: true; shares: number; value: number; accn: string; cik: number };
/** Insider buying across all companies in the last three months, newest first. */
export type InsiderBuying = { asOf: string; deals: (InsiderBuy & { symbol: string; company: string })[] };
/** What one well-known investor reported, largest first. `before` is the share count a quarter earlier, in the same shares. */
export type Investor = {
  id: string; name: string; line: string; quarter: string; value: number; count: number; first: boolean; history: { quarter: string; value: number; count: number }[];
  /** The largest 200, and the largest 40 of those it sold completely. `counts` covers all of them. */
  holdings: Holding13F[]; sold: Holding13F[]; counts: Record<InvestorMove, number>;
};
export type InvestorMove = "new" | "more" | "less" | "gone";
export type Holding13F = { symbol: string; name: string; shares: number; value: number; weight: number; before: number; was: number };
export type InvestorEntry = Omit<Investor, "holdings" | "sold" | "history" | "counts"> & { top: Pick<Holding13F, "symbol" | "name" | "weight">[] };
/** Shares held by the big investors that report to the SEC, in today's shares. `top` compares the latest quarter with the one before; `before` is 0 when it wasn't held then and null when that investor sent no report then. `moves` and `change` count only investors that reported both times. */
export type Owners = { ends: string[]; shares: number[]; investors: number[]; moves?: [bought: number, sold: number]; change?: number; top: { name: string; shares: number; before: Value; id?: string }[] };
/** Shares sold short at each count, in today's shares, and how many usual trading days it would take to buy them all back. */
export type Shorts = { days: string[]; shares: number[]; cover: Value[] };
/** What the company does, in a sentence or two of its own latest yearly report, and how many people it employs. */
export type About = { text?: string; staff?: number; form: string; filed: string; accn: string };
/** One way of splitting the sales. `rest` is what the listed parts leave over, such as sales between the company's own businesses. */
export type Parts = { ends: string[]; rows: { name: string; values: Value[]; profit?: Value[] }[]; rest?: Value[] };
export type PartsBy = Partial<Record<"product" | "business" | "region", Parts>>;
export type IndexEntry = { symbol: string; name: string; aliases: string[]; industry: string; years: number; sector?: string; country?: string; kind?: "stock" | "etf" };
export type Quote = { source: "Finnhub" | "Yahoo"; price: number; previousClose: number; time: number; checkedAt: number; backup?: string };
export type Market = { dayHigh: Value; dayLow: Value; yearHigh: Value; yearLow: Value; volume: Value; open: Value };
export const RANGES = ["1D", "5D", "1M", "6M", "YTD", "1Y", "5Y", "MAX"] as const;
export type Range = (typeof RANGES)[number];
/** How far apart the points of a long chart are. */
export type Step = "1d" | "1wk" | "1mo";
// Each point is [when that close was in unix seconds, close].
export type Chart = { range: Range; points: [number, number][]; previousClose: Value; market: Market; dividends: [number, number][] };

// ---- Screener. Columns, so row i of every list is the same company. Largest first.
export type ScreenerData = {
  asOf: string; priceDate: string;
  symbol: string[]; name: string[]; sector: string[]; industry: string[]; country: string[]; exchange: string[];
  /** End of the latest reported period. */
  updated: string[];
  /** Days to expect results, from a year earlier, such as "2027-01-12b 2027-04-13b": b before the market opens, a after it closes. Empty when unknown. */
  results?: string[];
  /** Keyed by metric id from shared/metrics.ts. */
  values: Record<string, Value[]>;
};
/** /data/history/<series id>.json: rows in screener order, each newest year first, no gaps skipped (null instead). */
export type SeriesHistory = Value[][];

// ---- Served by the worker
export type MiniQuote = { price: number; previousClose: number; time: number; spark?: number[] };
export type Candles = { symbol: string; interval: "1m" | "5m" | "15m" | "1h" | "1d" | "1wk" | "1mo"; t: number[]; /** When each bar closed. Missing for days, which `t` names already. */ e?: number[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[] };
export type NewsItem = { title: string; url: string; source: string; time: number; summary?: string; image?: string };
export type Filing = { form: string; date: string; period?: string; title: string; url: string };
export type InsiderTrade = { date: string; filed: string; name: string; role: string; kind: "Buy" | "Sell" | "Award" | "Exercise" | "Tax" | "Gift" | "Other"; shares: number; price: Value; value: Value; held: Value; url: string };
export type EarningsEvent = { symbol: string; name?: string; date: string; when?: "before" | "after" | ""; epsEstimate: Value; epsActual: Value; revenueEstimate: Value; revenueActual: Value };
export type AnalystTrend = { period: string; strongBuy: number; buy: number; hold: number; sell: number; strongSell: number };
/** Sources that need a key we don't have answer { available: false } instead of failing. */
export type Maybe<T> = { available: true; data: T; source: string } | { available: false; reason: string };

// ---- ETFs
export type EtfEntry = { symbol: string; name: string; exchange: string; issuer?: string; category?: string; assets: Value; holdings: number | null; price: Value; return1Y: Value; return5Y: Value; dividendYield: Value };
export type Etf = EtfEntry & { reported?: string; top: { name: string; symbol?: string; weight: number; value?: Value; type?: string; country?: string }[]; sectors: [string, number][]; countries: [string, number][]; types: [string, number][] };

// ---- What the person saves. Kept on the device and synced through the worker.
export type Filter =
  | { type: "range"; id: string; min: Value; max: Value }
  | { type: "text"; id: "sector" | "industry" | "country" | "exchange"; any: string[] }
  | { type: "years"; id: string; test: "above" | "below" | "grew" | "fell"; than: Value; atLeast: number; of: number };
export type Screen = { id: string; name: string; note?: string; filters: Filter[]; columns?: string[]; sort?: { id: string; desc: boolean }; view?: string; includeMissing?: boolean; createdAt: number };
export type Watchlist = { id: string; name: string; symbols: string[] };
export type UserData = {
  version: 1; updatedAt: number;
  watchlists: Watchlist[]; screens: Screen[];
  notes: Record<string, string>;
  holdings: { id: string; symbol: string; shares: number; cost: Value; date?: string }[];
  alerts: { id: string; symbol: string; above: Value; below: Value }[];
  recent: string[];
  settings: { theme: "system" | "light" | "dark"; columns?: string[] };
};
