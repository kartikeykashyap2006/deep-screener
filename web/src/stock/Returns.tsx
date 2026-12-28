// What $10,000 became with dividends reinvested, next to the S&P 500, and each year's gain or loss.
import { useMemo } from "react";
import type { Chart, Company, Value } from "../../../shared/types.ts";
import { Bars } from "../Bars.tsx";
import { useJson } from "../data.ts";
import { fixed, NONE, percent } from "../format.ts";
import { Change, downloadCsv, Failed, Loading, Segments, Term } from "../ui.tsx";
import { Lines } from "./Lines.tsx";
import { PriceTable } from "./PriceTable.tsx";
import { biggestFall, perYear, withDividends, yearReturns, type Month } from "./returns.ts";
import { useParam } from "./shared.tsx";
import "./stock.css";

const SPANS = [["5", "5 years"], ["10", "10 years"], ["20", "20 years"], ["max", "Max"]] as const, START = 10_000;
const month = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const dollars = (v: Value) => (v === null ? NONE : `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`);

export default function Returns({ company }: { company: Company }) { return <ReturnsOf symbol={company.symbol} name={company.name} />; }

export function ReturnsOf({ symbol, name }: { symbol: string; name: string }) {
  const [span, setSpan] = useParam("over", SPANS.map(([k]) => k), "10");
  const own = useJson<Chart>(`/api/chart/${symbol}?range=MAX`, 3600_000), index = useJson<Chart>(symbol === "SPY" ? null : "/api/chart/SPY?range=MAX", 3600_000);
  const all = useMemo(() => (own.data ? withDividends(own.data) : []), [own.data]), market = useMemo(() => (index.data ? withDividends(index.data) : []), [index.data]);
  const part = useMemo(() => (span === "max" ? all : all.slice(-(Number(span) * 12 + 1))), [all, span]);
  const beside = useMemo(() => {
    const by = new Map(market.map((m) => [month(m.time), m])), first = part.findIndex((m) => by.has(month(m.time)));
    return { first, months: part.map((m) => by.get(month(m.time)) ?? null) };
  }, [market, part]);
  const years = useMemo(() => {
    const mine = yearReturns(all), theirs = new Map(yearReturns(market).map((y) => [y.year, y]));
    return mine.map((y) => ({ ...y, index: y.whole && theirs.get(y.year)?.whole ? theirs.get(y.year)!.value : !y.whole && y === mine.at(-1) ? theirs.get(y.year)?.value ?? null : null }));
  }, [all, market]);

  if (own.error) return <Failed error={own.error} retry={own.retry} />;
  if (!own.data) return <Loading what="Loading price history…" />;
  if (part.length < 13) return <section className="stk-tab"><p className="notice">There is less than a year of price history, too little to show returns.</p><PriceTable symbol={symbol} /></section>;

  const from = part[0], to = part.at(-1)!, worth = (m: Month | null, start: Month): Value => (m ? (START * m.worth) / start.worth : null);
  // Both start with the same money: the market line begins where its own history does, worth what the shares were worth then.
  const start = beside.first >= 0 ? beside.months[beside.first] : null, level = start ? worth(part[beside.first], from)! : START, together = beside.first === 0;
  const theirs = part.map((_, i) => { const m = beside.months[i]; return m && start ? (level * m.worth) / start.worth : null; });
  const mine = part.map((m) => worth(m, from)), end = mine.at(-1)!, rival = theirs.at(-1) ?? null;
  const gain = perYear(from, to), rivalGain = together && start && beside.months.at(-1) ? perYear(start, beside.months.at(-1)!) : null, fall = biggestFall(part);
  const first = new Date(from.time).getUTCFullYear(), inside = years.filter((y) => y.year > first), whole = inside.filter((y) => y.whole), up = whole.filter((y) => y.value > 0).length;
  const best = whole.length ? whole.reduce((a, b) => (b.value > a.value ? b : a)) : null, worst = whole.length ? whole.reduce((a, b) => (b.value < a.value ? b : a)) : null;
  const met = whole.filter((y) => y.index !== null), beat = met.filter((y) => y.value > y.index!).length, bars = inside.slice(-20), rivals = inside.some((y) => y.index !== null), many = to.worth / to.price > from.worth / from.price * 1.0001;
  const stats: [string, string, React.ReactNode][] = [
    ["Average a year", "The steady yearly gain that would lead to the same result.", <Change value={gain} digits={1} />],
    ["S&P 500, a year", "The same money in SPY, a fund that follows the 500 largest US companies.", symbol === "SPY" ? null : <Change value={rivalGain} digits={1} />],
    ["Best year", "The calendar year with the biggest gain.", whole.length > 1 && best && <>{best.year} <Change value={best.value} digits={0} /></>],
    ["Worst year", "The calendar year with the smallest gain or biggest loss.", whole.length > 1 && worst && <>{worst.year} <Change value={worst.value} digits={0} /></>],
    ["Years with a gain", "Whole calendar years only.", whole.length ? `${up} of ${whole.length}` : null],
    ["Years ahead of the S&P 500", "Whole calendar years in which it did better than the index fund.", met.length ? `${beat} of ${met.length}` : null],
    ["Biggest fall", "From a month-end high to the lowest month-end after it.", fall && <Change value={fall.depth} digits={0} />],
  ];
  return (
    <section className="stk-tab">
      <div className="controls"><h2>What {dollars(START)} became</h2></div>
      <div className="controls"><Segments label="Years shown" options={SPANS} value={span} onChange={setSpan} /></div>
      <p className="stk-lead">
        {dollars(START)} put into {name} at the end of {month(from.time)} is worth <b>{dollars(end)}</b> today{many && ", with dividends reinvested"}.
        {rival !== null && together && <> The same money in the S&P 500 became <b>{dollars(rival)}</b>.</>}
      </p>
      <Lines name={`Value of ${dollars(START)}`} times={part.map((m) => m.time)} format={dollars} tick={(v) => (v >= 1e6 ? `$${fixed(v / 1e6, v < 1e7 ? 1 : 0)}M` : v >= 1000 ? `$${fixed(v / 1000, 0)}K` : `$${v}`)}
        series={[{ name: symbol, values: mine }, ...(rival !== null ? [{ name: "S&P 500", values: theirs }] : [])]} fromZero
        note={rival !== null && !together ? `The S&P 500 line begins in ${month(part[beside.first].time)}, where the fund's history does, at the same value.` : undefined} />
      <dl className="stk-stats">{stats.filter(([, , v]) => v !== null && v !== false).map(([k, help, v]) => <div key={k}><dt><Term help={help}>{k}</Term></dt><dd>{v}</dd></div>)}</dl>
      {fall && <p className="dim small">The biggest fall ran from {month(fall.from)} to {month(fall.low)}. {fall.back ? `It was made good by ${month(fall.back)}.` : "It has not been made good yet."}</p>}

      {bars.length > 1 && <>
        <h3>Gain or loss by calendar year</h3>
        <Bars name={symbol} labels={bars.map((y) => (y.whole ? String(y.year) : `${y.year} so far`))} values={bars.map((y) => y.value)} format={(v) => percent(v, 1, true)} tick={(v) => percent(v, 0)}
          also={rivals ? { name: "S&P 500", values: bars.map((y) => y.index) } : undefined} />
        <details className="stk-more"><summary>Show as a table</summary>
          <div className="scroll" tabIndex={0} role="region" aria-label="Return by year"><table className="stk-table">
            <thead><tr><th scope="col">Year</th><th scope="col">{symbol}</th>{rivals && <><th scope="col">S&P 500</th><th scope="col">Difference</th></>}</tr></thead>
            <tbody>{[...inside].reverse().map((y) => <tr key={y.year}><th scope="row">{y.year}{!y.whole && " so far"}</th><td><Change value={y.value} digits={1} /></td>{rivals && <><td><Change value={y.index} digits={1} /></td><td>{y.index === null ? NONE : `${fixed((y.value - y.index) * 100, 1)} points`}</td></>}</tr>)}</tbody>
          </table></div>
        </details>
      </>}
      <button type="button" onClick={() => downloadCsv(`${symbol}-monthly.csv`, [["Month end", "Price", `Value of ${START} with dividends`], ...part.map((m, i) => [new Date(m.time).toISOString().slice(0, 10), Number(m.price.toFixed(4)), Math.round(mine[i]!)])])}>Download these months as CSV</button>
      <p className="dim small">Month-end prices from Yahoo Finance, adjusted for splits. Each dividend buys more shares at that month's closing price. Taxes, fees and most spin-offs are not counted. The past doesn't show what comes next.</p>
      <PriceTable symbol={symbol} />
    </section>
  );
}
