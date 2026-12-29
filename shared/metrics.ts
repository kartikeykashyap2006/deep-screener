// Every number the screener knows: what it's called, how it's shown, and what it means in plain words.
// Percentages are stored as fractions (0.15 = 15%) and money in US dollars.
export type MetricKind = "money" | "price" | "percent" | "ratio" | "count" | "volume" | "score" | "year";
export type Metric = {
  id: string; name: string; short: string; group: Group; kind: MetricKind; help: string;
  /** Which end most people read as stronger. Left out where it depends. */
  better?: "high" | "low";
  /** Quick choices for the filter: [label, min, max]. */
  presets?: [string, number | null, number | null][];
};
export const GROUPS = ["Size", "Valuation", "Growth", "Profitability", "Financial health", "Dividends", "Track record", "Price performance", "Technical", "Ownership"] as const;
export type Group = (typeof GROUPS)[number];

const over = (...v: number[]): Metric["presets"] => v.map((n) => [`Over ${pc(n)}`, n, null]);
const under = (...v: number[]): Metric["presets"] => v.map((n) => [`Under ${n}`, null, n]);
const least = (...v: number[]): Metric["presets"] => v.map((n) => [`${n} or more`, n, null]);
const pc = (n: number) => `${Math.round(n * 1000) / 10}%`;
const m = (group: Group, id: string, name: string, short: string, kind: MetricKind, help: string, better?: "high" | "low", presets?: Metric["presets"]): Metric => ({ id, name, short, group, kind, help, better, presets });

