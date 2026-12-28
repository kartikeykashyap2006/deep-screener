// Well-known investors and what they told the SEC they own.
import { Fragment, useMemo } from "react";
import type { Holding13F, IndexEntry, Investor, InvestorEntry, InvestorMove } from "../../../shared/types.ts";
import { useJson } from "../data.ts";
import { date, percent, portion, short } from "../format.ts";
import { Link, useKept } from "../nav.tsx";
import { Moved } from "../stock/BigOwners.tsx";
import { Lines } from "../stock/Lines.tsx";
import { useParam } from "../stock/shared.tsx";
import { downloadCsv, Failed, Loading, Segments, Term } from "../ui.tsx";
import "../stock/stock.css";
import "./investors.css";

const money = (v: number) => short(v, "$", v < 1e10 ? 1 : 0);
const NOTE = "From form 13F, filed with the SEC within 45 days of each quarter's end. It covers US-listed shares only: no options, bonds, cash, shares listed abroad or bets against a company. What they own may have changed since, and nothing here is a suggestion to copy it.";

/** The two halves of the Investors pages. */
export const Views = ({ at }: { at: "investors" | "insider-buying" }) => (
  <nav className="inv-views" aria-label="Investors">{([["investors", "Big investors"], ["insider-buying", "Insider buying"]] as const).map(([to, name]) => <Link key={to} to={`/${to}`} aria-current={to === at ? "page" : undefined}>{name}</Link>)}</nav>
);

export default function Investors() {
  const { data, error, retry } = useJson<InvestorEntry[]>("/data/investors.json", 3600_000), [sort, setSort] = useParam("sort", ["known", "value", "name"], "known");
  document.title = "Investors · Deep Screener";
  const list = useMemo(() => (sort === "known" ? data ?? [] : [...(data ?? [])].sort((a, b) => (sort === "value" ? b.value - a.value : a.name.localeCompare(b.name)))), [data, sort]);
  if (error) return <Failed error={error} retry={retry} />;
  if (!data) return <Loading what="Loading investors…" />;
  if (!data.length) return <p className="notice">The investor reports haven't been downloaded yet.</p>;
  return (
    <>
      <h1>What well-known investors own</h1>
      <p className="dim inv-line">{data.length} investors, as they reported their shares on {date(data[0].quarter)}.</p>
      <Views at="investors" />
      <div className="controls"><Segments label="Order" options={[["known", "Best known"], ["value", "Largest"], ["name", "A to Z"]] as const} value={sort} onChange={setSort} /></div>
      <ul className="inv-cards">{list.map((i) => (
        <li key={i.id} className="card">
          <h2><Link to={`/investors/${i.id}`}>{i.name}</Link></h2><p className="dim small">{i.line}</p>
          <p><b>{money(i.value)}</b> <span className="dim">in {i.count.toLocaleString("en-US")} {i.count === 1 ? "holding" : "holdings"}</span></p>
          <p className="small inv-top">{i.top.map((h, n) => <Fragment key={h.symbol}>{n > 0 && " "}<span>{h.symbol} {percent(h.weight, 0)}{n < i.top.length - 1 && ","}</span></Fragment>)}</p>
        </li>
      ))}</ul>
      <p className="dim small inv-foot">{NOTE}</p>
    </>
  );
}

type Kind = "all" | InvestorMove;
const pick: Record<Kind, (h: Holding13F) => boolean> = { all: (h) => h.shares > 0, new: (h) => h.shares > 0 && !h.before, more: (h) => h.before > 0 && h.shares > h.before * 1.0005, less: (h) => h.shares > 0 && h.shares < h.before * 0.9995, gone: (h) => !h.shares };

