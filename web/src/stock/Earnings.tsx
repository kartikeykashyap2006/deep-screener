import { useMemo, useState } from "react";
import type { AnalystTrend, Candles, Company, Maybe, Value } from "../../../shared/types.ts";
import type { Report } from "../../../worker/finnhub.ts";
import type { FilingRow } from "../../../worker/sec.ts";
import { openDay } from "../../../shared/days.ts";
import { useJson } from "../data.ts";
import { date, fixed, growth, NONE, percent, short } from "../format.ts";
import { Change, Failed, Loading, Segments, Term } from "../ui.tsx";
import { nextResults, today as marketDay } from "../market/dates.ts";
import { ticks, useWidth } from "../useWidth.ts";
import { quartersOf } from "./calc.ts";
import { announcements, guessNext, reaction } from "./earningsDates.ts";
import { More, PairBars, safeUrl, Unavailable } from "./live.tsx";

const GRADES = [["strongBuy", "Strong buy", "lv-k1"], ["buy", "Buy", "lv-k2"], ["hold", "Hold", "lv-k3"], ["sell", "Sell", "lv-k4"], ["strongSell", "Strong sell", "lv-k5"]] as const;

function Next({ company, reports, filings }: { company: Company; reports?: Report[]; filings?: FilingRow[] }) {
  const today = marketDay(), due = nextResults(reports, company.results?.join(" "), today), known = due?.sure ? { ...due, epsEstimate: reports!.find((r) => r.date === due.date)?.epsEstimate ?? null } : undefined;
  const guess = useMemo(() => {
    if (known) return null;
    const own = filings && guessNext(company.results, filings, today);
    return own ? { ...own, day: openDay(own.day) } : filings || !due ? null : { day: due.date, when: due.when && `${due.when} the market ${due.when === "before" ? "opens" : "closes"}` };
  }, [known?.date, due?.date, filings, company]);
  const days = (iso: string) => { const n = Math.round((Date.parse(iso) - Date.parse(today)) / 864e5); return n < 0 ? "Expected any day" : n === 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`; };
  return (
    <section>
      <h2>Next results</h2>
      {known ? <>
        <p className="lv-big">{date(known.date)}</p>
        <p className="dim">{days(known.date)}{known.when && `, ${known.when} the market ${known.when === "before" ? "opens" : "closes"}`}. Companies can still move this date.{known.epsEstimate !== null && ` Analysts expect earnings of ${fixed(known.epsEstimate)} per share.`}</p>
      </> : guess ? <>
        <p className="lv-big">Around {date(guess.day)}</p>
        <p className="dim">{days(guess.day)}{guess.when && `, usually ${guess.when}`}. This is our estimate from when {company.name} reported a year earlier, not an announced date.</p>
      </> : <p className="notice">No date is known yet.</p>}
    </section>
  );
}

/** Expected and actual earnings per share for each quarter, on one scale. */
function Estimates({ reports }: { reports: Report[] }) {
  const [box, width] = useWidth<HTMLDivElement>(), rows = reports.filter((r) => r.epsActual !== null && r.epsEstimate !== null).slice(-8);
  if (!rows.length) return <p className="notice">No past estimates for this company.</p>;
  const values = rows.flatMap((r) => [r.epsActual!, r.epsEstimate!]), span = Math.max(...values) - Math.min(...values) || Math.abs(values[0]) || 1, low = Math.min(...values) - span * 0.12, high = Math.max(...values) + span * 0.12;
  const height = 190, w = Math.max(10, width - 62), h = height - 36, y = (v: number) => 8 + h - ((v - low) / (high - low)) * h, slot = w / rows.length;
  const name = (r: Report) => (r.quarter && r.year ? `Q${r.quarter} ${r.year}` : date(r.period ?? r.date));
  return <>
    <div className="lv-key small"><span className="lv-ring">Expected</span><span className="lv-dot lv-know">Actual</span></div>
    <div ref={box} className="plot">{width > 0 && (
      <svg width={width} height={height} role="img" aria-label="Expected and actual earnings per share. The table below has the numbers.">
        {ticks(low, high, 4).map((v) => <g key={v}><line className="grid" x1={0} x2={w} y1={y(v)} y2={y(v)} /><text x={w + 8} y={y(v) + 4}>{fixed(v)}</text></g>)}
        {rows.map((r, i) => { const x = slot * (i + 0.5); return <g key={i}><line className="lv-link" x1={x} x2={x} y1={y(r.epsEstimate!)} y2={y(r.epsActual!)} /><circle className="lv-est" cx={x} cy={y(r.epsEstimate!)} r={6} /><circle className="lv-act" cx={x} cy={y(r.epsActual!)} r={6} /><text x={x} y={height - 6} textAnchor="middle">{r.quarter && r.year ? `Q${r.quarter} '${String(r.year).slice(2)}` : (r.period ?? r.date).slice(0, 7)}</text></g>; })}
      </svg>
    )}</div>
    <div className="scroll"><table className="lv-table">
      <thead><tr><th>Quarter</th><th>Expected</th><th>Actual</th><th>Difference</th></tr></thead>
      <tbody>{[...rows].reverse().map((r, i) => { const d = r.epsActual! - r.epsEstimate!; return <tr key={i}><td>{name(r)}</td><td>{fixed(r.epsEstimate)}</td><td>{fixed(r.epsActual)}</td><td>{Math.abs(d) < 0.005 ? "As expected" : `${fixed(Math.abs(d))} ${d > 0 ? "above" : "below"}`}</td></tr>; })}</tbody>
    </table></div>
  </>;
}

