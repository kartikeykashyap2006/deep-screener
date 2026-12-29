// The parts of the Overview below the chart. Each depends on the company, not the live price, unless it says so.
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { METRIC, type MetricKind } from "../../../shared/metrics.ts";
import type { Company, ScreenerData, Value } from "../../../shared/types.ts";
import { Bars } from "../Bars.tsx";
import { useJson } from "../data.ts";
import { date, fixed, NONE, percent, portion, short } from "../format.ts";
import { Link } from "../nav.tsx";
import { valueOf } from "../screenerData.ts";
import { getUser, saveUser } from "../store.ts";
import { Change, Segments, show, Term } from "../ui.tsx";
import { cellOf, median, priceGrowth, yearlyGrowth, yearsBefore, type Points } from "./calc.ts";
import { standouts, yearly, type Context, type Fact } from "./checks.ts";
import { helpFor } from "./shared.tsx";

const RECORD: [string, string, MetricKind, string][] = [
  ["revenue", "Revenue", "money", "Sales in each fiscal year."], ["epsDiluted", "EPS", "price", "Earnings per share: profit divided by the number of shares."],
  ["freeCashFlow", "Free cash flow", "money", helpFor("freeCashFlow")], ["roe", "Return on equity", "percent", helpFor("roe")],
  ["operatingMargin", "Operating margin", "percent", helpFor("operatingMargin")], ["totalDebt", "Debt", "money", helpFor("totalDebt")],
  ["sharesDiluted", "Share count", "volume", "How many shares the profit is split between. Falling means each share owns more of the company."],
];

/** Ten squares per figure: did it go up or down that year? */
export const Record10 = memo(function Record10({ c }: { c: Company }) {
  const t = useMemo(() => yearly(c), [c]), [at, setAt] = useState<[string, number] | null>(null);
  const cells = t.ends.map((_, i) => i).slice(-10);
  if (t.ends.length < 3) return null;
  const move = (key: string, i: number) => { const j = yearsBefore(t, i, 1), a = j < 0 ? null : cellOf(t, key, j), b = cellOf(t, key, i); return { a, b, step: a === null || b === null ? null : Math.sign(b - a) }; };
  const words = (key: string, kind: MetricKind, i: number) => {
    const { a, b, step } = move(key, i);
    if (b === null) return `${t.labels[i]}: not reported`;
    const by = step === null ? "" : kind === "percent" ? `, ${b >= a! ? "+" : "-"}${fixed(Math.abs(b - a!) * 100, 1)} points` : a! > 0 ? `, ${percent(b / a! - 1, 1, true)}` : step > 0 ? ", up from below zero" : ", down";
    return `${t.labels[i]}: ${show(b, kind)}${by}`;
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key], all = [...e.currentTarget.querySelectorAll("button")], next = all[all.indexOf(e.target as HTMLButtonElement) + (step ?? 0)];
    if (step && next) { e.preventDefault(); next.focus(); }
  };
  return (
    <section className="stk-section">
      <h2>{cells.length}-year record</h2>
      <p className="dim small">Each square is one fiscal year against the one before: <span className="stk-cell up" aria-hidden="true">▲</span> up, <span className="stk-cell fell" aria-hidden="true">▼</span> down. Select a square for its figure. For debt and share count, down is often the better direction.</p>
      <div className="stk-record">
        {RECORD.filter(([key]) => cells.some((i) => cellOf(t, key, i) !== null)).map(([key, name, kind, help]) => {
          const steps = cells.map((i) => move(key, i).step).filter((s) => s !== null), up = steps.filter((s) => s > 0).length, mine = at?.[0] === key ? at[1] : null;
          return (
            <div key={key} className="stk-row" onPointerLeave={() => setAt(null)}>
              <span className="stk-name"><Term help={help}>{name}</Term></span>
              <div className="stk-cells" role="group" aria-label={`${name} by year`} onKeyDown={keys}>
                {cells.map((i, n) => {
                  const { step } = move(key, i);
                  return <button key={i} type="button" tabIndex={n === cells.length - 1 ? 0 : -1} aria-label={words(key, kind, i)} aria-pressed={mine === i} onClick={() => setAt([key, i])} onFocus={() => setAt([key, i])} onBlur={() => setAt(null)} onPointerEnter={(e) => { if (e.pointerType === "mouse") setAt([key, i]); }}>
                    <span className={`stk-cell ${step === null ? "gap" : step > 0 ? "up" : step < 0 ? "fell" : "flat"}`}>{step === null ? "" : step > 0 ? "▲" : step < 0 ? "▼" : "="}</span>
                  </button>;
                })}
              </div>
              <span className="stk-read" aria-live="polite">{mine === null ? <span className="dim">{steps.length ? `Up in ${up} of ${steps.length} years` : NONE}</span> : words(key, kind, mine)}</span>
            </div>
          );
        })}
        <div className="stk-row stk-years" aria-hidden="true"><span className="stk-name" /><div className="stk-cells">{cells.map((i) => <span key={i}>{t.labels[i].replace(/^FY 20/, "'")}</span>)}</div><span className="stk-read" /></div>
      </div>
    </section>
  );
});

