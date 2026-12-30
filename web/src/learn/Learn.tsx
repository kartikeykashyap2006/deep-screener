// How to use the app, and what every number means.
import { useDeferredValue, useMemo } from "react";
import { GROUPS, METRICS, SERIES, type Metric } from "../../../shared/metrics.ts";
import { date } from "../format.ts";
import { Link, replace, useUrl } from "../nav.tsx";
import { useScreener } from "../screenerData.ts";
import { plain } from "../market/match.ts";
import { FORMULAS } from "./formulas.ts";
import "./learn.css";

/** Other words people search for. */
const ALSO: Record<string, string> = {
  marketCap: "size worth value capitalisation capitalization", revenue: "sales turnover top line", netIncome: "profit earnings bottom line", freeCashFlow: "fcf cash", pe: "price earnings per multiple pe ratio", ps: "price sales", pb: "price book",
  roe: "roe return", roic: "roic return capital", totalDebt: "borrowing loans", sharesOutstanding: "share count stock", dividendYield: "income payout", ebitda: "earnings before interest tax depreciation", debtToEquity: "leverage gearing de ratio",
  buybackYield: "repurchase", rsi14: "momentum overbought oversold", volatility1Y: "risk swings", grossMargin: "markup", altmanZ: "bankruptcy risk", piotroski: "f-score quality", change1D: "today day", returnYTD: "ytd",
};
const WORDS: [string, string][] = [
  ["TTM", "Trailing twelve months: the last four quarters added together. It's more up to date than the last full year and has no gaps for seasons."],
  ["Fiscal year", "A company's own accounting year. Many end in December, but Apple's ends in September and Walmart's in January."],
  ["EPS", "Earnings per share: profit divided by the number of shares. We use the diluted figure, which counts shares that staff options could turn into."],
  ["Diluted", "Counting shares that don't exist yet but could, such as staff options. It gives a more careful figure."],
  ["Median", "The middle value when everything is lined up in order. One extreme company can't pull it up or down the way it can an average."],
  ["ETF", "A fund you can buy like a share. Most hold many companies at once, often everything in an index."],
  ["10-K and 10-Q", "The yearly (10-K) and quarterly (10-Q) reports that US companies must send to the SEC, the US market regulator. Foreign companies send a 20-F or 40-F each year."],
  ["Sector and industry", "Sector is the broad group a company belongs to, such as Technology. Industry is narrower, such as Software."],
];
/** "p/e" is one word, and "what is the price to book" is about price and book. */
const asked = (text: string) => { const all = plain(text.replace(/\b([a-z])\s*\/\s*([a-z])\b/gi, "$1$2")), kept = all.split(" ").filter((w) => !/^(a|an|the|of|to|and|is|are|what|whats|does|mean)$/.test(w)).join(" "); return kept || all; };
const found = (text: string, q: string) => { const words = plain(text).split(" "); return q.split(" ").every((p) => words.some((w) => w.startsWith(p))); };
const direction = (m: Metric) => (m.better === "high" ? "Most people read higher as stronger." : m.better === "low" ? "Most people read lower as stronger." : "Neither high nor low is better by itself.");