export const METRICS: Metric[] = [
  m("Size", "marketCap", "Market cap", "Mkt cap", "money", "What the whole company is worth at today's share price.", undefined, [["Mega (over $200B)", 2e11, null], ["Large ($10B to $200B)", 1e10, 2e11], ["Mid ($2B to $10B)", 2e9, 1e10], ["Small ($300M to $2B)", 3e8, 2e9], ["Micro (under $300M)", null, 3e8]]),
  m("Size", "enterpriseValue", "Enterprise value", "EV", "money", "Market cap plus debt, minus cash. Roughly what it would cost to buy the whole business."),
  m("Size", "revenue", "Revenue (TTM)", "Revenue", "money", "Sales over the last 12 months.", "high", [["Over $10B", 1e10, null], ["Over $1B", 1e9, null], ["Over $100M", 1e8, null]]),
  m("Size", "ebitda", "EBITDA (TTM)", "EBITDA", "money", "Operating profit before depreciation, over the last 12 months. Where a company reports no operating profit, profit before interest and tax is used.", "high"),
  m("Size", "operatingIncome", "Operating income (TTM)", "Op. income", "money", "Profit from running the business, before interest and tax.", "high"),
  m("Size", "netIncome", "Net income (TTM)", "Net income", "money", "Profit left after every cost, over the last 12 months.", "high", [["Profitable", 0, null], ["Over $100M", 1e8, null], ["Over $1B", 1e9, null], ["Loss-making", null, 0]]),
  m("Size", "freeCashFlow", "Free cash flow (TTM)", "FCF", "money", "Cash left after running the business and paying for equipment and buildings.", "high", [["Positive", 0, null], ["Over $100M", 1e8, null], ["Over $1B", 1e9, null]]),
  m("Size", "staff", "Employees", "Staff", "volume", "How many people the company says it employs, in its latest yearly report. Blank where the number couldn't be read.", undefined, [["Over 10,000", 1e4, null], ["Over 1,000", 1e3, null], ["Under 100", null, 100]]),
  m("Size", "salesPerStaff", "Revenue per employee", "Rev / staff", "money", "Sales over the last 12 months divided by the number of employees. Compare companies in the same line of business.", "high", [["Over $1M", 1e6, null], ["Over $500K", 5e5, null]]),
  m("Size", "usShare", "Share of sales from the US", "US sales", "percent", "How much of last year's sales came from the United States, for companies that report sales by country. Blank where they don't.", undefined, [["Mostly US (over 80%)", 0.8, null], ["Mostly abroad (under 50%)", null, 0.5]]),
  m("Size", "topShare", "Biggest product or business, share of sales", "Top line", "percent", "How much of last year's sales came from the biggest product or business. High means the company leans on one thing.", undefined, [["Under 30%", null, 0.3], ["Under 50%", null, 0.5], ["Over 80%", 0.8, null]]),
  m("Size", "totalAssets", "Total assets", "Assets", "money", "Everything the company owns."),
  m("Size", "cashAndInvestments", "Cash & short-term investments", "Cash", "money", "Money the company could use quickly.", "high"),
  m("Size", "totalDebt", "Total debt", "Debt", "money", "Borrowings, not counting operating leases.", "low"),
  m("Size", "equity", "Shareholders' equity", "Equity", "money", "What the company owns minus what it owes.", "high"),
  m("Size", "sharesOutstanding", "Shares outstanding", "Shares", "volume", "How many shares exist."),

  m("Valuation", "pe", "P/E ratio", "P/E", "ratio", "Share price divided by a year of earnings per share. Lower means you pay less for each dollar of profit.", "low", under(10, 15, 20, 30)),
  m("Valuation", "pe10", "Price / average 10-year EPS", "P/E 10y", "ratio", "Share price divided by average earnings per share over the last ten years, so one odd year matters less.", "low", under(10, 15, 20, 30)),
  m("Valuation", "peg", "PEG ratio", "PEG", "ratio", "P/E divided by yearly earnings growth over five years. Puts the price in context of growth.", "low", under(1, 1.5, 2)),
  m("Valuation", "ps", "Price / sales", "P/S", "ratio", "Market cap divided by a year of revenue.", "low", under(1, 2, 5, 10)),
  m("Valuation", "pb", "Price / book", "P/B", "ratio", "Market cap divided by shareholders' equity.", "low", under(1, 2, 3, 5)),
  m("Valuation", "pfcf", "Price / free cash flow", "P/FCF", "ratio", "Market cap divided by a year of free cash flow.", "low", under(10, 15, 20, 30)),
  m("Valuation", "evEbitda", "EV / EBITDA", "EV/EBITDA", "ratio", "Enterprise value divided by EBITDA. Compares companies with different amounts of debt.", "low", under(8, 12, 20)),
  m("Valuation", "evSales", "EV / sales", "EV/Sales", "ratio", "Enterprise value divided by a year of revenue.", "low", under(1, 3, 5)),
  m("Valuation", "earningsYield", "Earnings yield", "Earn. yield", "percent", "A year of profit as a share of market cap. The P/E turned upside down.", "high", over(0.04, 0.06, 0.1)),
  m("Valuation", "fcfYield", "Free cash flow yield", "FCF yield", "percent", "A year of free cash flow as a share of market cap.", "high", over(0.03, 0.05, 0.08)),
  m("Valuation", "peVs10y", "P/E vs its 10-year median", "P/E vs 10y", "percent", "How far today's P/E is above or below the company's own typical level. Negative means cheaper than usual.", "low", [["Below its usual level", null, 0], ["20% or more below", null, -0.2], ["40% or more below", null, -0.4]]),
  m("Valuation", "psVs10y", "P/S vs its 10-year median", "P/S vs 10y", "percent", "How far today's price-to-sales is above or below the company's own typical level.", "low", [["Below its usual level", null, 0], ["20% or more below", null, -0.2]]),
  m("Valuation", "magicRank", "Price and quality rank", "Rank", "count", "Ranks companies over $1B on two things together: operating profit against enterprise value, and return on invested capital. 1 is the top. Known as the magic formula. Leaves out financial companies and utilities.", "low", [["Top 50", null, 50], ["Top 100", null, 100], ["Top 200", null, 200]]),

  m("Growth", "revenueGrowth", "Revenue growth (TTM)", "Rev. growth", "percent", "Last 12 months of sales against the 12 months before. After a company splits off a part, this year so far against the same months a year earlier.", "high", over(0, 0.05, 0.1, 0.2, 0.4)),
  m("Growth", "revenueGrowthQ", "Revenue growth (latest quarter)", "Rev. growth Q", "percent", "Latest quarter's sales against the same quarter a year earlier.", "high", over(0, 0.1, 0.2)),
  m("Growth", "revenueCagr3", "Revenue growth a year, 3 years", "Rev. 3y", "percent", "Average yearly sales growth over three years.", "high", over(0.05, 0.1, 0.2)),
  m("Growth", "revenueCagr5", "Revenue growth a year, 5 years", "Rev. 5y", "percent", "Average yearly sales growth over five years.", "high", over(0.05, 0.1, 0.2)),
  m("Growth", "revenueCagr10", "Revenue growth a year, 10 years", "Rev. 10y", "percent", "Average yearly sales growth over ten years.", "high", over(0.05, 0.1, 0.15)),
  m("Growth", "revenueCagr15", "Revenue growth a year, 15 years", "Rev. 15y", "percent", "Average yearly sales growth over fifteen years.", "high", over(0.05, 0.1)),
  m("Growth", "epsGrowth", "EPS growth (TTM)", "EPS growth", "percent", "Last 12 months of earnings per share against the 12 months before. Not shown when the year before was a loss.", "high", over(0, 0.1, 0.2)),
  m("Growth", "epsGrowthQ", "EPS growth (latest quarter)", "EPS growth Q", "percent", "Latest quarter's earnings per share against the same quarter a year earlier.", "high", over(0, 0.1, 0.25)),
  m("Growth", "epsCagr3", "EPS growth a year, 3 years", "EPS 3y", "percent", "Average yearly growth in earnings per share over three years.", "high", over(0.05, 0.1, 0.2)),
  m("Growth", "epsCagr5", "EPS growth a year, 5 years", "EPS 5y", "percent", "Average yearly growth in earnings per share over five years.", "high", over(0.05, 0.1, 0.2)),
  m("Growth", "epsCagr10", "EPS growth a year, 10 years", "EPS 10y", "percent", "Average yearly growth in earnings per share over ten years.", "high", over(0.05, 0.1, 0.15)),
  m("Growth", "fcfCagr5", "Free cash flow growth a year, 5 years", "FCF 5y", "percent", "Average yearly growth in free cash flow over five years.", "high", over(0.05, 0.1, 0.2)),
  m("Growth", "fcfCagr10", "Free cash flow growth a year, 10 years", "FCF 10y", "percent", "Average yearly growth in free cash flow over ten years.", "high", over(0.05, 0.1)),
  m("Growth", "sharesCagr5", "Share count change a year, 5 years", "Shares 5y", "percent", "Negative means the company bought back shares; positive means it issued more.", "low", [["Shrinking", null, 0], ["Shrinking 2%+ a year", null, -0.02]]),
  m("Growth", "sharesChange10", "Share count change, 10 years", "Shares 10y", "percent", "Total change in the number of shares over ten years. Negative means each share now owns a bigger slice.", "low", [["Shrinking", null, 0], ["Down 15% or more", null, -0.15], ["Down 30% or more", null, -0.3]]),

  m("Profitability", "grossMargin", "Gross margin", "Gross m.", "percent", "What's left of each dollar of sales after the direct cost of the product.", "high", over(0.2, 0.4, 0.6)),
  m("Profitability", "operatingMargin", "Operating margin", "Op. margin", "percent", "Operating profit as a share of sales.", "high", over(0, 0.1, 0.2, 0.3)),
  m("Profitability", "netMargin", "Net margin", "Net margin", "percent", "Final profit as a share of sales.", "high", over(0, 0.05, 0.1, 0.2)),
  m("Profitability", "fcfMargin", "Free cash flow margin", "FCF margin", "percent", "Free cash flow as a share of sales.", "high", over(0, 0.1, 0.2)),
  m("Profitability", "roe", "Return on equity", "ROE", "percent", "Yearly profit as a share of what shareholders have in the business.", "high", over(0.1, 0.15, 0.2, 0.3)),
  m("Profitability", "roa", "Return on assets", "ROA", "percent", "Yearly profit as a share of everything the company owns.", "high", over(0.05, 0.1)),
  m("Profitability", "roic", "Return on invested capital", "ROIC", "percent", "Yearly operating profit after tax, as a share of the debt and equity put into the business, less its cash.", "high", over(0.08, 0.12, 0.2)),
  m("Profitability", "roeAvg10", "Average ROE, 10 years", "ROE 10y avg", "percent", "Average return on equity over the last ten years.", "high", over(0.1, 0.15, 0.2)),
  m("Profitability", "roicAvg10", "Average ROIC, 10 years", "ROIC 10y avg", "percent", "Average return on invested capital over the last ten years.", "high", over(0.08, 0.12, 0.2)),
  m("Profitability", "operatingMarginAvg10", "Average operating margin, 10 years", "Op. m. 10y avg", "percent", "Average operating margin over the last ten years.", "high", over(0.1, 0.2)),
  m("Profitability", "operatingMarginChange5", "Operating margin change, 5 years", "Op. m. change", "percent", "Latest yearly operating margin minus the one five years before. 3% means it keeps 3 cents more of each dollar of sales.", "high", [["Wider", 0, null], ["3 points wider", 0.03, null], ["10 points wider", 0.1, null]]),
  m("Profitability", "rndToRevenue", "R&D as a share of revenue", "R&D/Rev.", "percent", "How much of its sales the company spends on research.", undefined, over(0.05, 0.1, 0.2)),

  m("Financial health", "debtToEquity", "Debt / equity", "D/E", "ratio", "Borrowings compared with shareholders' equity. Lower means less reliance on debt.", "low", under(0.3, 0.5, 1, 2)),
  m("Financial health", "netDebtToEbitda", "Net debt / EBITDA", "ND/EBITDA", "ratio", "Roughly how many years of operating profit it would take to repay debt after using cash. Negative means more cash than debt.", "low", [["More cash than debt", null, 0], ["Under 1", null, 1], ["Under 3", null, 3]]),
  m("Financial health", "netCash", "Cash minus debt", "Net cash", "money", "Cash and short-term investments minus all borrowings. Positive means it could repay everything today.", "high", [["More cash than debt", 0, null], ["Over $1B", 1e9, null]]),
  m("Financial health", "currentRatio", "Current ratio", "Current", "ratio", "What it can turn into cash within a year, against bills due within a year. Above 1 means covered.", "high", [["Over 1", 1, null], ["Over 1.5", 1.5, null], ["Over 2", 2, null]]),
  m("Financial health", "quickRatio", "Quick ratio", "Quick", "ratio", "Like the current ratio, but leaves out stock waiting to be sold.", "high", [["Over 0.5", 0.5, null], ["Over 1", 1, null]]),
  m("Financial health", "interestCover", "Interest cover", "Int. cover", "ratio", "How many times operating profit covers interest payments.", "high", [["Over 2", 2, null], ["Over 5", 5, null], ["Over 10", 10, null]]),
  m("Financial health", "piotroski", "Piotroski score", "Piotroski", "score", "Nine yes-or-no checks on profit, debt and efficiency. 9 is strongest.", "high", [["7 or more", 7, null], ["8 or more", 8, null], ["3 or less", null, 3]]),
  m("Financial health", "altmanZ", "Altman Z-score", "Altman Z", "ratio", "A formula built to flag bankruptcy risk. Above 3 is the safer zone and below 1.8 the distress zone. Not meant for banks.", "high", [["Safer zone (over 3)", 3, null], ["Distress zone (under 1.8)", null, 1.8]]),

  m("Dividends", "dividendYield", "Dividend yield", "Yield", "percent", "Dividends over the last 12 months as a share of today's price. One-off specials are left out.", "high", over(0, 0.02, 0.03, 0.05)),
  m("Dividends", "payoutRatio", "Payout ratio", "Payout", "percent", "Share of profit paid out as dividends. Over 100% means paying more than it earns.", "low", [["Under 40%", null, 0.4], ["Under 60%", null, 0.6], ["Under 80%", null, 0.8]]),
  m("Dividends", "fcfPayoutRatio", "Free cash flow payout ratio", "FCF payout", "percent", "Share of free cash flow paid out as dividends over the last 12 months. Over 100% means paying more than the cash coming in.", "low", [["Under 50%", null, 0.5], ["Under 75%", null, 0.75], ["Under 90%", null, 0.9]]),
  m("Dividends", "dividendCagr5", "Dividend growth a year, 5 years", "Div. 5y", "percent", "Average yearly growth in dividends per share over five years.", "high", over(0.03, 0.07, 0.1)),
  m("Dividends", "dividendCagr10", "Dividend growth a year, 10 years", "Div. 10y", "percent", "Average yearly growth in dividends per share over ten years.", "high", over(0.03, 0.07, 0.1)),
  m("Dividends", "dividendYearsPaid", "Years in a row paying dividends", "Yrs paid", "count", "How many calendar years in a row it has paid a dividend.", "high", least(5, 10, 20, 40)),
  m("Dividends", "dividendYearsGrown", "Years in a row raising dividends", "Yrs raised", "count", "How many calendar years in a row the dividend went up.", "high", least(5, 10, 25)),
  m("Dividends", "dividendRaisedYears10", "Years the dividend rose, of the last 10", "Div. up /10", "count", "Counts how many of the last ten calendar years paid more per share than the year before.", "high", least(7, 9, 10)),
  m("Dividends", "dividendPerShare", "Dividend per share (12 months)", "Div./share", "price", "Regular dividends paid on one share over the last 12 months."),
  m("Dividends", "buybackYield", "Buyback yield", "Buyback", "percent", "Shares bought back over the last 12 months as a share of market cap.", "high", over(0.01, 0.03, 0.05)),

  m("Track record", "yearsOfData", "Years of history", "Years", "count", "How many years of statements we have.", undefined, least(5, 10, 15)),
  m("Track record", "revenueUpYears10", "Years revenue grew, of the last 10", "Rev. up /10", "count", "Counts the last ten yearly changes in revenue that were increases. A rise from zero does not count as growth.", "high", least(7, 8, 9, 10)),
  m("Track record", "epsUpYears10", "Years EPS grew, of the last 10", "EPS up /10", "count", "Counts the last ten yearly changes in earnings per share that were increases. A smaller loss, or a move from a loss to a profit, does not count as growth.", "high", least(6, 7, 8, 9)),
  m("Track record", "revenueStreak", "Years in a row revenue grew", "Rev. streak", "count", "How many years running sales have increased, up to the latest one. A rise from zero ends the count.", "high", least(5, 10, 15)),
  m("Track record", "profitStreak", "Years in a row profitable", "Profit streak", "count", "How many years running the company has made a profit.", "high", least(5, 10, 15)),
  m("Track record", "profitYears10", "Profitable years, of the last 10", "Profit /10", "count", "How many of the last ten years ended in a profit.", "high", least(8, 9, 10)),
  m("Track record", "epsPositiveYears10", "Years with positive EPS, of the last 10", "EPS+ /10", "count", "How many of the last ten years had earnings per share above zero.", "high", least(8, 9, 10)),
  m("Track record", "fcfYears10", "Years with positive free cash flow, of the last 10", "FCF+ /10", "count", "How many of the last ten years brought in more cash than was spent.", "high", least(8, 9, 10)),
  m("Track record", "roe15Years10", "Years ROE was over 15%, of the last 10", "ROE>15 /10", "count", "How many of the last ten years had a return on equity above 15%.", "high", least(7, 9, 10)),
  m("Track record", "sharesDownYears10", "Years the share count fell, of the last 10", "Shares dn /10", "count", "How many of the last ten years ended with fewer shares than the year before.", "high", least(5, 8, 10)),
  m("Track record", "revenueWorstYear", "Worst year for revenue", "Worst year", "percent", "The biggest yearly fall in sales on record, or the smallest rise if sales never fell. Needs at least five yearly changes.", "high", [["Never fell", 0, null], ["Never fell over 5%", -0.05, null], ["Never fell over 15%", -0.15, null]]),
  m("Track record", "profitQuarters", "Quarters in a row profitable", "Profit qtrs", "count", "How many quarters running the company has made a profit.", "high", least(2, 4, 8, 20)),
  m("Track record", "turnedProfitable", "Recently turned profitable", "Turned", "count", "1 means the last two quarters made a profit after a loss over the 12 months before the last 12. 0 means not.", undefined, [["Yes", 1, null]]),

  m("Price performance", "price", "Share price", "Price", "price", "Latest saved closing price.", undefined, [["Over $5", 5, null], ["Over $20", 20, null], ["Under $20", null, 20]]),
  m("Price performance", "change1D", "Change, last trading day", "1 day", "percent", "Price change on the latest trading day.", undefined, [["Up", 0, null], ["Up 5%+", 0.05, null], ["Down", null, 0], ["Down 5%+", null, -0.05]]),
  m("Price performance", "return1W", "Return, 1 week", "1 wk", "percent", "Price change over one week."),
  m("Price performance", "return1M", "Return, 1 month", "1 mo", "percent", "Price change over one month."),
  m("Price performance", "return3M", "Return, 3 months", "3 mo", "percent", "Price change over three months."),
  m("Price performance", "return6M", "Return, 6 months", "6 mo", "percent", "Price change over six months."),
  m("Price performance", "returnYTD", "Return, year to date", "YTD", "percent", "Price change since the year began."),
  m("Price performance", "return1Y", "Return, 1 year", "1 yr", "percent", "Price change over one year.", undefined, [["Up", 0, null], ["Up 20%+", 0.2, null], ["Down 20%+", null, -0.2]]),
  m("Price performance", "return3Y", "Return a year, 3 years", "3 yr/y", "percent", "Average yearly price change over three years, without dividends."),
  m("Price performance", "return5Y", "Return a year, 5 years", "5 yr/y", "percent", "Average yearly price change over five years, without dividends.", undefined, over(0, 0.1, 0.2)),
  m("Price performance", "return10Y", "Return a year, 10 years", "10 yr/y", "percent", "Average yearly price change over ten years, without dividends.", undefined, over(0, 0.1, 0.2)),
  m("Price performance", "fromHigh52", "Below 52-week high", "From high", "percent", "How far the price is from its highest point in a year. -20% means 20% below it.", undefined, [["Within 5% of the high", -0.05, null], ["Down 20%+", null, -0.2], ["Down 50%+", null, -0.5]]),
  m("Price performance", "fromLow52", "Above 52-week low", "From low", "percent", "How far the price is above its lowest point in a year.", undefined, [["Within 10% of the low", null, 0.1]]),

  m("Technical", "vsSma50", "Price vs 50-day average", "vs 50d", "percent", "How far the price is above or below its average over 50 trading days.", undefined, [["Above", 0, null], ["Below", null, 0]]),
  m("Technical", "vsSma200", "Price vs 200-day average", "vs 200d", "percent", "How far the price is above or below its average over 200 trading days.", undefined, [["Above", 0, null], ["Below", null, 0]]),
  m("Technical", "rsi14", "RSI (14 days)", "RSI", "score", "Speed of recent price moves, from 0 to 100. Over 70 is often called overbought, under 30 oversold.", undefined, [["Over 70", 70, null], ["Under 30", null, 30]]),
  m("Technical", "beta", "Beta (5 years)", "Beta", "ratio", "How much the price moves with the market. 1 moves with it, 2 moves about twice as much.", undefined, [["Under 0.8", null, 0.8], ["Under 1", null, 1], ["Over 1.5", 1.5, null]]),
  m("Technical", "volatility1Y", "Volatility, 1 year", "Volatility", "percent", "How widely the price swings over a year.", "low", [["Under 25%", null, 0.25], ["Over 50%", 0.5, null]]),
  m("Technical", "avgVolume", "Average daily volume", "Avg vol.", "volume", "Shares traded on a typical day over three months.", undefined, [["Over 100K", 1e5, null], ["Over 1M", 1e6, null]]),
  m("Technical", "avgValueTraded", "Average daily value traded", "Value/day", "money", "Dollars of shares traded on a typical day over three months. Low values can make a share harder to buy or sell.", undefined, [["Over $1M", 1e6, null], ["Over $10M", 1e7, null], ["Over $100M", 1e8, null]]),
  m("Technical", "relVolume", "Volume vs normal", "Rel. vol.", "ratio", "Latest day's trading compared with its average. 2 means twice as busy as usual.", undefined, [["Over 1.5", 1.5, null], ["Over 3", 3, null]]),
  m("Ownership", "bigShare", "Held by big investors", "Big inv.", "percent", "The share of the company held by investors with at least $100 million in US stocks, who must report what they own to the SEC each quarter. It can pass 100% because borrowed shares are counted twice.", undefined, [["Over 80%", 0.8, null], ["Over 50%", 0.5, null], ["Under 20%", null, 0.2]]),
  m("Ownership", "bigCount", "Number of big investors", "Investors", "count", "How many big investors reported owning shares at the end of the latest quarter.", undefined, [["Over 500", 500, null], ["Under 50", null, 50]]),
  m("Ownership", "bigChange", "Change in big investors' shares", "Big inv. chg", "percent", "How much the number of shares held by big investors rose or fell in the latest quarter, counting only those that reported both times.", undefined, [["Up over 5%", 0.05, null], ["Down over 5%", null, -0.05]]),
  m("Ownership", "insiderBuys", "Bought by insiders, 6 months", "Ins. bought", "money", "Shares that the company's own leaders and directors bought on the open market in the last six months.", undefined, [["Over $100K", 1e5, null], ["Over $1M", 1e6, null]]),
  m("Ownership", "insiderBuyers", "Insiders who bought, 6 months", "Ins. buyers", "count", "How many of its leaders and directors bought shares on the open market in the last six months.", undefined, least(1, 3, 5)),
  m("Ownership", "insiderSells", "Sold by insiders, 6 months", "Ins. sold", "money", "Shares that leaders and directors sold on the open market in the last six months. People sell for many reasons, such as tax.", undefined, [["None", null, 0], ["Over $10M", 1e7, null]]),
  m("Ownership", "shortShare", "Shares sold short", "Short", "percent", "The share of the company's stock that has been borrowed and sold by people who expect the price to fall. From FINRA's count, taken twice a month and published about two weeks later.", undefined, [["Over 10%", 0.1, null], ["Over 5%", 0.05, null], ["Under 2%", null, 0.02]]),
  m("Ownership", "shortCover", "Days to cover short sales", "Days to cover", "ratio", "How many days of usual trading it would take to buy back every share sold short. A high number means a crowded bet that takes long to undo.", undefined, [["Over 5", 5, null], ["Over 10", 10, null]]),
  m("Ownership", "shortChange", "Change in short sales", "Short chg", "percent", "How much the number of shares sold short rose or fell since the count two weeks before.", undefined, [["Up over 20%", 0.2, null], ["Down over 20%", null, -0.2]]),
];
export const METRIC: Record<string, Metric> = Object.fromEntries(METRICS.map((x) => [x.id, x]));