export const StandOut = memo(function StandOut({ symbol, context }: { symbol: string; context: Omit<Context, "sector"> }) {
  const { good, careful } = standouts(context);
  if (!good.length && !careful.length) return null;
  const list = (title: string, facts: Fact[], mark: string, empty: string) => (
    <div className="card"><h3>{title}</h3>
      {facts.length ? <ul className="stk-facts">{facts.map((f) => <li key={f.title}><span className="stk-mark" aria-hidden="true">{mark}</span><Link to={`/stock/${symbol}/${f.tab}`}><b>{f.title}</b><span>{f.detail}</span></Link></li>)}</ul> : <p className="dim">{empty}</p>}
    </div>
  );
  return (
    <section className="stk-section">
      <h2>What stands out</h2>
      <p className="dim small">Picked by fixed rules from the company's own figures. Facts to look into, not advice.</p>
      <div className="stk-two">{list("Strengths in the numbers", good, "+", "No rule for strengths was met.")}{list("Worth a closer look", careful, "!", "No rule for cautions was met.")}</div>
    </section>
  );
});

const SMALL: [string, string, string, MetricKind][] = [["revenue", "Revenue", "income", "money"], ["netIncome", "Net income", "income", "money"], ["freeCashFlow", "Free cash flow", "cash", "money"], ["sharesDiluted", "Share count", "income", "volume"]];
export const SmallCharts = memo(function SmallCharts({ c }: { c: Company }) {
  const t = c.young ? c.quarterly : c.annual, labels = t.labels.slice(-20), unit = c.young ? "quarter" : "year";
  if (!labels.length) return null;
  return (
    <section className="stk-section">
      <h2>{labels.length} {unit}{labels.length === 1 ? "" : "s"} at a glance</h2>
      <div className="stk-four">{SMALL.filter(([key]) => t.rows[key]?.some((v) => v !== null)).map(([key, name, tab, kind]) => <div key={key}><h3><Link to={`/stock/${c.symbol}/${tab}`}>{name}</Link></h3>
        <Bars small name={name} labels={labels} values={(t.rows[key] ?? t.ends.map(() => null)).slice(-20)} format={(v) => show(v, kind)} tick={(v) => short(v, kind === "money" ? "$" : "", 0)} /></div>)}</div>
    </section>
  );
});

export const Growth = memo(function Growth({ c, points, year = null }: { c: Company; points?: Points; year?: Value }) {
  const t = c.annual, spans = [1, 3, 5, 10, 15], rows = spans.map((n) => [n, ...["revenue", "epsDiluted", "freeCashFlow"].map((k) => yearlyGrowth(t, k, n)), n === 1 && year !== null ? year : points ? priceGrowth(points, n) : null] as const);
  if (rows.every((r) => r.slice(1).every((v) => v === null))) return null;
  return (
    <section className="stk-section">
      <h2>Growth a year</h2>
      <div className="scroll"><table className="stk-table"><thead><tr><th scope="col">Over</th><th scope="col">Revenue</th><th scope="col">EPS</th><th scope="col">Free cash flow</th><th scope="col">Share price</th></tr></thead>
        <tbody>{rows.map(([n, ...v]) => <tr key={n}><th scope="row">{n} {n === 1 ? "year" : "years"}</th>{v.map((x, i) => <td key={i}><Change value={x} digits={1} /></td>)}</tr>)}</tbody></table></div>
      <p className="dim small">Average yearly change, up to {t.labels.at(-1)}. Share price runs to the latest month, without dividends. Blank when a figure was zero or negative at either end, or the history is too short.</p>
    </section>
  );
});