export default function Learn() {
  const { query } = useUrl(), { data } = useScreener(), text = query.get("q") ?? "", q = useDeferredValue(asked(text));
  const groups = useMemo(() => GROUPS.map((group) => ({ group, list: METRICS.filter((m) => m.group === group && (!q || found(`${m.name} ${m.short} ${m.short.replace(/[^a-z0-9]/gi, "")} ${ALSO[m.id] ?? ""}`, q))) })).filter((g) => g.list.length), [q]);
  const words = WORDS.filter(([w, meaning]) => !q || found(`${w} ${meaning.split(":")[0]}`, q));
  return (
    <article className="learn">
      <h1>How to use this, and what the numbers mean</h1>
      <nav className="learn-jump" aria-label="On this page"><a href="#start">Start here</a><a href="#glossary">Glossary</a><a href="#data">About the data</a></nav>

      <section id="start">
        <h2>Screeners in 60 seconds</h2>
        <p>There are thousands of companies on the US stock market. A screener is a sieve: you say what you're looking for, and it shows the companies that fit.</p>
        <ol className="learn-steps">
          <li><b>Pick a filter.</b> For example, "Operating margin over 20%". The list shrinks to companies that keep more than 20 cents of operating profit from each dollar of sales.</li>
          <li><b>Add another.</b> A company has to pass every filter to stay. Two or three are plenty to begin with.</li>
          <li><b>Look at the years, not just today.</b> One good year can be luck. Filters such as "Revenue grew in at least 9 of the last 10 years" check each year separately.</li>
          <li><b>Open a company.</b> A screen is a list of questions to look into, not a list of answers. The company's page has its full history, and links to the original filings.</li>
        </ol>
        <p>The quickest way to learn is to open a ready-made screen and change one filter: <Link to="/screener?operatingMargin=0.2..&revenue=grew_9of10&view=filters">see the two filters above in action</Link>.</p>
        <h3>A few habits that help</h3>
        <ul className="learn-list">
          <li><b>Compare like with like.</b> A supermarket with a 3% margin can be doing well, while a software company with 3% may be struggling. Filter by sector or industry first.</li>
          <li><b>A low price can have a reason.</b> A low P/E sometimes means people expect profits to fall.</li>
          <li><b>Check what's missing.</b> Banks don't report a gross margin, and companies with a loss have no P/E. A filter on such a number leaves them out.</li>
          <li className="with-mouse"><b>Press <kbd>/</kbd> anywhere</b> to search for a company, fund, screen or the meaning of a number.</li>
        </ul>
      </section>

      <section id="glossary">
        <h2>Glossary</h2>
        <p className="dim">All {METRICS.length} numbers the screener knows, with how each is worked out.</p>
        <input className="learn-search" type="search" aria-label="Search the glossary" placeholder="Search, for example margin or debt" value={text} onChange={(e) => replace(`/learn${e.target.value ? `?q=${encodeURIComponent(e.target.value)}` : ""}`)} />
        <p className="small dim" role="status">{q ? `${groups.reduce((n, g) => n + g.list.length, 0) + words.length} found` : ""}</p>
        {words.length > 0 && <><h3>Words you'll see everywhere</h3><dl className="learn-terms">{words.map(([w, meaning]) => <div key={w}><dt>{w}</dt><dd>{meaning}</dd></div>)}</dl></>}
        {groups.map(({ group, list }) => (
          <div key={group}>
            <h3>{group}</h3>
            <dl className="learn-terms">
              {list.map((m) => (
                <div key={m.id} id={m.id}>
                  <dt>{m.name}{m.short !== m.name && <span className="dim small"> shown as {m.short}</span>}</dt>
                  <dd>
                    <p>{m.help}</p>
                    {FORMULAS[m.id] && <><p className="learn-formula">{FORMULAS[m.id][0]}</p><p><span className="dim">Example: </span>{FORMULAS[m.id][1]}</p></>}
                    <p className="dim small">{direction(m)}</p>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
        {!groups.length && !words.length && <p className="notice">Nothing matches "{text}". Try a shorter word.</p>}
      </section>

      <section id="data">
        <h2>Where the numbers come from</h2>
        <dl className="learn-terms">
          <div><dt>Company accounts</dt><dd><p>Taken from the reports companies send to the SEC, in the form computers can read. Those begin around 2009. The first ones also include earlier years for comparison, so some companies go back to 2007.</p></dd></div>
          <div><dt>Prices</dt><dd><p>Live prices come from Finnhub, with Yahoo Finance as the backup. Price history comes from Yahoo Finance and is adjusted for share splits. So do the newest quarters of foreign companies that report to the SEC only once a year.</p></dd></div>
          <div><dt>News, calendar and insider trades</dt><dd><p>Headlines come from public news feeds and open on the site that wrote them. Confirmed earnings dates come from Finnhub; when those aren't available, dates are marked as estimated. Insider trades and filings come straight from the SEC.</p></dd></div>
          <div><dt>Big investors and short sales</dt><dd><p>Anyone managing $100 million or more in US stocks tells the SEC what they own each quarter, up to 45 days after it ends. Shares sold short come from FINRA, which counts them twice a month. Both are a look back, not live.</p></dd></div>
          <div><dt>How fresh it is</dt><dd><p>{data ? `The screener's prices are from the close on ${date(data.priceDate)}, and its table was last rebuilt on ${date(data.asOf.slice(0, 10))}. It covers ${data.symbol.length.toLocaleString("en-US")} companies.` : "Every page says what date its numbers are from."} The price on a company's own page is live during the normal trading day in New York, 9:30 AM to 4:00 PM. The overnight session isn't included, so the last close stays until the next morning there.</p></dd></div>
          <div><dt>Yearly history</dt><dd><p>"In at least 9 of the last 10 years" filters use fiscal years for: {SERIES.map((s) => s.name.replace(/^(?!EPS|P\/E)./, (c) => c.toLowerCase())).join(", ")}.</p></dd></div>
        </dl>
        <h3>What to be careful about</h3>
        <ul className="learn-list">
          <li><b>A dash (–) means we don't have the number.</b> It never means zero. The company may not report it, may be too new, or the number may make no sense for it, such as a P/E for a company with a loss.</li>
          <li><b>Reports arrive late.</b> Companies publish a quarter weeks after it ends, so the accounts always describe the past.</li>
          <li><b>Labels differ.</b> Companies choose their own wording in reports. We match them up automatically, and that can go wrong now and then. Check anything important in the original filing.</li>
          <li><b>Older years can change.</b> When a company corrects or reorganizes its accounts, we use the newest version it filed.</li>
          <li><b>Closed companies are missing.</b> Only companies listed today are here, so looking back makes the past look better than it was.</li>
        </ul>
        <p>This is a research tool. It doesn't tell you what to buy or sell.</p>
      </section>
    </article>
  );
}
