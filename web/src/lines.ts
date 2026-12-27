// What each statement shows, in reading order.
import type { Company, Table, Value } from "../../shared/types.ts";

export type Kind = "money" | "perShare" | "shares" | "percent" | "ratio";
export type Line = { key: string; name: string; kind?: Kind; strong?: boolean };
export type Statement = "income" | "balance" | "cash" | "ratios";

export const LINES: Record<Statement, Line[]> = {
  income: [
    { key: "revenue", name: "Revenue", strong: true },
    { key: "revenueGrowth", name: "Revenue growth", kind: "percent" },
    { key: "netInterestIncome", name: "Net interest income" },
    { key: "nonInterestIncome", name: "Non-interest income" },
    { key: "costOfRevenue", name: "Cost of revenue" },
    { key: "grossProfit", name: "Gross profit", strong: true },
    { key: "sga", name: "Selling, general & admin" },
    { key: "rnd", name: "Research & development" },
    { key: "opex", name: "Operating expenses" },
    { key: "provision", name: "Provision for credit losses" },
    { key: "nonInterestExpense", name: "Non-interest expense" },
    { key: "operatingIncome", name: "Operating income", strong: true },
    { key: "interestExpense", name: "Interest expense" },
    { key: "interestIncome", name: "Interest & investment income" },
    { key: "pretaxIncome", name: "Pretax income", strong: true },
    { key: "incomeTax", name: "Income tax" },
    { key: "netIncome", name: "Net income", strong: true },
    { key: "epsBasic", name: "EPS (basic)", kind: "perShare" },
    { key: "epsDiluted", name: "EPS (diluted)", kind: "perShare", strong: true },
    { key: "sharesBasic", name: "Shares (basic)", kind: "shares" },
    { key: "sharesDiluted", name: "Shares (diluted)", kind: "shares" },
    { key: "dividendPerShare", name: "Dividend per share", kind: "perShare" },
    { key: "ebitda", name: "EBITDA" },
  ],
  balance: [
    { key: "cash", name: "Cash & equivalents" },
    { key: "shortInvestments", name: "Short-term investments" },
    { key: "cashAndInvestments", name: "Cash & short-term investments", strong: true },
    { key: "receivables", name: "Receivables" },
    { key: "inventory", name: "Inventory" },
    { key: "currentAssets", name: "Total current assets", strong: true },
    { key: "ppe", name: "Property, plant & equipment" },
    { key: "goodwill", name: "Goodwill" },
    { key: "intangibles", name: "Other intangible assets" },
    { key: "totalAssets", name: "Total assets", strong: true },
    { key: "payables", name: "Accounts payable" },
    { key: "deferredRevenue", name: "Deferred revenue" },
    { key: "shortDebt", name: "Short-term debt" },
    { key: "currentLiabilities", name: "Total current liabilities", strong: true },
    { key: "longDebt", name: "Long-term debt" },
    { key: "totalLiabilities", name: "Total liabilities", strong: true },
    { key: "retainedEarnings", name: "Retained earnings" },
    { key: "equity", name: "Shareholders' equity", strong: true },
    { key: "totalDebt", name: "Total debt" },
    { key: "netCash", name: "Net cash (debt)" },
  ],
  cash: [
    { key: "netIncome", name: "Net income" },
    { key: "depreciation", name: "Depreciation & amortization" },
    { key: "stockComp", name: "Stock-based compensation" },
    { key: "operatingCashFlow", name: "Operating cash flow", strong: true },
    { key: "capex", name: "Capital expenditures" },
    { key: "acquisitions", name: "Acquisitions" },
    { key: "investingCashFlow", name: "Investing cash flow", strong: true },
    { key: "dividendsPaid", name: "Dividends paid" },
    { key: "buybacks", name: "Share buybacks" },
    { key: "financingCashFlow", name: "Financing cash flow", strong: true },
    { key: "freeCashFlow", name: "Free cash flow", strong: true },
  ],
  ratios: [
    { key: "pe", name: "P/E", kind: "ratio", strong: true },
    { key: "ps", name: "Price / sales", kind: "ratio" },
    { key: "pb", name: "Price / book", kind: "ratio" },
    { key: "pfcf", name: "Price / free cash flow", kind: "ratio" },
    { key: "evEbitda", name: "EV / EBITDA", kind: "ratio" },
    { key: "fcfYield", name: "Free cash flow yield", kind: "percent" },
    { key: "grossMargin", name: "Gross margin", kind: "percent", strong: true },
    { key: "operatingMargin", name: "Operating margin", kind: "percent" },
    { key: "netMargin", name: "Net margin", kind: "percent" },
    { key: "fcfMargin", name: "Free cash flow margin", kind: "percent" },
    { key: "roe", name: "Return on equity", kind: "percent", strong: true },
    { key: "roa", name: "Return on assets", kind: "percent" },
    { key: "roic", name: "Return on invested capital", kind: "percent" },
    { key: "currentRatio", name: "Current ratio", kind: "ratio", strong: true },
    { key: "quickRatio", name: "Quick ratio", kind: "ratio" },
    { key: "debtToEquity", name: "Debt / equity", kind: "ratio" },
    { key: "interestCover", name: "Interest cover", kind: "ratio" },
    { key: "revenueGrowth", name: "Revenue growth", kind: "percent", strong: true },
    { key: "epsGrowth", name: "EPS growth", kind: "percent" },
    { key: "payout", name: "Payout ratio", kind: "percent" },
  ],
};

