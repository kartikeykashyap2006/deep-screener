import { useMemo } from "react";
import type { Company, Value } from "../../../shared/types.ts";
import { fixed, NONE, percent } from "../format.ts";
import { Failed, Loading, Segments, Term } from "../ui.tsx";
import { figureAt, median, multipleHistory, special, summarise, today, type Moment, type Multiple } from "./calc.ts";
import { Lines } from "./Lines.tsx";
import { CountingOn } from "./PriceCounts.tsx";
import { ForeignNote, helpFor, useBasics, useParam, useSector } from "./shared.tsx";

const KINDS: readonly (readonly [Multiple, string])[] = [["pe", "P/E"], ["ps", "P/S"], ["pfcf", "P/FCF"], ["pb", "P/B"], ["evEbitda", "EV/EBITDA"], ["dividendYield", "Dividend yield"]];
const RANGES = [["5", "5 years"], ["10", "10 years"], ["max", "Max"]] as const;
// What sits under the price in each ratio, per share.
const BASE: Record<Multiple, [string, string]> = {
  pe: ["epsDiluted", "Earnings per share"], ps: ["revenue", "Revenue per share"], pfcf: ["freeCashFlow", "Free cash flow per share"],
  pb: ["equity", "Book value per share"], evEbitda: ["ebitda", "EBITDA per share"], dividendYield: ["paid", "Dividends per share"],
};
const BLANK: Record<Multiple, string> = {
  pe: "earnings were zero or negative, or not reported", ps: "sales or the share count weren't reported", pfcf: "free cash flow was zero or negative, or not reported",
  pb: "equity was zero or negative, or not reported", evEbitda: "EBITDA was zero or negative, or debt wasn't reported", dividendYield: "no dividend was paid",
};