/** Yearly figures kept for custom "in at least N of the last M years" filters. */
export const SERIES = [
  { id: "revenue", name: "Revenue", kind: "money" }, { id: "netIncome", name: "Net income", kind: "money" },
  { id: "epsDiluted", name: "EPS", kind: "price" }, { id: "freeCashFlow", name: "Free cash flow", kind: "money" },
  { id: "grossMargin", name: "Gross margin", kind: "percent" }, { id: "operatingMargin", name: "Operating margin", kind: "percent" },
  { id: "netMargin", name: "Net margin", kind: "percent" }, { id: "roe", name: "Return on equity", kind: "percent" },
  { id: "roic", name: "Return on invested capital", kind: "percent" }, { id: "debtToEquity", name: "Debt / equity", kind: "ratio" },
  { id: "dividendPerShare", name: "Dividend per share", kind: "price" }, { id: "sharesDiluted", name: "Share count", kind: "volume" },
  { id: "pe", name: "P/E at year end", kind: "ratio" },
] as const satisfies { id: string; name: string; kind: MetricKind }[];

export const SECTORS = ["Technology", "Communication Services", "Consumer Discretionary", "Consumer Staples", "Health Care", "Financials", "Industrials", "Energy", "Materials", "Real Estate", "Utilities"] as const;
