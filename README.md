# Deep Screener

A stock screener and research site for about 5,500 US-listed companies and 5,900 ETFs, built on up to 20 years of figures from the companies' own filings.

Most screeners show what a company looks like today. This one also shows whether it has held up: "revenue grew in at least 9 of the last 10 years" is a filter you fill in like a sentence.

![Screener with a ten-year track record filter, one square per year](docs/screener.jpg)

React, TypeScript and a single Cloudflare Worker, with a data pipeline in plain Node. It has two runtime dependencies, `react` and `react-dom`, and fits Cloudflare's free plan.

## What it can do

**Find companies**
- 117 measures in 10 groups, from valuation and growth to track record and ownership, plus year-by-year filters on 13 yearly figures
- 22 ready-made screens, your own saved screens and columns, CSV export, and links that reopen the same screen
- Heat map by sector and industry, coloured by price change, by P/E against each company's own past, or by ten-year growth
- Earnings calendar, with dates worked out from when each company usually reports

**Study one company**
- Income statement, balance sheet, cash flow and ratios, by year and by quarter
- What it does in its own words, and its sales by product, business and region
- Valuation against its own history, and the growth a buyer today would need to earn a chosen return
- What $10,000 became with dividends reinvested, next to the S&P 500
- Dividends, financial health checks, big owners, insider trades, shares sold short, filings and news

**Follow the money**
- What 42 well-known investors, such as Berkshire Hathaway, reported owning, buying and selling, with the value of their holdings since 2013
- Insider buying across all companies in the last three months, and what ETFs hold, including the overlap between two funds

**Keep track**
- Compare companies side by side, keep watchlists, holdings, notes and price alerts, and find them again on your other devices

**Share it with a few people**
- Separate accounts: each person has their own watchlists, screens, holdings, notes and alerts
- Only people you invite can join. The Admin page makes a link that works once and expires after three days, and the person picks their own username and password
- An invited login works on one device at a time, so it can't be passed around. The owner can allow up to five for a person
- Block or remove an account, or make a link for a new password
- A Devices page shows where you're logged in, and can log any device out

![Company page](docs/stock.jpg)

| Sales by product, and 19 years at a glance | Every statement line can be charted |
|---|---|
| ![Where the sales come from](docs/sales.jpg) | ![Twenty years of income statements](docs/statements.jpg) |
| **Heat map, zoomed in on one sector** | **What a large investor owns** |
| ![Heat map of health care companies](docs/heatmap.jpg) | ![Reported holdings of Berkshire Hathaway](docs/investors.jpg) |

It is made for the phone as well:

<img src="docs/phone-screener.jpg" width="280" alt="Screener on a phone"> <img src="docs/phone-stock.jpg" width="280" alt="Company page on a phone">

## How it works

```mermaid
flowchart TB
  SRC["SEC, FINRA, Nasdaq, Yahoo"] -- "three times a week" --> PIPE["Pipeline: download what changed,<br>build statements and measures"]
  PIPE --> CHECK{"Checks<br>passed?"}
  CHECK -- "no" --> OLD["The site keeps<br>its old data"]
  CHECK -- "yes" --> FILES["Static files: one per company and<br>fund, plus the screener table"]
  FILES --> WORKER["Cloudflare Worker: login, files,<br>live data, saved lists"]
  LIVE["Finnhub, Yahoo, SEC"] -- "live, on each visit" --> WORKER
  WORKER --> APP["React app in the browser"]
```

There is no database of company data and no server to look after. The pipeline does the heavy work ahead of time and writes small JSON files. The browser loads the screener table once, plus a small history file for each yearly figure you filter on, and does all filtering and sorting itself.

The Worker does only what has to be live: prices, charts, news, new filings and insider trades. It keeps answers for a short time so that repeat visits don't use up free limits. A small SQLite store, a Durable Object, holds accounts, logins, and each person's watchlists, screens, holdings and notes. Passwords and login tokens are stored only as hashes, and repeated wrong guesses are held back.

The app and its main tables are also kept on the device (`web/public/sw.js`), so it opens at once and then checks for newer figures. Prices, lists and logins are never part of that copy, and logging out deletes it.

All charts, from candles to the heat map, are drawn as SVG by the project's own code. No chart library is used.

## Where the data comes from

| Source | What | How fresh |
|---|---|---|
| SEC | Financial statements, company descriptions, sales by product and region | Each scheduled update |
| SEC | List of filings, insider trades of one company | Live |
| SEC | Holdings of big investors | Each quarter, published up to 45 days later |
| SEC | What ETFs hold | Saturdays; funds publish weeks to months late |
| FINRA | Shares sold short, since 2021 | Twice a month |
| Nasdaq | Share counts, as a cross-check | Each scheduled update |
| Yahoo Finance | Price history, dividends, splits, exchange rates | Each scheduled update |
| Yahoo Finance | Recent quarters of foreign companies | Once a week |
| Yahoo Finance | Charts, headlines, backup prices | Live |
| Finnhub (optional free key) | Prices, earnings dates, analyst ratings, more news | Live |