export function InvestorPage({ id, companies }: { id: string; companies?: IndexEntry[] }) {
  const { data: i, error, retry } = useJson<Investor>(`/data/investors/${id}.json`, 3600_000), [kind, setKind] = useParam<Kind>("show", ["all", "new", "more", "less", "gone"], "all"), [max, setMax] = useKept("shown", 30);
  const known = useMemo(() => new Set((companies ?? []).flatMap((c) => [c.symbol, ...c.aliases])), [companies]);
  if (error) return <p className="notice">We don't have this investor. <Link to="/investors">See all investors</Link></p>;
  if (!i) return <Loading what="Loading holdings…" />;
  document.title = `${i.name} · Deep Screener`;
  const every = [...i.holdings, ...i.sold], count = (k: Kind) => (k === "all" ? i.count : i.counts[k]), list = every.filter(pick[kind]), cut = count(kind) > list.length;
  const kinds = (["all", "new", "more", "less", "gone"] as const).filter((k) => k === "all" || (!i.first && count(k) > 0)), words = { all: "All", new: "New", more: "Added to", less: "Cut back", gone: "Sold out" }, widest = i.holdings[0]?.weight || 1;
  const ten = i.holdings.slice(0, 10).reduce((s, h) => s + h.weight, 0), before = i.history.at(-2);
  return (
    <>
      <p className="small"><Link to="/investors">← All investors</Link></p>
      <h1>{i.name}</h1><p className="dim">{i.line}</p>
      <dl className="stk-stats">
        <div><dt><Term help="The market value of the US-listed shares it reported.">Shares reported</Term></dt><dd>{money(i.value)}</dd></div>
        <div><dt>Holdings</dt><dd>{i.count.toLocaleString("en-US")}</dd></div>
        <div><dt><Term help="How much of the total its ten largest holdings make up.">Ten largest</Term></dt><dd>{percent(ten, 0)}</dd></div>
        {before && <div><dt><Term help="From buying and selling as well as from share prices.">Value a quarter earlier</Term></dt><dd>{money(before.value)}</dd></div>}
        <div><dt>As of</dt><dd>{date(i.quarter)}</dd></div>
      </dl>
      {i.history.length > 2 && <section className="inv-part"><h2>Value of its US shares since {new Date(i.history[0].quarter).getUTCFullYear()}</h2>
        <Lines name="Value" times={i.history.map((h) => Date.parse(h.quarter))} series={[{ name: "Value", values: i.history.map((h) => h.value) }]} format={(v) => short(v, "$", 1)} tick={(v) => short(v, "$", v >= 1e9 && v < 1e10 && v % 1e9 ? 1 : 0)} when={(t) => date(new Date(t).toISOString().slice(0, 10))} fromZero /></section>}
      <section className="inv-part">
        <div className="controls"><h2>Holdings</h2>
          <button type="button" onClick={() => downloadCsv(`${i.id}-holdings.csv`, [["Ticker", "Name", "Share of total", "Value", "Shares", "Shares a quarter earlier"], ...every.map((h) => [h.symbol, h.name, h.weight, h.value, h.shares, h.before])])}>Download CSV</button></div>
        {kinds.length > 1 && <div className="controls"><Segments label="Which holdings" options={kinds.map((k) => [k, `${words[k]}${k === "all" ? "" : ` ${count(k).toLocaleString("en-US")}`}`] as const)} value={kind} onChange={(k) => { setKind(k); setMax(30); }} /></div>}
        <table className="own-table">
          <thead><tr><th scope="col">Company or fund</th><th scope="col">{kind === "gone" ? "Value before" : "Share of total"}</th><th scope="col" className="wide">Value</th><th scope="col" className="wide">Shares</th><th scope="col"><Term help="Change in the number of shares since the quarter before.">Quarter</Term></th></tr></thead>
          <tbody>{list.slice(0, max).map((h) => (
            <tr key={h.symbol}><th scope="row">{h.name === h.symbol ? <b>{h.symbol}</b> : <Link to={`/${known.has(h.symbol) ? "stock" : "etf"}/${h.symbol}`}><b>{h.symbol}</b> <span className="dim">{h.name}</span></Link>}{h.shares > 0 && <i aria-hidden="true"><i style={{ width: `${(h.weight / widest) * 100}%` }} /></i>}</th>
              <td>{h.shares ? portion(h.weight) : money(h.was)}</td><td className="wide">{money(h.value)}</td><td className="wide">{short(h.shares)}</td><td>{i.first ? "–" : h.shares ? <Moved now={h.shares} before={h.before} /> : "Sold out"}</td></tr>
          ))}</tbody>
        </table>
        {list.length > max && <button type="button" onClick={() => setMax(max + 50)}>Show {Math.min(50, list.length - max)} more</button>}
        {cut && list.length <= max && <p className="dim small">{list.length ? `The ${list.length} largest of ${count(kind).toLocaleString("en-US")} are listed.` : `All ${count(kind).toLocaleString("en-US")} are too small to be among the ${i.holdings.length} listed here.`}</p>}
      </section>
      <p className="dim small inv-foot">{NOTE}</p>
    </>
  );
}