export default function Valuation({ company, price }: { company: Company; price?: number }) {
  const [kind, setKind] = useParam("ratio", KINDS.map(([k]) => k), "pe"), [range, setRange] = useParam("years", RANGES.map(([k]) => k), "10");
  const basics = useBasics(company), { chart, known, regular, c, dividends, estimated, error, retry } = basics, sector = useSector(company);
  const name = KINDS.find(([k]) => k === kind)![1], share = kind === "dividendYield", show = (v: Value) => (share ? percent(v, 2) : fixed(v, 1));

  const history = useMemo(() => (chart ? multipleHistory(kind, chart.points, known, regular) : []), [chart, known, regular, kind]);
  // Today's figure is worked out the same way as on the Overview and in the screener.
  const live = price ? today(c, price, dividends?.paid12 ?? null)[kind] : history.at(-1)?.value ?? null;
  // The chart's newest month is this one, so it ends on the same figure as the sentence above it.
  const past = useMemo(() => (price && live !== null && !c.mixedShares && history.length ? [...history.slice(0, -1), { ...history.at(-1)!, value: live }] : history), [history, live, price, c]);
  const drawn = useMemo(() => {
    const years = range === "max" ? 200 : Number(range), from = Date.now() - years * 365.25 * 86400e3, first = past.findIndex((m) => m.value !== null);
    const part = first < 0 ? [] : past.slice(first).filter((m) => m.time >= from), base = BASE[kind][0];
    const each = part.map((m) => {
      if (base === "paid") return m.value === null ? null : m.value * m.price;
      const v = figureAt(known, base, m.time), shares = base === "epsDiluted" ? 1 : figureAt(known, "sharesDiluted", m.time);
      return v === null || shares === null ? null : v / shares;
    });
    return { part, each, years };
  }, [past, range, kind, known]);
  const usual = useMemo(() => summarise(past, drawn.years, live), [past, drawn, live]);

  if (error) return <Failed error={error} retry={retry} />;
  if (!chart) return <Loading what="Loading price history…" />;
  const { part, each } = drawn, times = part.map((m) => m.time), lender = special(company);
  const length = range === "max" || usual.years < Number(range) - 0.5 ? `the ${Math.max(1, Math.round(usual.years))} years we have` : `the last ${range} years`;
  // Past years count one class of shares only and today's value counts them all.
  const uneven = !!c.mixedShares && kind !== "pe" && !share, more = usual.below ?? 0, typical = sector.of(kind === "dividendYield" ? "dividendYield" : kind);
  // One month of tiny earnings can send a ratio into the hundreds and flatten everything else.
  const limit = usual.high ? Math.max(usual.high * 3, (live ?? 0) * 1.1) : Infinity;
  return (
    <section className="stk-tab">
      <div className="controls"><h2>Valuation over time</h2></div>
      <div className="controls">
        <Segments label="Ratio" options={KINDS} value={kind} onChange={setKind} />
        <Segments label="Years shown" options={RANGES} value={range} onChange={setRange} />
      </div>
      <ForeignNote company={company} />
      {usual.count < 2 ? (company.adrRatio === null && kind !== "dividendYield" ? null : 
        <p className="notice">There isn't enough history to show {name} over time: {kind === "dividendYield" ? "no dividends in the years we have" : c.annual.rows.sharesDiluted.every((v) => v === null) ? `${company.name} doesn't report a share count that covers all its share classes` : chart.points.length < 15 ? `we have only ${chart.points.length} months of prices so far` : BLANK[kind]}.{live !== null && ` Today it is ${show(live)}.`}</p>)
      : (
        <>
          <p className="stk-lead">
            {uneven ? <>{name} is <b>{show(live)}</b> today, but it can't be compared with the past: {company.name}'s older reports count only some of its shares.</> : live === null ? <>There is no {name} today, because {c.merged && kind !== "pe" && !share ? "it has just merged and its reports don't show the combined company yet" : (kind === "pfcf" && company.sector === "Financials" && (c.ttm.rows.freeCashFlow?.[0] ?? 0) > 0) ? "its cash flow includes money that belongs to its clients" : BLANK[kind]}.</> : <><Term help={helpFor(kind)}>{name}</Term> of <b>{show(live)}</b> is {more >= 0.5 ? <>lower than <b>{percent(more, 0)}</b></> : <>higher than <b>{percent(1 - more, 0)}</b></>} of {length}.</>}
          </p>
          <p className="dim small">Usually {show(usual.low)} to {show(usual.high)}, with {show(usual.median)} in the middle.{typical !== null && <> Middle of the {sector.sector} sector today: {show(typical)}.</>}</p>
          <Lines name={name} times={times} series={[{ name, values: part.map((m) => m.value) }]} format={show} tick={(v) => (share ? percent(v, 1) : fixed(v, v < 10 ? 1 : 0))} band={[usual.low, usual.high]} middle={usual.median} limit={limit}
            note={<><span className="stk-key"><i className="stk-swatch stk-dash" /> Middle value</span><span className="stk-key"><i className="stk-swatch stk-band" /> Middle half of all months</span>
              {usual.blank > 0 && ` Blank for ${usual.blank} ${usual.blank === 1 ? "month" : "months"} when ${BLANK[kind]}.`}</>} />
          <h3>What moved it: the price, or {BASE[kind][1].toLowerCase()}?</h3>
          <div className="stk-two">
            <Lines name="Share price" times={times} series={[{ name: "Share price", values: part.map((m) => m.price) }]} format={(v) => `$${fixed(v)}`} tick={(v) => fixed(v, v < 10 ? 1 : 0)} tall={180} fromZero />
            <Lines name={BASE[kind][1]} times={times} series={[{ name: `${BASE[kind][1]}, 12 months`.replace("Book value per share, 12 months", "Book value per share"), values: each }]} format={(v) => (v === null ? NONE : `${v < 0 ? "-" : ""}$${fixed(Math.abs(v))}`)} tick={(v) => fixed(v, Math.abs(v) < 10 ? 1 : 0)} tall={180} fromZero />
          </div>
          <Years part={part} name={name} show={show} />
        </>
      )}
      <CountingOn company={company} c={c} price={price} />
      <p className="dim small">
        Month-end prices from Yahoo Finance, adjusted for splits, against figures from SEC filings. Each figure counts from about 45 days after a quarter ends, or 75 days after a fiscal year, when it was likely to be public. Later corrections are included.
        {estimated && " This company doesn't report one share count for all its classes, so past counts are estimated from the dividends it paid."}
        {(lender === "bank" || lender === "insurer") && " For banks and insurers, P/E and P/B say more than ratios based on cash flow or EBITDA."}
      </p>
    </section>
  );
}

function Years({ part, name, show }: { part: Moment[]; name: string; show: (v: Value) => string }) {
  const rows = useMemo(() => {
    const years = new Map<number, Moment[]>();
    for (const m of part) { const y = new Date(m.time).getUTCFullYear(); years.set(y, [...(years.get(y) ?? []), m]); }
    return [...years].reverse().map(([year, m]) => { const v = m.map((x) => x.value).filter((x) => x !== null); return { year, price: m.at(-1)!.price, low: v.length ? Math.min(...v) : null, mid: median(v), high: v.length ? Math.max(...v) : null }; });
  }, [part]);
  return (
    <details className="stk-more">
      <summary>Show as a table</summary>
      <div className="scroll" tabIndex={0} role="region" aria-label={`${name} by year`}>
        <table className="stk-table"><thead><tr><th scope="col">Year</th><th scope="col">Lowest</th><th scope="col">Middle</th><th scope="col">Highest</th><th scope="col">Last price</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.year}><th scope="row">{r.year}</th><td>{show(r.low)}</td><td>{show(r.mid)}</td><td>{show(r.high)}</td><td>${fixed(r.price)}</td></tr>)}</tbody></table>
      </div>
    </details>
  );
}