Ratios, scores and growth figures are calculated here from the above.

## Automatic updates

[`update.yml`](.github/workflows/update.yml) runs on GitHub Actions after every trading day in the US (Friday's close is picked up on Saturday):

1. Type check and tests, before anything is downloaded.
2. Download only what is new. The SEC's daily lists show which companies filed something, so the reports of all others are skipped.
3. Build all files again, then run [`check.ts`](pipeline/check.ts) on the result.
4. Publish, then test that the site is up and that its data can't be read without logging in.

The check refuses to publish when in doubt, because a late update does less harm than wrong figures. Among other things, it stops when:

- companies, funds or important figures have gone missing since the last update
- lists that must line up don't, or a company's file is damaged
- one of 14 well-known companies has a value, sales or profit that can't be right
- too many prices jump, or too many haven't moved at all
- prices are more than 6 days old

A download that runs out of time is saved, and the next run carries on from there.

## Engineering notes

The hard part is turning filings into figures that can be compared. Companies label the same figure differently, and change labels over time.

- **One set of statements.** Each line has a ranked list of SEC labels, with rules for when to add parts together and when to trust a total ([`concepts.ts`](pipeline/concepts.ts)). Later restatements replace earlier figures.
- **Missing quarters.** Cash flow is often reported only as year-to-date, and the fourth quarter almost never by itself. Both are worked out from the longer periods.
- **Splits.** Per-share figures filed before a split are moved to today's share basis, using the filing date to tell which ones need it. Spin-offs that price lists show as odd splits are left out.
- **Foreign companies.** International accounting labels are translated into the same lines ([`ifrs.ts`](pipeline/ifrs.ts)). Statements stay in the company's own currency, while screener figures are in dollars. The pipeline also reads how many ordinary shares one US-listed share stands for.
- **Sales by product.** Reports mix subtotals with their parts, so only lines that add up to the total are kept.
- **Share counts.** A company's own count can be months old. It is compared with the exchange's list, which wins after a merger or an offering.
- **Unknown is not zero.** A missing figure stays blank through every calculation, and shows as a dash.
- **Tests.** About 280 tests, run with Node's own test runner, cover the statements, measures, screener, updates, publishing checks and the Worker.

## Run it yourself

You need Node 24.2 or newer. No account is needed to run it on your own computer. The SEC asks automated tools for a contact address, and live Finnhub data needs a free key.

```sh
npm install
cp .env.example .env             # SEC_CONTACT
cp .dev.vars.example .dev.vars   # APP_PASSWORD, SEC_CONTACT and, if you like, FINNHUB_KEY
npm run data                     # the first download takes hours and a few GB; stop and rerun as you like
npm run dev                      # builds the site and serves it on http://localhost:8788
npm test
```

Log in with the username `owner` and your `APP_PASSWORD`.

Later, `npm run data:update` fetches only what changed. `npm run data` refreshes the ETFs too.

To put it online you need a Cloudflare account. The free plan is enough:

```sh
npm run build
npx wrangler deploy
npx wrangler secret put APP_PASSWORD   # 16 or more characters
npx wrangler secret put SEC_CONTACT
npx wrangler secret put FINNHUB_KEY    # optional
```

You log in as `owner` with `APP_PASSWORD`, and can pick another username on the Admin page. Changing `APP_PASSWORD` logs you out on every device. Everyone else gets an invite link from the Admin page.

For the automatic updates, add three repository secrets in GitHub: `SEC_CONTACT`, `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN` with the "Edit Cloudflare Workers" permissions. The first run may need a second one to finish the download.

## Project structure

| Folder | What is in it |
|---|---|
| `pipeline/` | Downloads, statements, measures, ETFs, owners, and the check before publishing |
| `worker/` | Accounts, login, live data and saved lists |
| `web/` | The app, with plain CSS and hand-written SVG charts |
| `shared/` | Data types and the list of measures, used by all three |
| `test/` | Automated tests |
| `.github/workflows/` | The scheduled update |

## Known limits

- Machine-readable SEC data starts around 2009, with comparison years back to about 2007. Younger companies have less.
- Not every company reports every line, so some measures are blank for some companies.
- Most foreign companies give the SEC figures only once or twice a year, so their statements have no quarterly view. Their P/E, P/S and Earnings page use the latest quarters from Yahoo Finance, but only when its yearly profit is within 3% of the one in the company's own report.
- Prices in the screener are from the last update. Company pages show live prices.
- Price alerts are checked only while the app is open.
- Price data is for personal use, so everything sits behind a login. Accounts are meant for a few people you know, not for the public.
- People can't see each other's lists, and the Admin page doesn't show them. Whoever owns the Cloudflare account could still technically reach what is saved there, so tell the people you invite.

This is a research tool, not investment advice.
