# Deep Screener

US stock research with 15 to 20 years of company financials, where most free tools stop at 3 to 5. Runs on laptop and phone.

Most screeners show what a company looks like today. This one also shows whether it has held up: "revenue grew in at least 9 of the last 10 years" is a filter you fill in like a sentence.

![Screener with a ten-year track record filter](docs/screener.jpg)

| | |
|---|---|
| ![Company page](docs/stock.jpg) | ![Heat map](docs/heatmap.jpg) |

<img src="docs/phone-stock.jpg" width="240" alt="Company page on a phone"> <img src="docs/phone-screener.jpg" width="240" alt="Screener on a phone">

## What it does

- **Screener:** about 5,500 companies, new listings included, and 117 measures, year-by-year track record filters, ready-made and saved screens, custom columns, CSV export, and links that reopen the same screen
- **Company pages:** live price, charts from one day to full history, income statement, balance sheet, cash flow and ratios, valuation against the company's own past, dividends, financial health checks, insider trades, shares sold short since 2021, SEC filings and news
- **What it does and where the sales come from:** each company in its own words, number of employees, and sales by product, business and region with profit and growth
- **Returns:** what $10,000 became with dividends reinvested, next to the S&P 500, year by year, for every company and ETF, plus a table of every past price by day, week or month
- **What a price is counting on:** the growth a company would need for a buyer today to earn 8, 10, 12 or 15% a year
- **Charts:** candles, volume, averages and comparisons. Press and drag to measure the change between any two dates.
- **ETFs:** about 5,900 funds, most with holdings, breakdowns and overlap between funds
- **Investors:** what Berkshire Hathaway, Pershing Square and 40 others reported owning, what they bought and sold in the latest quarter, and the value of their holdings since 2013. Insider buying at all companies in the last three months, and by year since 2006
- **Also:** compare, watchlists with holdings and price alerts, heat map, earnings calendar (with dates worked out from when each company usually reports), and a plain-language guide to every number
- Watchlists, screens and notes sync between devices

## Where the data comes from

| Data | Source |
|---|---|
| Shares sold short | Financial Industry Regulatory Authority (FINRA) |
| Share counts, as a cross-check | Nasdaq's public list |
| Financials, filings, insider trades, fund and investor holdings | US Securities and Exchange Commission (SEC) |
| Live prices, earnings dates, analyst ratings | Finnhub (free key) |
| Price history, dividends, backup prices | Yahoo Finance |
| Ratios and scores | Calculated here from the above |

## How it works

| Folder | What it does |
|---|---|
| `pipeline/` | Downloads SEC data and prices, then writes one small file per company and fund plus the screener table |
| `worker/` | Cloudflare Worker: login, live data, saved lists |
| `web/` | The app (React, TypeScript, plain CSS; charts are hand-written SVG) |
| `shared/` | Data shapes and the list of measures, used by all three |
| `test/` | Automated tests |

The hard part is the pipeline. Companies label the same figure differently and change labels over time. It:

- maps many SEC labels to one line per statement, and lets later restatements replace earlier figures
- works out quarters that are only reported as year-to-date, including the fourth, which is never reported alone
- puts per-share figures on today's share basis after stock splits
- reads recent reports directly when the SEC's combined file is missing them, as it is for most foreign half-year reports
- splits sales by product, business and region from each yearly report, keeping only lines that add up to the total, and follows a line through name changes
- links companies that changed legal entity to their earlier history
- checks its share counts against the exchange's list, and uses that one where a merger, an offering or a consolidation came after the latest report
- takes a year, its quarters and the last 12 months from the same filed line, so that they add up
- shows the same figure on a company page as in the screener table, checked for all companies
- handles foreign companies: other accounting rules, other currencies, and US shares that stand for several ordinary ones

## Run it

Needs Node 24.2 or newer.

    npm install
    cp .env.example .env             # a contact email, which the SEC asks for
    cp .dev.vars.example .dev.vars   # a password, the same contact, and an optional Finnhub key
    npm run data                     # first download takes about 6 hours and 3 GB; stop and rerun as you like
    npm run dev                      # http://localhost:8788
    npm test

Later, `npm run data:update` refreshes the figures. It reads the SEC's list of each day's filings and downloads only the
companies that reported something, plus the latest prices. Run `npm run data` now and then to refresh the funds too.

## Put it online

It fits Cloudflare's free plan:

    npm run build
    npx wrangler deploy
    npx wrangler secret put APP_PASSWORD   # use 16 or more characters
    npx wrangler secret put SEC_CONTACT
    npx wrangler secret put FINNHUB_KEY    # optional

## Keep it up to date

`.github/workflows/update.yml` does this on GitHub's computers on Tuesday, Thursday and Saturday, after the US market has closed. It downloads what changed, rebuilds the figures and checks them against the last update. Only when everything passes does it publish the site, so a bad update leaves the old figures in place.

It needs three repository secrets, under Settings, Secrets and variables, Actions:

- `SEC_CONTACT`: the contact email the SEC asks for
- `CLOUDFLARE_ACCOUNT_ID`: the account the site runs on
- `CLOUDFLARE_API_TOKEN`: a token with the "Edit Cloudflare Workers" permissions

The first run downloads everything, which takes hours. If it runs out of time, the next run carries on. You can also start one yourself under Actions, with or without publishing.

## Known limits

- SEC data in this format starts around 2009, with comparison years back to about 2007.
- A missing figure shows as a dash, never as zero. Not every company reports every line.
- Most foreign companies report once or twice a year, so they have no quarterly view. Their last 12 months include the newest half-year report.
- Fund holdings are published weeks to months late.
- Prices in the screener are from the last data update. Company pages show live prices.
- Price data is for personal use, so the app sits behind a password.

This is a research tool, not investment advice.
