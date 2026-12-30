import { memo, useEffect, useRef } from "react";
import type { Company, IndexEntry } from "../../shared/types.ts";
import { Link, replace } from "./nav.tsx";
import { useJson, useQuote } from "./data.ts";
import { Financials } from "./Financials.tsx";
import { fixed, percent, priceTime } from "./format.ts";
import type { Statement } from "./lines.ts";
import { Overview } from "./Overview.tsx";
import { screenUrl } from "./screens.ts";
import { ready } from "./ready.tsx";
import { addRecent } from "./store.ts";
import { Star } from "./ui.tsx";
import "./stock/stock.css";

const TABS: [string, string][] = [["", "Overview"], ["income", "Income"], ["balance", "Balance sheet"], ["cash", "Cash flow"], ["ratios", "Ratios"], ["valuation", "Valuation"], ["returns", "Returns"], ["dividends", "Dividends"], ["earnings", "Earnings"], ["health", "Health"], ["insiders", "Owners"], ["filings", "Filings"], ["news", "News"]];
type Tab = React.ComponentType<{ company: Company; price?: number }>;
// Remembered between price updates, so a tab only redraws when the price really moves.
const tab = (load: () => Promise<{ default: Tab }>) => memo(ready(load));
const EXTRA: Record<string, React.ComponentType<{ company: Company; price?: number }>> = {
  valuation: tab(() => import("./stock/Valuation.tsx")), returns: tab(() => import("./stock/Returns.tsx")), dividends: tab(() => import("./stock/Dividends.tsx")), earnings: tab(() => import("./stock/Earnings.tsx")),
  health: tab(() => import("./stock/Health.tsx")), insiders: tab(() => import("./stock/Insiders.tsx")), filings: tab(() => import("./stock/Filings.tsx")), news: tab(() => import("./stock/StockNews.tsx")),
};
const Front = memo(Overview);
/** Pages that show nothing without financial statements. */
const STATEMENTS = new Set(["income", "balance", "cash", "ratios", "valuation", "earnings", "health"]);

function Tabs({ symbol, current, bare }: { symbol: string; current: string; bare?: boolean }) {
  const nav = useRef<HTMLElement>(null);
  // Thirteen tabs don't fit on a phone, so bring the open one into view without moving the page.
  useEffect(() => {
    const box = nav.current, open = box?.querySelector<HTMLElement>("[aria-current]");
    if (box && open) box.scrollLeft = open.offsetLeft - box.offsetLeft - (box.clientWidth - open.offsetWidth) / 2;
  }, [current]);
  return (
    <nav ref={nav} className="tabs stk-tabs" aria-label="Company pages">
      {TABS.filter(([key]) => !bare || !STATEMENTS.has(key)).map(([key, name]) => <Link key={key} to={`/stock/${symbol}${key && `/${key}`}`} aria-current={key === current ? "page" : undefined}>{name}</Link>)}
    </nav>
  );
}

function Place({ company: c }: { company: Company }) {
  const to = (id: "sector" | "industry", value: string) => screenUrl({ filters: [{ type: "text", id, any: [value] }] });
  const parts = [c.exchange, c.sector && <Link to={to("sector", c.sector)}>{c.sector}</Link>, c.industry && (c.sector ? <Link to={to("industry", c.industry)}>{c.industry}</Link> : c.industry), c.country].filter(Boolean);
  return <p className="dim">{parts.map((p, i) => <span key={i}>{i > 0 && " · "}{p}</span>)}</p>;
}

/** A fund's ticker goes on to the fund's page. */
function Unknown({ symbol, count }: { symbol: string; count: number }) {
  const { data: funds, error } = useJson<[string, string][]>("/data/etfs-index.json"), fund = funds?.some(([s]) => s === symbol);
  useEffect(() => { if (fund) replace(`/etf/${symbol}`); }, [fund, symbol]);
  if (fund || (!funds && !error)) return <p className="notice">Loading {symbol}…</p>;
  return <p className="notice">{symbol} isn't covered yet. Deep Screener has {count.toLocaleString("en-US")} companies so far. <Link to="/screener">See them all</Link></p>;
}

export function Stock({ symbol: asked, tab: named = "", companies }: { symbol: string; tab?: string; companies?: IndexEntry[] }) {
  const tab = named === "owners" ? "insiders" : named; // the tab says "Owners"
  const upper = asked.toUpperCase().replace(".", "-");
  // GOOG and GOOGL are one company, so either ticker opens it.
  const entry = companies?.find((c) => c.symbol === upper) ?? companies?.find((c) => c.aliases.includes(upper));
  const symbol = entry?.symbol;
  const { data: company, error, retry } = useJson<Company>(symbol ? `/data/companies/${symbol}.json` : null);
  const { quote, error: quoteError } = useQuote(symbol);

  useEffect(() => { if (symbol) addRecent(symbol); }, [symbol]);
  const tabName = tab && TABS.find(([k]) => k === tab)?.[1];
  document.title = entry ? `${entry.symbol}${tabName ? ` ${tabName}` : ""} · ${entry.name}` : "Deep Screener";
  if (companies && !entry) return <Unknown symbol={upper} count={companies.length} />;
  if (error) return <p className="notice" role="alert">{error} <button onClick={retry}>Try again</button></p>;
  if (!entry || !company) return <p className="notice">Loading {upper}…</p>;

  const change = quote ? quote.price - quote.previousClose : null;
  const stale = quote && quote.checkedAt - quote.time > 20 * 60_000;
  const Extra = EXTRA[tab];
  return (
    <>
      <div className="title stk-title">
        <h1>{company.name} <span className="dim">{symbol}</span> <Star symbol={company.symbol} /></h1>
        <Link className="stk-button" to={`/compare?s=${company.symbol}`} aria-label={`Compare ${company.name} with others`}>Compare</Link>
        <Place company={company} />
      </div>
      <div className="now">
        <span className="price">{quote ? fixed(quote.price) : "…"}</span>
        {quote && change !== null && (
          <span className={change >= 0 ? "up" : "down"}>{change >= 0 ? "▲" : "▼"} {fixed(Math.abs(change))} ({percent(Math.abs(change) / quote.previousClose)})</span>
        )}
        <span className="dim when">
          {quote ? `${stale ? "At last close" : "Live"} · ${priceTime(quote.time, !!stale)} · ${quote.source}` : quoteError}
        </span>
      </div>
      <Tabs symbol={company.symbol} current={tab} bare={company.bare} />
      {company.young && (tab === "" || STATEMENTS.has(tab)) && <p className="stk-note">New on the stock market. {company.name} hasn't filed a yearly report yet, so there are only its latest quarters. Yearly and 12-month figures, and the ratios built on them, start with that report.</p>}
      {company.bare && (tab === "" || STATEMENTS.has(tab)) && <p className="stk-note">No financial figures yet. {company.name} has filed no report with figures a computer can read, so this page has its price{company.owners ? ", owners" : ""}, filings and news. The <Link to={`/stock/${company.symbol}/filings`}>Filings tab</Link> links to the reports themselves.</p>}
      {company.bare && STATEMENTS.has(tab) ? null : Extra ? <Extra company={company} price={quote?.price} /> : tab === "" ? <Front company={company} price={quote?.price} />
        : TABS.some(([k]) => k === tab) ? <Financials key={tab} company={company} statement={tab as Statement} price={quote?.price} />
        : <p className="notice">That page doesn't exist.</p>}
    </>
  );
}