const divide = (a: Value | undefined, b: Value | undefined): Value => (a == null || b == null || b === 0 ? null : a / b);
const ifPositive = (a: Value | undefined, b: Value | undefined): Value => (b == null || b <= 0 ? null : divide(a, b));

export type PriceAt = (isoDate: string) => Value;

/** Adds growth and ratio rows. Quarterly returns and valuations use the last four quarters. */
export function withRatios(t: Table, step: 1 | 4, priceAt: PriceAt): Table {
  const n = t.labels.length, row = (k: string) => t.rows[k] ?? [];
  const year = (k: string, i: number): Value => {
    if (step === 1) return row(k)[i] ?? null;
    if (i < 3 || Date.parse(t.ends[i]) - Date.parse(t.ends[i - 3]) > 300 * 86400e3) return null;
    let sum = 0;
    for (let j = i - 3; j <= i; j++) { const v = row(k)[j]; if (v == null) return null; sum += v; }
    return sum;
  };
  // Compare with the same period a year earlier, never across a gap.
  const before = (k: string, i: number): Value => {
    const j = i - step;
    return j >= 0 && Math.abs(Date.parse(t.ends[i]) - Date.parse(t.ends[j]) - 365 * 86400e3) < 20 * 86400e3 ? row(k)[j] ?? null : null;
  };
  const make = (f: (i: number) => Value) => Array.from({ length: n }, (_, i) => f(i));
  const grow = (k: string) => make((i) => { const b = before(k, i), v = row(k)[i]; return v == null || b == null || b <= 0 ? null : v / b - 1; });
  const average = (k: string, i: number) => { const v = row(k)[i], b = before(k, i); return v == null ? null : b == null ? v : (v + b) / 2; };
  const cap = (i: number) => { const p = priceAt(t.ends[i]), s = row("sharesDiluted")[i]; return p == null || s == null ? null : p * s; };
  // What the whole business costs: shares plus debt, less cash.
  const ev = (i: number) => { const c = cap(i), d = row("totalDebt")[i], m = row("cashAndInvestments")[i]; return c == null || d == null || m == null || c + d - m <= 0 ? null : c + d - m; };
  // Operating profit after the tax rate actually paid (21% when that isn't reported).
  const afterTax = (i: number) => {
    const profit = year("ebit", i) ?? year("operatingIncome", i), tax = year("incomeTax", i), before = year("pretaxIncome", i);
    return profit == null ? null : profit * (1 - (tax == null || before == null ? 0.21 : before <= 0 ? 0 : Math.min(0.35, Math.max(0, tax / before))));
  };
  // Debt and equity, less cash the business isn't using. Averaged with a year earlier, as for return on equity.
  const put = (e: Value | undefined, d: Value | undefined, m: Value | undefined) => (e == null || d == null || m == null ? null : e + d - m);
  const invested = (i: number) => {
    const now = put(row("equity")[i], row("totalDebt")[i], row("cashAndInvestments")[i]), was = put(before("equity", i), before("totalDebt", i), before("cashAndInvestments", i));
    return now == null || now <= 0 || (was != null && was <= 0) ? null : was == null ? now : (now + was) / 2;
  };
  const quick = (i: number) => { const a = row("currentAssets")[i], stock = row("inventory")[i] ?? (t.rows.inventory?.some((v) => v !== null) ? null : 0); return a == null || stock == null ? null : a - stock; };
  return {
    ...t,
    rows: {
      ...t.rows,
      evEbitda: make((i) => ifPositive(ev(i), year("ebitda", i))),
      fcfYield: make((i) => ifPositive(year("freeCashFlow", i), cap(i))),
      roic: make((i) => ifPositive(afterTax(i), invested(i))),
      quickRatio: make((i) => ifPositive(quick(i), row("currentLiabilities")[i])),
      payout: make((i) => ifPositive(year("dividendsPaid", i), year("netIncome", i))),
      revenueGrowth: grow("revenue"),
      epsGrowth: grow("epsDiluted"),
      pe: make((i) => ifPositive(priceAt(t.ends[i]), year("epsDiluted", i))),
      ps: make((i) => ifPositive(cap(i), year("revenue", i))),
      pb: make((i) => ifPositive(cap(i), row("equity")[i])),
      pfcf: make((i) => ifPositive(cap(i), year("freeCashFlow", i))),
      grossMargin: make((i) => ifPositive(row("grossProfit")[i], row("revenue")[i])),
      operatingMargin: make((i) => ifPositive(row("operatingIncome")[i], row("revenue")[i])),
      netMargin: make((i) => ifPositive(row("netIncome")[i], row("revenue")[i])),
      fcfMargin: make((i) => ifPositive(row("freeCashFlow")[i], row("revenue")[i])),
      roe: make((i) => ifPositive(year("netIncome", i), average("equity", i))),
      roa: make((i) => ifPositive(year("netIncome", i), average("totalAssets", i))),
      currentRatio: make((i) => ifPositive(row("currentAssets")[i], row("currentLiabilities")[i])),
      debtToEquity: make((i) => ifPositive(row("totalDebt")[i], row("equity")[i])),
      interestCover: make((i) => ifPositive(row("ebit")[i] ?? row("operatingIncome")[i], row("interestExpense")[i])),
    },
  };
}

