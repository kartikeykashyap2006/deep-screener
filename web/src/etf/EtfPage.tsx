// One ETF: price, key facts, what it holds, the companies' figures seen through it, and overlap with another fund.
import { memo, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react";
import type { EtfEntry, IndexEntry } from "../../../shared/types.ts";
import type { EtfFile } from "../../../pipeline/etf-types.ts";
import { StockChart } from "../chart/StockChart.tsx";
import { Picker } from "../compare/Picker.tsx";
import { useJson, useQuote } from "../data.ts";
import { date, fixed, NONE, percent, priceTime, short } from "../format.ts";
import { Link, replace, useUrl } from "../nav.tsx";
import { useScreener } from "../screenerData.ts";
import { addRecent } from "../store.ts";
import { Change, downloadCsv, Empty, Failed, Loading, Star, Term } from "../ui.tsx";
import { ABOUT } from "./filter.ts";
import { lookThrough, mainly, overlap, stocksOf } from "./look.ts";
import { ReturnsOf } from "../stock/Returns.tsx";
import "./etf.css";

const WHY: Record<NonNullable<EtfFile["why"]>, string> = {
  note: "This is an exchange-traded note: a promise by a bank to pay what an index returns. It doesn't hold anything itself, so there is no list of holdings.",
  trust: "This is a trust that doesn't publish a list of holdings with the SEC the way most funds do. Trusts like this usually hold one thing, such as gold, a digital coin or a set of contracts. Its website has the details.",
  new: "This fund hasn't published a holdings report with the SEC yet. New funds usually do within a few months of starting.",
  unknown: "We couldn't match this fund to its SEC reports with certainty, so we'd rather not show holdings. This is common for new funds.",
  pending: "We haven't collected this fund's holdings yet. They'll appear after the next update.",
};
const KIND = { shares: "shares in companies", bonds: "bonds", cash: "cash and short-term bills" };
const Name = memo(function Name({ symbol, name, known, funds }: { symbol?: string; name: string; known: Map<string, string>; funds: Set<string> }) {
  const to = !symbol ? null : funds.has(symbol) ? `/etf/${symbol}` : known.has(symbol) ? `/stock/${known.get(symbol)}` : null;
  const text = <>{symbol && <b>{symbol}</b>}<span>{name}</span></>;
  return to ? <Link className="etf-name" to={to}>{text}</Link> : <span className="etf-name">{text}</span>;
});

function Parts({ title, help, rows }: { title: string; help?: string; rows: [string, number][] }) {
  const [all, setAll] = useState(false), most = Math.max(...rows.map((r) => r[1]), 0.0001), shown = all ? rows : rows.slice(0, 8);
  if (!rows.length) return null;
  return (
    <section className="etf-parts">
      <h3>{help ? <Term help={help}>{title}</Term> : title}</h3>
      <ul>{shown.map(([name, w]) => <li key={name}><span>{name}</span><b>{percent(w, 1)}</b><i aria-hidden="true"><i style={{ width: `${Math.max(0, w / most) * 100}%` }} /></i></li>)}</ul>
      {rows.length > 8 && <button type="button" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length}`}</button>}
    </section>
  );
}

function Overlap({ fund, funds, catalog, name }: { fund: EtfFile; funds: Set<string>; catalog: IndexEntry[]; name: (symbol?: string, name?: string) => ReactNode }) {
  const { path, query } = useUrl(), asked = query.get("with")?.toUpperCase(), other = asked && funds.has(asked) && asked !== fund.symbol ? asked : undefined;
  const { data, error, retry } = useJson<EtfFile>(other ? `/data/etfs/${other}.json` : null, 3600_000), b = data?.symbol === other ? data : undefined;
  const both = useMemo(() => (b ? overlap(fund, b) : null), [fund, b]), choose = (s?: string) => { const q = new URLSearchParams(location.search); if (s) q.set("with", s); else q.delete("with"); replace(path + (q.size ? `?${q}` : "")); };
  const quick = ["VOO", "QQQ", "VTI", "SCHD", "VXUS"].filter((s) => s !== fund.symbol && s !== other && funds.has(s)).slice(0, 4);
  const kinds = b && [mainly(fund), mainly(b)], apart = kinds && kinds[0] && kinds[1] && kinds[0] !== kinds[1] && !both?.shared.length;
  return (
    <section className="etf-section">
      <h2>How much it shares with another fund</h2>
      <p className="dim">Two funds with different names can hold mostly the same things. Pick a second fund to check.</p>
      <div className="etf-pick">
        <Picker catalog={catalog} label="Compare holdings with another ETF" placeholder="ETF name or ticker" exclude={[fund.symbol]} onPick={choose} />
        {quick.map((s) => <button key={s} type="button" onClick={() => choose(s)}>{s}</button>)}
      </div>
      {error ? <Failed error={error} retry={retry} /> : other && !b ? <Loading what={`Loading ${other}…`} /> : b && both && (
        !b.top.length ? <p className="etf-note">There are no public holdings for {b.symbol}, so there is nothing to compare.</p> : apart ? <p className="etf-note">{fund.symbol} holds {KIND[kinds[0]!]} and {b.symbol} holds {KIND[kinds[1]!]}, so they have next to nothing in common.</p>
          : both.seen >= 0.7 && !both.shared.length ? <p className="etf-note">Nothing we can see is in both {fund.symbol} and {b.symbol}.</p> : both.seen < 0.7 && both.total < 0.05 ? <p className="etf-note">We can't tell how much {fund.symbol} and {b.symbol} share. At least one of them holds far more than the largest 100 holdings we keep, and those make up only {percent(both.seen, 0)} of it.</p> : <>
          <p className="etf-big"><b>{both.seen < 0.7 && "At least "}{percent(both.total, 0)}</b> <span>overlap between {fund.symbol} and <Link to={`/etf/${b.symbol}`}>{b.symbol}</Link>, from {both.shared.length.toLocaleString("en-US")} shared {both.shared.length === 1 ? "holding" : "holdings"}</span></p>
          <p className="dim small"><Term help="For each thing both funds hold, take the smaller of the two weights, then add them up. 100% would mean two identical funds.">How this is worked out</Term>. {fund.reported === b.reported ? `Both reports are for ${date(b.reported!)}.` : `Based on reports for ${date(fund.reported!)} and ${date(b.reported!)}.`} It counts each fund's 100 largest holdings and every company listed in the US.</p>
          {both.shared.length > 0 && <table className="etf-table etf-shared">
            <thead><tr><th scope="col">Largest shared holdings</th><th scope="col" className="num">{fund.symbol}</th><th scope="col" className="num">{b.symbol}</th></tr></thead>
            <tbody>{both.shared.slice(0, 15).map((s) => <tr key={s.key}><th scope="row">{name(s.symbol, s.name)}</th><td className="num">{percent(s.a)}</td><td className="num">{percent(s.b)}</td></tr>)}</tbody>
          </table>}
          <button type="button" onClick={() => choose()}>Clear</button>
        </>
      )}
    </section>
  );
}

function Holdings({ fund, name, nameOf }: { fund: EtfFile; name: (symbol?: string, name?: string) => ReactNode; nameOf: (s: string) => string }) {
  const [find, setFind] = useState(""), [limit, setLimit] = useState(25), q = useDeferredValue(find).trim().toLowerCase();
  const all = useMemo(() => [...fund.top, ...(fund.more ?? []).map(([symbol, weight]) => ({ symbol, weight, name: nameOf(symbol), type: "Stocks", country: undefined }))], [fund, nameOf]);
  const found = useMemo(() => (q ? all.filter((h) => `${h.symbol ?? ""} ${h.name} ${h.type ?? ""} ${h.country ?? ""}`.toLowerCase().includes(q)) : all), [all, q]), missing = (fund.holdings ?? 0) - all.length;
  return (
    <section className="etf-section">
      <h2>All holdings</h2>
      <div className="etf-pick">
        <input className="etf-search" type="search" value={find} placeholder="Find a holding" aria-label="Find a holding" onChange={(e) => { setFind(e.target.value); setLimit(25); }} />
        <button type="button" onClick={() => downloadCsv(`${fund.symbol}-holdings.csv`, [["Ticker", "Name", "Share of fund", "Type", "Country"], ...all.map((h) => [h.symbol, h.name, h.weight, h.type, h.country])])}>Download</button>
      </div>
      <p className="dim small" role="status">{q ? `${found.length.toLocaleString("en-US")} of ${all.length.toLocaleString("en-US")} match` : missing > 0 ? `Showing ${all.length.toLocaleString("en-US")} of ${fund.holdings!.toLocaleString("en-US")}: the 100 largest and other companies listed in the US. The rest are in the SEC report.` : `${all.length.toLocaleString("en-US")} in total`}</p>
      {!found.length ? <p className="notice">Nothing here matches “{find}”.</p> : (
        <table className="etf-table etf-held">
          <thead><tr><th scope="col">Holding</th><th scope="col" className="etf-kind">Type</th><th scope="col" className="etf-kind">Country</th><th scope="col" className="num">Share of fund</th></tr></thead>
          <tbody>{found.slice(0, limit).map((h, i) => <tr key={i}><th scope="row">{name(h.symbol, h.name)}</th><td className="etf-kind">{h.type}</td><td className="etf-kind">{h.country ?? NONE}</td><td className="num">{percent(h.weight, Math.abs(h.weight) < 0.001 ? 3 : 2)}</td></tr>)}</tbody>
        </table>
      )}
      {found.length > limit && <button type="button" className="etf-more" onClick={() => setLimit((n) => n + 75)}>Show {Math.min(75, found.length - limit)} more</button>}
    </section>
  );
}

const monthOf = (month: string) => new Date(`${month}-15`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
export default function EtfPage({ symbol }: { symbol: string }) {
  const { data: list } = useJson<EtfEntry[]>("/data/etfs.json", 3600_000), { data: fund, error, retry } = useJson<EtfFile>(`/data/etfs/${symbol}.json`, 3600_000);
  const { data: companies } = useJson<IndexEntry[]>("/data/index.json"), { data: screener } = useScreener(), { quote, error: quoteError } = useQuote(symbol);
  const isStock = companies?.some((c) => c.kind !== "etf" && (c.symbol === symbol || c.aliases.includes(symbol)));
  useEffect(() => { if (fund) { addRecent(symbol); document.title = `${symbol} · ${fund.name}`; } }, [symbol, fund]);

  useEffect(() => { if (error && isStock) replace(`/stock/${symbol}`); }, [error, isStock, symbol]);

  const funds = useMemo(() => new Set((list ?? []).map((e) => e.symbol)), [list]);
  const catalog = useMemo(() => (list ?? []).map((e): IndexEntry => ({ symbol: e.symbol, name: e.name, aliases: [], industry: "", years: 0, kind: "etf" })), [list]);
  /** Every ticker we have a page for, and the ticker that page is under. */
  const known = useMemo(() => new Map((companies ?? []).filter((c) => c.kind !== "etf").flatMap((c) => [c.symbol, ...c.aliases].map((s) => [s, c.symbol] as const))), [companies]);
  const names = useMemo(() => new Map([...(companies ?? []), ...(list ?? [])].map((c) => [c.symbol, c.name])), [companies, list]);
  const tools = useMemo(() => {
    const nameOf = (s: string) => names.get(known.get(s) ?? s) ?? s;
    return { nameOf, name: (s?: string, n?: string) => <Name symbol={s} name={n && n !== s ? n : s ? nameOf(s) : ""} known={known} funds={funds} /> };
  }, [names, known, funds]);
  const look = useMemo(() => (fund && screener ? lookThrough(stocksOf(fund), screener, (s) => known.get(s) ?? s) : null), [fund, screener, known]);

  if (error && isStock) return <Empty title={`${symbol} is a company, not a fund`}><p><Link to={`/stock/${symbol}`}>Open its page</Link></p></Empty>;
  if (error) return list && !funds.has(symbol) ? <Empty title={`We don't have ${symbol} yet`}><p className="dim">It may be new, or not an ETF listed in the US. <Link to="/etfs">See all ETFs</Link></p></Empty> : <Failed error={error} retry={retry} />;
  if (!fund) return <Loading what={`Loading ${symbol}…`} />;

  const change = quote ? quote.price - quote.previousClose : null, stale = quote && quote.checkedAt - quote.time > 20 * 60_000;
  const ten = fund.top.filter((h) => h.weight > 0).slice(0, 10), tenShare = ten.reduce((s, h) => s + h.weight, 0), share = (type: string) => fund.types.find(([t]) => t === type)?.[1] ?? 0;
  const held = fund.top.length > 0, about = ABOUT[fund.category ?? ""];
  const facts: [ReactNode, ReactNode][] = [
    [<Term help="All the money in the fund, after what it owes.">Assets</Term>, <>{short(fund.assets, "$", 1)}{fund.wholeFund && <small>whole fund, all share classes</small>}{(fund.assetsDate ?? fund.reported) && <small>on {date((fund.assetsDate ?? fund.reported)!)}</small>}</>],
    ["Kind", fund.category ?? NONE],
    ["Run by", fund.issuer ? <Link to={`/etfs?issuer=${encodeURIComponent(fund.issuer)}`}>{fund.issuer}</Link> : NONE],
    ["Holdings", fund.holdings?.toLocaleString("en-US") ?? NONE],
    [<Term help="Everything it paid out over 12 months, up to its latest payment, as a share of the price. One-off payouts count too, so an unusually high figure may not repeat.">Yield</Term>, fund.payoutsMissing ? <>{NONE}<small className="dim"> it has paid before, but our price source lists nothing for the last year. If payouts are missing, its returns look too low</small></> : fund.dividendYield === 0 ? "Pays nothing" : (fund.dividendYield ?? 0) > 0.5 ? <>{percent(fund.dividendYield, 0)}<small className="dim"> unusually high: often investors' own money handed back while the price falls</small></> : <>{percent(fund.dividendYield)}{fund.payoutLate && <small className="dim"> the payout due in {monthOf(fund.payoutLate)} isn't in our price source yet, so the returns below look a little too low</small>}</>],
    [<Term help="Counts distributions as put back into the fund. Past returns say little about future ones.">Return, 1 year</Term>, <Change value={fund.return1Y} digits={1} />],
    [<Term help="Average a year, counting distributions as put back into the fund.">Return, 5 years</Term>, fund.return5Y === null ? NONE : <><Change value={fund.return5Y} digits={1} /> a year</>],
    ...(fund.bonds ? [
      [<Term help="The average yearly interest its bonds pay on their face value, weighted by size. What you earn also depends on the price paid.">Average interest rate</Term>, percent(fund.bonds.rate)],
      [<Term help="How long until its bonds are repaid, on average. Longer usually means the price moves more when interest rates change.">Average time to repayment</Term>, fund.bonds.years === null ? NONE : `${fixed(fund.bonds.years, 1)} years`],
    ] as [ReactNode, ReactNode][] : []),
    ["Trading since", fund.since ? date(fund.since) : NONE],
  ];
  const looks = look && share("Stocks") > 0.5 ? [
    ["P/E ratio", "What you pay for each dollar of yearly profit across its companies. Added up the way index providers do it (a harmonic average). Loss-making companies are left out.", look.pe, fixed(look.pe.value, 1)],
    ["Revenue growth, 10 years", "The average yearly sales growth of its companies over ten years, weighted by how much of the fund each one is.", look.growth, look.growth.value === null ? NONE : `${percent(look.growth.value, 1)} a year`],
    ["Return on equity", "The yearly profit of its companies as a share of what their shareholders have in them, all added together first.", look.roe, percent(look.roe.value, 1)],
  ] as const : null;

  return (
    <div className="etf-page">
      <div className="title etf-title">
        <h1>{fund.name} <span className="dim">{symbol}</span> <Star symbol={symbol} /></h1>
        <Link className="etf-button" to={`/compare?s=${symbol}`} aria-label={`Compare ${symbol} with others`}>Compare</Link>
        <p className="dim">ETF · {fund.exchange}{fund.category && <> · <Link to={`/etfs?kind=${encodeURIComponent(fund.category)}`}>{fund.category}</Link></>}</p>
      </div>
      <div className="now">
        <span className="price">{quote ? fixed(quote.price) : fund.price !== null && quoteError ? fixed(fund.price) : "…"}</span>
        {quote && change !== null && <span className={change >= 0 ? "up" : "down"}>{change >= 0 ? "▲" : "▼"} {fixed(Math.abs(change))} ({percent(Math.abs(change) / quote.previousClose)})</span>}
        <span className="dim when">{quote ? `${stale ? "At last close" : "Live"} · ${priceTime(quote.time, !!stale)} · ${quote.source}` : quoteError && fund.priced ? `Saved price from ${date(fund.priced)}` : quoteError}</span>
      </div>
      {about && <p className="etf-note">{about}</p>}
      <div className="etf-front">
        <section aria-label="Price chart"><StockChart symbol={symbol} name={fund.name} /></section>
        <section aria-label="Key facts"><dl>{facts.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
      </div>

      <div className="etf-section"><ReturnsOf symbol={symbol} name={fund.name} /></div>

      {!held ? <section className="etf-section"><h2>What it holds</h2><p className="etf-note">{fund.why ? WHY[fund.why] : "Its latest report lists no holdings."}</p></section> : <>
        <section className="etf-section">
          <h2>What it holds</h2>
          <p className="etf-note">Holdings as of <b>{date(fund.reported!)}</b>, made public {date(fund.filed!)}. Funds publish these weeks or months late, so it may hold different things today.{fund.source && <> <a href={fund.source} target="_blank" rel="noopener noreferrer">See the report at sec.gov</a></>}</p>
          <div className="etf-two">
            <section>
              <h3>Top {ten.length} = {percent(tenShare, 0)} of the fund</h3>
              <ol className="etf-ten">{ten.map((h, i) => <li key={i}>{tools.name(h.symbol, h.name)}<b>{percent(h.weight, 1)}</b><i aria-hidden="true"><i style={{ width: `${(h.weight / ten[0].weight) * 100}%` }} /></i></li>)}</ol>
            </section>
            <div className="etf-stack">
              <Parts title="Sectors" help="Which parts of the economy its companies are in. Companies not listed in the US are counted as Not classified, last in the list, because we have no sector for them." rows={fund.sectors} />
              {fund.types.length > 1 && <Parts title="Types" rows={fund.types} />}
              <Parts title="Countries" help="As the fund reported it, for shares and bonds. Contracts and cash are left out." rows={fund.countries} />
            </div>
          </div>
          {(fund.total ?? 1) > 1.03 && <p className="dim small etf-gap">Weights add up to {percent(fund.total, 0)}. That happens when a fund borrows, or lends out shares and holds the cash it was given as security.</p>}
          {(fund.total ?? 1) < 0.95 && <p className="dim small etf-gap">Weights add up to {percent(fund.total, 0)}. The rest is money owed to the fund, cash set aside for contracts, or losses on contracts, which the report doesn't list as holdings.</p>}
        </section>
        {fund.contracts && (fund.contractsTotal ?? 0) > 0.05 && (
          <section className="etf-section">
            <h2>Contracts</h2>
            <p className="dim">Swaps and futures move with something without holding it. The size shows how much money each one follows, which can be more than the whole fund. The report doesn't always say whether a contract gains when prices rise or when they fall.</p>
            <div className="etf-stack"><Parts title="Size compared with the fund" rows={fund.contracts.map((c) => [c.name, c.size])} /></div>
          </section>
        )}
        {looks && (
          <section className="etf-section">
            <h2>The companies inside</h2>
            <p className="dim">Figures of the companies it holds, combined by how much of the fund each one is.</p>
            <div className="etf-looks">{looks.map(([title, help, l, text]) => <div key={title} className="card"><Term help={help}>{title}</Term><b>{text}</b><small>{l.value === null ? "We have figures for too few of its companies" : `Covers ${percent(l.covered, 0)} of the fund`}</small></div>)}</div>
            <p className="dim small">Uses the fund's {date(fund.reported!)} holdings with today's company figures{screener?.priceDate && ` at ${date(screener.priceDate.slice(0, 10))} prices`}.</p>
          </section>
        )}
        <Overlap fund={fund} funds={funds} catalog={catalog} name={tools.name} />
        <Holdings fund={fund} name={tools.name} nameOf={tools.nameOf} />
      </>}
      <p className="dim small etf-foot">Holdings and assets: SEC Form N-PORT{fund.why === "trust" ? " and trust reports" : ""}. Prices, distributions and returns: Yahoo Finance{fund.priced && `, to ${date(fund.priced)}`}.</p>
    </div>
  );
}
