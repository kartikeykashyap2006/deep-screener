import { useMemo, type ReactNode } from "react";
import type { Chart, Company, Maybe, Value } from "../../shared/types.ts";
import type { Report } from "../../worker/finnhub.ts";
import { StockChart } from "./chart/StockChart.tsx";
import { useJson } from "./data.ts";
import { date, fixed, NONE, percent, short } from "./format.ts";
import { beta, ttmGrowth } from "./lines.ts";
import { Link } from "./nav.tsx";
import { nextResults, today } from "./market/dates.ts";
import { valueOf } from "./screenerData.ts";
import { today as figuresNow, type Multiple } from "./stock/calc.ts";
import { yearly } from "./stock/checks.ts";
import { Growth, Holders, Note, Peers, Record10, SmallCharts, StandOut } from "./stock/Sections.tsx";
import { AboutCompany, SalesParts } from "./stock/Parts.tsx";
import { ForeignNote, helpFor, useBasics, usualOf, useSector, useUsual } from "./stock/shared.tsx";
import { Term } from "./ui.tsx";

type Row = [name: string, help: string, value: ReactNode, context?: ReactNode];
export function Overview({ company, price }: { company: Company; price?: number }) {
  const base = `/api/chart/${company.symbol}?range=`;
  const day = useJson<Chart>(`${base}1D`).data, year = useJson<Chart>(`${base}1Y`).data?.market, five = useJson<Chart>(`${base}5Y`).data, market = useJson<Chart>("/api/chart/SPY?range=5Y").data;
  const basics = useBasics(company), { c, chart, dividends } = basics, usual = useUsual(basics), sector = useSector(company);
  // The screener's figure first, so both pages show the same one.
  const screened = sector.data && sector.row >= 0 ? valueOf(sector.data, "beta", sector.row) : null;
  const listed = useJson<Maybe<Report[]>>(`/api/earnings/${company.symbol}`, 3600_000);
  const nextDay = listed.loading ? null : nextResults(listed.data?.available ? listed.data.data : undefined, company.results?.join(" "), today());
  const owned = sector.data && sector.row >= 0 ? valueOf(sector.data, "bigShare", sector.row) : null;
  const shorted = sector.data && sector.row >= 0 ? valueOf(sector.data, "shortShare", sector.row) : null;
  const risk = useMemo(() => screened ?? (five && market ? beta(five.points, market.points) : null), [screened, five, market]);
  const table = useMemo(() => yearly(c), [c]);
  const now = useMemo(() => figuresNow(c, price, dividends?.paid12 ?? null), [c, price, dividends]);
  // The stand-out rules don't need to follow every tick, so they use a slightly rounded price.
  const step = price ? Number(price.toPrecision(4)) : undefined;
  const context = useMemo(() => ({ company: c, now: figuresNow(c, step, dividends?.paid12 ?? null), dividends, usual }), [c, step, dividends, usual]);

  const t = (k: string) => c.ttm.rows[k]?.[0] ?? null, m = day?.market;
  const change = (key: string) => { const g = ttmGrowth(c, key); return g === null ? null : <span className={g >= 0 ? "up" : "down"}> {percent(g, 1, true)}</span>; };
  const beside = (own: Value | undefined, metric: string, show: (v: Value) => string): ReactNode => {
    const typical = sector.of(metric), parts = [own != null && `10-yr median ${show(own)}`, typical !== null && `sector ${show(typical)}`].filter(Boolean);
    return parts.length ? parts.join(" · ") : null;
  };
  const times = (k: Multiple) => beside((usual[k]?.count ?? 0) >= 36 ? usual[k]!.median : null, k, (v) => fixed(v, 1)), share = (k: string, metric = k) => beside(usualOf(table.rows[k]), metric, (v) => percent(v, 1));
  const loss = (now.eps ?? t("netIncome") ?? 0) < 0;
  // Before the first yearly report there is no 12-month figure: the latest quarter, against the same one a year earlier.
  const last = c.quarterly.labels.at(-1), quarter = (k: string, show: (v: Value) => string) => {
    const row = c.quarterly.rows[k] ?? [], v = row.at(-1) ?? null, was = row.at(-5) ?? null, g = v !== null && was !== null && was > 0 ? v / was - 1 : null;
    return <>{show(v)}{g !== null && <span className={g >= 0 ? "up" : "down"}> {percent(g, 1, true)}</span>}</>;
  };
  const recent: Row[] = [["Revenue", "revenue"], ["Net income", "netIncome"], ["EPS", "epsDiluted"], ["Free cash flow", "freeCashFlow"]].map(([name, k]) =>
    [`${name} (${last})`, `The latest quarter alone. The percentage compares it with the same quarter a year earlier. ${helpFor(k === "epsDiluted" ? "eps" : k) ?? ""}`, quarter(k, (v) => (k === "epsDiluted" ? fixed(v) : short(v, "$")))]);
  // Companies that file once a year, mostly foreign ones, have no newer 12 months than their last full year.
  const span = c.quarterly.ends.length ? "TTM" : c.annual.labels.at(-1) ?? "TTM";
  const left: Row[] = [
    ["Market cap", helpFor("marketCap"), short(now.cap, "$")],
    ...(c.young ? recent : []),
    ...(c.young ? [] : [
      [`Revenue (${span})`, helpFor("revenue"), <>{short(t("revenue"), "$")}{change("revenue")}</>],
      [`Net income (${span})`, helpFor("netIncome"), <>{short(t("netIncome"), "$")}{change("netIncome")}</>],
      [`EPS (${span})`, "Earnings per share: a year of profit divided by the number of shares.", <>{fixed(now.eps)}{now.eps !== null && change("epsDiluted")}</>],
      [`Free cash flow (${span})`, helpFor("freeCashFlow"), <>{short(t("freeCashFlow"), "$")}{change("freeCashFlow")}</>],
    ] satisfies Row[]),
    ["P/E ratio", helpFor("pe"), now.pe === null && loss ? "Loss-making" : fixed(now.pe), times("pe")],
    ["Price / sales", helpFor("ps"), fixed(now.ps), times("ps")],
    ["Price / book", helpFor("pb"), fixed(now.pb), times("pb")],
    ["Operating margin", helpFor("operatingMargin"), percent(now.operatingMargin, 1), share("operatingMargin")],
    ["Return on equity", helpFor("roe"), percent(now.roe, 1), share("roe")],
    ["Debt / equity", helpFor("debtToEquity"), fixed(now.debtToEquity), beside(usualOf(table.rows.debtToEquity), "debtToEquity", (v) => fixed(v))],
  ];
  const right: Row[] = [
    ["Volume", "How many shares changed hands on the latest trading day.", m?.volume?.toLocaleString("en-US") ?? NONE],
    ["Open", "The first price of the latest trading day.", fixed(m?.open)],
    ["Previous close", "The last price of the trading day before.", fixed(day?.previousClose)],
    ["Day's range", "The lowest and highest price on the latest trading day.", m ? `${fixed(m.dayLow)} – ${fixed(m.dayHigh)}` : NONE],
    ["52-week range", "The lowest and highest price over the last year.", year ?? m ? `${fixed((year ?? m)!.yearLow)} – ${fixed((year ?? m)!.yearHigh)}` : NONE],
    ["Beta (5 years)", helpFor("beta"), fixed(risk), beside(null, "beta", (v) => fixed(v))],
    ["Dividends (12 mo)", "Regular dividends on one share over the last 12 months, and as a share of today's price.", !dividends ? NONE : dividends.paid12 ? `$${fixed(dividends.paid12)} (${percent(now.dividendYield)})` : "None", dividends?.paid12 ? beside(usual.dividendYield?.median, "dividendYield", (v) => percent(v)) : null],
    ["Latest dividend", "The most recent payment, by ex-dividend date. You had to own the share before that day to get it.", dividends?.last ? `$${fixed(dividends.last[1], dividends.last[1] < 0.1 ? 3 : 2)} on ${date(new Date(dividends.last[0] * 1000).toISOString().slice(0, 10))}` : NONE],
    ["Shares outstanding", helpFor("sharesOutstanding"), short(c.shares)],
    ["Held by big investors", helpFor("bigShare"), owned === null ? NONE : <Link to={`/stock/${company.symbol}/insiders`}>{percent(owned, 0)}</Link>, beside(null, "bigShare", (v) => percent(v, 0))],
    ["Shares sold short", helpFor("shortShare"), shorted === null ? NONE : <Link to={`/stock/${company.symbol}/insiders`}>{percent(shorted, 1)}</Link>, beside(null, "shortShare", (v) => percent(v, 1))],
    ...(nextDay ? [[nextDay.sure ? "Next results" : "Next results, estimate", nextDay.sure ? "The date listed by Finnhub. Companies can still move it. The Earnings tab says more." : "Worked out from the day the company reported a year ago, so it can be a week off. The Earnings tab says more.", <Link to={`/stock/${company.symbol}/earnings`}>{date(nextDay.date)}</Link>] as Row] : []),
    ["Financials up to", "The end of the latest period the company has reported.", company.ttm.ends[0] ? date(company.ttm.ends[0]) : NONE],
  ];
  // A company with a price but no statements shows only what is known.
  const stats = (all: Row[]) => { const rows = company.bare ? all.filter((r) => r[2] !== NONE && !/\((TTM|FY \d+)\)/.test(r[0])) : all; return rows.length ? <dl>{rows.map(([k, help, v, extra]) => <div key={k}><dt><Term help={help}>{k}</Term></dt><dd>{v}</dd>{extra && <dd className="stk-usual">{extra}</dd>}</div>)}</dl> : null; };
  return (
    <>
      <ForeignNote company={company} />
      <div className="overview">
        <section aria-label="Price chart"><StockChart symbol={company.symbol} name={company.name} /></section>
        <section className="stats stk-keys" aria-label="Key numbers">{stats(left)}{stats(right)}</section>
      </div>
      <AboutCompany company={company} revenue={t("revenue")} income={t("netIncome")} />
      <Record10 c={c} />
      <StandOut symbol={company.symbol} context={context} />
      <SalesParts c={c} />
      <SmallCharts c={c} />
      <Growth c={c} points={chart?.points} year={sector.data && sector.row >= 0 ? valueOf(sector.data, "return1Y", sector.row) : null} />
      <Peers data={sector.data} row={sector.row} />
      <Holders symbol={company.symbol} />
      <Note symbol={company.symbol} />
      {company.notes?.length ? <section className="stk-section" aria-labelledby="about-figures"><h2 id="about-figures">About these figures</h2><ul className="stk-notes">{company.notes.map((t) => <li key={t}>{t}</li>)}</ul></section> : null}
      <p className="dim small stk-section">
        Company figures come from its reports to the SEC: <Link to={`/stock/${company.symbol}/filings`}>see its filings</Link> or <a href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${company.cik}&type=10-&dateb=&owner=exclude&count=40`} target="_blank" rel="noopener noreferrer">open them on sec.gov</a>. Prices from Finnhub and Yahoo Finance. "10-yr median" is the middle of the company's own last ten years; "sector" is the middle of its sector today.
      </p>
    </>
  );
}