/** Growth of the last 12 months over the 12 months before that, or of the last full year where only years are filed. */
export function ttmGrowth(c: Company, key: string): Value {
  const known = key === "revenue" ? c.latest?.revenueGrowth : key === "epsDiluted" ? c.latest?.epsGrowth : undefined;
  if (known !== undefined) return known;
  const q = c.quarterly.rows[key]?.slice(-8) ?? [], ends = c.quarterly.ends.slice(-8), apart = (list: string[]) => (Date.parse(list.at(-1)!) - Date.parse(list[0])) / 864e5;
  if (!c.quarterly.ends.length) {
    const [was, now] = (c.annual.rows[key] ?? []).slice(-2);
    return c.annual.ends.length > 1 && was != null && now != null && was > 0 && Math.abs(apart(c.annual.ends.slice(-2)) - 365) < 25 ? now / was - 1 : null;
  }
  if (q.length < 8 || q.some((v) => v == null) || Math.abs(apart(ends) - 638) > 25) return null;
  const sum = (part: Value[]) => part.reduce<number>((a, b) => a + b!, 0);
  const was = sum(q.slice(0, 4));
  // Up from next to nothing isn't a growth rate.
  return was > 0.001 * Math.abs(sum(q.slice(4))) ? sum(q.slice(4)) / was - 1 : null;
}

/** How much a stock moves with the market: five years of monthly returns against SPY. */
export function beta(stock: [number, number][], market: [number, number][]): Value {
  const monthly = (p: [number, number][]) => new Map(p.map(([t, v]) => [new Date(t * 1000).toISOString().slice(0, 7), v]));
  const a = monthly(stock), b = monthly(market);
  const months = [...a.keys()].filter((m) => b.has(m)).sort();
  if (months.length < 25) return null;
  const x: number[] = [], y: number[] = [];
  for (let i = 1; i < months.length; i++) {
    x.push(b.get(months[i])! / b.get(months[i - 1])! - 1);
    y.push(a.get(months[i])! / a.get(months[i - 1])! - 1);
  }
  const mean = (v: number[]) => v.reduce((s, n) => s + n, 0) / v.length, mx = mean(x), my = mean(y);
  const cov = x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0), varx = x.reduce((s, v) => s + (v - mx) ** 2, 0);
  return varx ? cov / varx : null;
}