function Analysts({ symbol }: { symbol: string }) {
  const { data, error, retry } = useJson<Maybe<AnalystTrend[]>>(`/api/analysts/${symbol}`, 3600_000);
  const rows = data?.available ? data.data.slice(0, 6) : [], total = (t: AnalystTrend) => GRADES.reduce((s, [k]) => s + t[k], 0);
  const month = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
  return (
    <section>
      <h2>What analysts say</h2>
      <p className="dim">These are analysts' opinions, not ours. Analysts are often optimistic, and often wrong.</p>
      {error ? <Failed error={error} retry={retry} /> : !data ? <Loading /> : !data.available ? <Unavailable reason={data.reason} /> : !rows.length ? <p className="notice">No analyst ratings for this company.</p> : <>
        <div className="lv-key small">{GRADES.map(([k, name, c]) => <span key={k} className={c}>{name} <b>{rows[0][k]}</b></span>)}</div>
        <div className="lv-trend small">{rows.map((t) => [
          <span key="m">{month(t.period)}</span>,
          <div key="b" className="lv-stack" role="img" aria-label={`${month(t.period)}: ${GRADES.map(([k, name]) => `${name} ${t[k]}`).join(", ")}`} title={GRADES.map(([k, name]) => `${name} ${t[k]}`).join(", ")}>{GRADES.map(([k, , c]) => (t[k] ? <i key={k} className={c} style={{ flex: t[k] }} /> : null))}</div>,
          <span key="n" className="dim">{total(t)} analysts</span>,
        ])}</div>
        <p className="dim small">Counts in the key are for {month(rows[0].period)}. Source: {data.source}.</p>
      </>}
    </section>
  );
}