const PEER = ["marketCap", "pe", "ps", "revenueCagr5", "operatingMargin", "roe", "dividendYield", "return1Y"];
/** The nearest companies in size from the same industry, or the same sector when the industry is tiny. */
function nearest(data: ScreenerData, row: number, count = 6): { rows: number[]; from: string } {
  const cap = valueOf(data, "marketCap", row);
  if (cap === null || cap <= 0) return { rows: [], from: "" };
  const pick = (list: string[]) => list.flatMap((v, i) => { const other = valueOf(data, "marketCap", i); return i !== row && v === list[row] && other !== null && other > 0 ? [{ i, far: Math.abs(Math.log(other / cap)) }] : []; }).sort((a, b) => a.far - b.far).slice(0, count).map((x) => x.i);
  const same = pick(data.industry);
  return same.length >= 3 ? { rows: same, from: data.industry[row] } : { rows: pick(data.sector), from: `${data.sector[row]} sector` };
}
export const Peers = memo(function Peers({ data, row }: { data?: ScreenerData; row: number }) {
  const found = useMemo(() => (data && row >= 0 ? nearest(data, row) : null), [data, row]);
  if (!data || !found?.rows.length) return null;
  const all = [row, ...found.rows].sort((a, b) => (valueOf(data, "marketCap", b) ?? 0) - (valueOf(data, "marketCap", a) ?? 0));
  const compare = [row, ...found.rows.slice(0, 3)].map((i) => data.symbol[i]).join(",");
  return (
    <section className="stk-section">
      <div className="controls"><h2>Similar companies</h2><Link className="stk-button" to={`/compare?s=${compare}`}>Compare the closest</Link></div>
      <p className="dim small">Nearest in size: {found.from}. Prices from {date(data.priceDate)}.</p>
      <div className="scroll" tabIndex={0} role="region" aria-label="Similar companies table"><table className="stk-table stk-peers">
        <thead><tr><th scope="col">Company</th>{PEER.map((k) => <th key={k} scope="col"><span title={METRIC[k]?.help}>{METRIC[k]?.short ?? k}</span></th>)}</tr></thead>
        <tbody>
          {all.map((i) => <tr key={i} className={i === row ? "me" : undefined}><th scope="row">{i === row ? <b>{data.symbol[i]}</b> : <Link to={`/stock/${data.symbol[i]}`}><b>{data.symbol[i]}</b></Link>}<small>{data.name[i]}</small></th>{PEER.map((k) => <td key={k}>{show(valueOf(data, k, i), METRIC[k]?.kind ?? "ratio")}</td>)}</tr>)}
          <tr className="mid"><th scope="row">Median<small>of the {found.rows.length} others</small></th>{PEER.map((k) => <td key={k}>{show(median(found.rows.map((i) => valueOf(data, k, i))), METRIC[k]?.kind ?? "ratio")}</td>)}</tr>
        </tbody>
      </table></div>
    </section>
  );
});

export const Holders = memo(function Holders({ symbol }: { symbol: string }) {
  const { data } = useJson<Record<string, [fund: string, percent: number, dollars?: number][]>>("/data/etfs-by-stock.json", 3600_000);
  const [by, setBy] = useState<"money" | "share">("money"), [all, setAll] = useState(false);
  const list = [...(data?.[symbol] ?? [])].sort((a, b) => (by === "money" ? (b[2] ?? 0) - (a[2] ?? 0) : 0) || b[1] - a[1]);
  if (!list.length) return null;
  return (
    <section className="stk-section">
      <h2>ETFs that hold it</h2>
      <p className="dim small">{by === "money" ? `Funds with the most money in ${symbol}` : `Funds with the largest share of their money in ${symbol}`}, from their latest public reports. The percentage is {symbol}'s share of the fund.</p>
      <Segments label="Order funds by" value={by} options={[["money", "Most money"], ["share", "Largest share"]]} onChange={setBy} />
      <ul className="stk-funds">{list.slice(0, all ? 60 : 12).map((h) => <li key={h[0]}><Link to={`/etf/${h[0]}`}><b>{h[0]}</b> <span className="dim">{portion(h[1] / 100)}</span></Link></li>)}</ul>
      {list.length > 12 && <button onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${Math.min(60, list.length)}${list.length > 60 ? ` of ${list.length}` : ""}`}</button>}
    </section>
  );
});

export const Note = memo(function Note({ symbol }: { symbol: string }) {
  const [text, setText] = useState(() => getUser().notes[symbol] ?? ""), [saved, setSaved] = useState(true), latest = useRef(text), timer = useRef(0);
  const save = () => {
    clearTimeout(timer.current);
    if ((getUser().notes[symbol] ?? "") !== latest.current) saveUser((d) => { const { [symbol]: _, ...rest } = d.notes; return { notes: latest.current.trim() ? { ...rest, [symbol]: latest.current } : rest }; });
    setSaved(true);
  };
  // Leaving the page mustn't lose the last words typed.
  useEffect(() => () => save(), []);
  return (
    <section className="stk-section">
      <h2><label htmlFor="stk-note">My note on {symbol}</label></h2>
      <textarea id="stk-note" className="stk-text" rows={3} maxLength={5000} value={text} placeholder="Why it interests you, what to check next…" onBlur={save}
        onChange={(e) => { setText(e.target.value); latest.current = e.target.value; setSaved(false); clearTimeout(timer.current); timer.current = window.setTimeout(save, 800); }} />
      <p className="dim small" role="status">{saved ? (text ? "Saved" : "Only you can see this.") : "Saving…"}</p>
    </section>
  );
});
