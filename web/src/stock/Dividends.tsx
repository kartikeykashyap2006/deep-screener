import { useMemo, useState } from "react";
import type { Company } from "../../../shared/types.ts";
import { Bars } from "../Bars.tsx";
import { date, fixed, NONE, percent } from "../format.ts";
import { Change, Empty, Failed, Loading, Segments, Term } from "../ui.tsx";
import { cellOf, multipleHistory, ratio, special, summarise, today } from "./calc.ts";
import { Lines } from "./Lines.tsx";
import { ForeignNote, helpFor, useBasics, useParam } from "./shared.tsx";

const money = (v: number) => `$${fixed(v, v < 0.1 && v > 0 ? 4 : v < 1 ? 3 : 2)}`;
const onDay = (t: number) => date(new Date(t * 1000).toISOString().slice(0, 10));
const RANGES = [["10", "10 years"], ["25", "25 years"], ["all", "All"]] as const;

export default function Dividends({ company, price }: { company: Company; price?: number }) {
  const { chart, c, known, regular, dividends: d, error, retry } = useBasics(company);
  const [range, setRange] = useParam("years", RANGES.map(([k]) => k), "25"), [all, setAll] = useState(false);
  const yields = useMemo(() => (chart?.dividends.length ? multipleHistory("dividendYield", chart.points, known, regular) : []), [chart, known, regular]);
  if (error) return <Failed error={error} retry={retry} />;
  if (!chart || !d) return <Loading what="Loading dividends…" />;
  if (!d.last) return (
    <Empty title="No dividends"><p className="dim">{company.name} hasn't paid a cash dividend since our price history begins{chart.points.length ? `, in ${new Date(chart.points[0][0] * 1000).getUTCFullYear()}` : ""}. Some companies keep their profit to grow, or buy back shares instead.</p></Empty>
  );

  const now = today(c, price, d.paid12), thisYear = new Date().getUTCFullYear(), kind = special(company), paying = d.paid12 > 0;
  const n = range === "all" ? 200 : Number(range), years = d.years.slice(-n), usual = summarise(yields, 10, null);
  const t = c.annual, payout = t.ends.map((_, i) => ratio(cellOf(t, "dividendsPaid", i), cellOf(t, "netIncome", i))), cash = t.ends.map((_, i) => ratio(cellOf(t, "dividendsPaid", i), cellOf(t, "freeCashFlow", i)));
  const from = Date.now() - n * 365.25 * 86400e3, shown = yields.filter((m) => m.time >= from && m.time >= chart.dividends[0][0] * 1000);
  const often = { 1: "Once a year", 2: "Twice a year", 4: "Every quarter", 12: "Every month" }[d.payments12] ?? (d.payments12 ? `${d.payments12} in the last 12 months` : NONE);
  const stats: [string, string, React.ReactNode][] = [
    ["Dividend yield", `${helpFor("dividendYield")} One-off specials are left out.`, paying ? percent(now.dividendYield) : "None now"],
    ["Paid over 12 months", "Regular dividends on one share over the last 12 months, without one-off specials.", <>{paying ? money(d.paid12) : NONE}{d.special12 > 0.0001 && <small className="stk-usual">plus {money(d.special12)} special</small>}</>],
    ["Share of profit", helpFor("payoutRatio"), percent(now.payout, 0)],
    ["Share of free cash flow", "How much of the cash left after running the business goes to dividends. Over 100% means it paid more than it brought in.", percent(now.fcfPayout, 0)],
    ["Raised in a row", "Calendar years in a row the dividend went up, not counting the current year.", `${d.raised} ${d.raised === 1 ? "year" : "years"}`],
    ["Paid in a row", "Calendar years in a row with a dividend, as far back as our data goes.", `${d.inARow} ${d.inARow === 1 ? "year" : "years"}`],
    ["Growth, 1 year", "Last full calendar year against the one before.", <Change value={d.growth[1]} digits={1} />],
    ["Growth a year, 5 years", helpFor("dividendCagr5"), <Change value={d.growth[5]} digits={1} />],
    ["Growth a year, 10 years", helpFor("dividendCagr10"), <Change value={d.growth[10]} digits={1} />],
    ["Latest payment", "The ex-dividend date: you had to own the share before this day to get the payment.", `${money(d.last[1])} on ${onDay(d.last[0])}`],
    ["How often", "How many payments it made in the last 12 months.", often],
  ];
  const payments = [...chart.dividends].reverse();
  return (
    <section className="stk-tab">
      <div className="controls"><h2>Dividends</h2><Segments label="Years shown" options={RANGES} value={range} onChange={setRange} /></div>
      <ForeignNote company={company} />
      {!paying && <p className="stk-note">No dividend in the last 12 months. The last one was {money(d.last[1])} on {onDay(d.last[0])}.</p>}
      <dl className="stk-stats">{stats.map(([k, help, v]) => <div key={k}><dt><Term help={help}>{k}</Term></dt><dd>{v}</dd></div>)}</dl>
      <h3>Dividends per share, by calendar year</h3>
      <Bars name="Dividends per share" labels={years.map((y) => `${y.year}${y.year === thisYear ? " so far" : ""}`)} values={years.map((y) => y.total)} format={(v) => (v === null ? NONE : money(v))} tick={(v) => fixed(v)} />
      <div className="stk-two">
        <div>
          <h3>Share of profit and cash paid out</h3>
          <Lines name="Payout by fiscal year" times={t.ends.map((e) => Date.parse(e))} series={[{ name: "of profit", values: payout }, { name: "of free cash flow", values: cash }]} format={(v) => percent(v, 0)} mark={{ at: 1, name: "100%" }} limit={2} fromZero when={(x) => t.labels[t.ends.findIndex((e) => Date.parse(e) === x)] ?? ""} tall={220}
            note={<>Above 100%, it paid out more than it earned that year. Left blank in years with a loss.{kind === "reit" && " Property trusts often go over 100% of profit, because the yearly write-down of buildings lowers profit but not cash."}</>} />
        </div>
        <div>
          <h3>Dividend yield over time</h3>
          <Lines name="Dividend yield" times={shown.map((m) => m.time)} series={[{ name: "Dividend yield", values: shown.map((m) => m.value) }]} format={(v) => percent(v)} tick={(v) => percent(v, 1)} middle={usual.median} fromZero tall={220} note={usual.median !== null && `Dashed line: ${percent(usual.median)}, the middle of the last 10 years.`} />
        </div>
      </div>
      <div className="stk-two">
        <div>
          <h3>By year</h3>
          <table className="stk-table"><thead><tr><th scope="col">Year</th><th scope="col">Per share</th><th scope="col">Change</th><th scope="col">Payments</th></tr></thead>
            <tbody>{[...years].reverse().slice(0, all ? undefined : 12).map((y) => {
              const before = d.years.find((x) => x.year === y.year - 1), open = y.year === thisYear;
              return <tr key={y.year}><th scope="row">{y.year}{open && <span className="dim"> so far</span>}</th><td>{y.payments ? money(y.total) : "None"}</td><td>{open || !before?.total ? NONE : <Change value={y.total / before.total - 1} digits={1} />}</td><td>{y.payments}</td></tr>;
            })}</tbody></table>
        </div>
        <div>
          <h3>Payments</h3>
          <table className="stk-table"><thead><tr><th scope="col">Ex-dividend date</th><th scope="col">Per share</th></tr></thead>
            <tbody>{payments.slice(0, all ? 100 : 12).map(([at, a]) => <tr key={at}><th scope="row">{onDay(at)}</th><td>{money(a)}</td></tr>)}</tbody></table>
        </div>
      </div>
      {payments.length > 12 && <button onClick={() => setAll(!all)}>{all ? "Show fewer" : "Show more years and payments"}</button>}
      <p className="dim small">Dividends from Yahoo Finance, adjusted for stock splits and including special payments. Payout uses fiscal years from SEC filings, up to {date(company.ttm.ends[0])}.</p>
    </section>
  );
}