export default function Earnings({ company }: { company: Company; price?: number }) {
  const { symbol, recent } = company, q = useMemo(() => (recent && !company.quarterly.ends.length ? quartersOf(recent) : company.quarterly), [company]), other = q !== company.quarterly, [metric, setMetric] = useState<"revenue" | "epsDiluted">("revenue"), [max, setMax] = useState(8);
  const earnings = useJson<Maybe<Report[]>>(`/api/earnings/${symbol}`, 3600_000), filed = useJson<FilingRow[] | Maybe<never>>(`/api/filings/${symbol}?cik=${company.cik}`), prices = useJson<Candles>(`/api/candles/${symbol}?interval=1d&range=5Y`);
  const filings = Array.isArray(filed.data) ? filed.data : undefined, reports = earnings.data?.available ? earnings.data.data : undefined;
  const money = (v: Value | undefined) => (v == null ? NONE : metricMoney(v, company.currency)), perShare = (v: Value | undefined) => (v == null ? NONE : `${company.currency ? "" : v < 0 ? "-$" : "$"}${fixed(company.currency ? v : Math.abs(v))}`);

  const rows = useMemo(() => {
    const out = announcements(q.ends, filings ?? []), value = (key: string, i: number) => q.rows[key]?.[i] ?? null;
    return q.labels.map((label, i) => {
      const [quarter, year] = label.split(" "), before = q.labels.indexOf(`${quarter} ${Number(year) - 1}`), was = (key: string) => (before < 0 ? null : value(key, before));
      return { label, end: q.ends[i], revenue: value("revenue", i), revenueWas: was("revenue"), eps: value("epsDiluted", i), epsWas: was("epsDiluted"), filing: out[i], move: prices.data ? reaction(out[i]?.accepted, prices.data) : null };
    });
  }, [q, filings, prices.data]);
  const eps = metric === "epsDiluted", show = eps ? perShare : money, now = (r: (typeof rows)[number]) => (eps ? r.eps : r.revenue), was = (r: (typeof rows)[number]) => (eps ? r.epsWas : r.revenueWas);
  const last = rows.slice(-8), moves = rows.flatMap((r) => (r.move ? [Math.abs(r.move.change)] : [])), newest = [...rows].reverse();
  const waiting = filed.loading || prices.loading;
  return (
    <div className="lv">
      {earnings.loading || (filed.loading && !filings) ? <Loading /> : filed.error && !reports ? <section><h2>Next results</h2><Failed error={filed.error} retry={filed.retry} /></section> : <Next company={company} reports={reports} filings={filings} />}
      <section>
        <div className="controls"><h2>Against the same quarter a year before</h2><Segments label="Figure" options={[["revenue", "Revenue"], ["epsDiluted", "Earnings per share"]] as const} value={metric} onChange={setMetric} /></div>
        {last.some((r) => now(r) !== null) ? <PairBars title={eps ? "Earnings per share by quarter" : "Revenue by quarter"} labels={last.map((r) => r.label)} axis={last.map((r) => r.label.replace(" 20", " '"))}
          series={[{ name: "A year before", className: "lv-kold", values: last.map(was) }, { name: "This quarter", className: "lv-know", values: last.map(now) }]} tick={(v) => (eps ? fixed(v) : short(v, company.currency ? "" : "$", 0))}
          readout={(i) => { const r = last[i], g = growth(now(r), was(r)); return `${r.label}: ${show(now(r))}${was(r) === null ? "" : `, ${g === null ? "" : `${percent(g, 1, true)} `}from ${show(was(r))} a year before`}`; }} />
          : <p className="notice">The company doesn't report this each quarter.</p>}
      </section>
      <section>
        <h2>Past results</h2>
        <p className="lv-words dim">{moves.length >= 4 ? <>After the last {moves.length} reports, the price moved {percent(moves.reduce((a, b) => a + b, 0) / moves.length, 1)} on average, up or down, in the <Term help="The first trading day that could react: the same day for results before the market closes at 4 pm in New York, the next one for results after that.">next session</Term>.</> : waiting ? "Working out how the price reacted…" : other ? "Its reports to the SEC give figures only once a year, so these quarters come from Yahoo Finance." : "Quarterly figures as reported to the SEC."}</p>
        <div className="scroll"><table className="lv-table">
          <thead><tr><th>Quarter</th><th>Reported</th><th>Revenue</th><th className="wide">Earnings per share</th><th>Price after</th></tr></thead>
          <tbody>{newest.slice(0, max).map((r) => (
            <tr key={r.label}>
              <td className="lv-nowrap">{r.label}<small>to {date(r.end)}</small></td>
              <td>{r.filing ? <a href={safeUrl(r.filing.url)} target="_blank" rel="noopener noreferrer">{date(r.filing.date)}</a> : NONE}</td>
              <td>{money(r.revenue)}<small><Change value={growth(r.revenue, r.revenueWas)} digits={1} /></small></td>
              <td className="wide">{perShare(r.eps)}<small><Change value={growth(r.eps, r.epsWas)} digits={1} /></small></td>
              <td><Change value={r.move?.change} digits={1} /></td>
            </tr>
          ))}</tbody>
        </table></div>
        <More left={newest.length - max} onClick={() => setMax(max + 50)} />
        <p className="dim small">Small figures show the change from the same quarter a year before.{company.currency && ` Amounts are in ${company.currency}.`} {other ? "Earnings per share are worked out from the profit and the number of shares in the latest yearly report, for one ordinary share. Source: Yahoo Finance. " : "Sources: SEC filings and Yahoo Finance prices. "}{!waiting && !filings && "Report dates aren't available right now."}{!waiting && filings && !moves.length && "This company doesn't file its results in a way that gives a date."}</p>
      </section>
      <section>
        <h2>Expected and actual earnings per share</h2>
        <p className="dim">Analysts guess each quarter's earnings beforehand. Their figures often leave out one-off costs, so they can differ from the reported ones above.</p>
        {earnings.error ? <Failed error={earnings.error} retry={earnings.retry} /> : !earnings.data ? <Loading /> : !earnings.data.available ? <Unavailable reason={earnings.data.reason} /> : <><Estimates reports={earnings.data.data} /><p className="dim small">Source: {earnings.data.source}.</p></>}
      </section>
      <Analysts symbol={symbol} />
    </div>
  );
}
const metricMoney = (v: number, currency?: string) => short(v, currency ? "" : "$");
