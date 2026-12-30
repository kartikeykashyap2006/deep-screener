import { BigOwners } from "./BigOwners.tsx";
import { ShortSales } from "./ShortSales.tsx";
import { useEffect, useMemo, useState } from "react";
import type { Company, Maybe } from "../../../shared/types.ts";
import type { Insiders as Answer, Trade } from "../../../worker/sec.ts";
import { getJson } from "../data.ts";
import { date, fixed, NONE, short } from "../format.ts";
import { Link } from "../nav.tsx";
import { Failed, Loading, Term } from "../ui.tsx";
import { More, PairBars, safeUrl, Unavailable } from "./live.tsx";

/** The server reads a few filings at a time, so ask again until it has a full year. */
function useInsiders(url: string) {
  const [state, set] = useState<{ data?: Answer; reason?: string; error?: string; done?: boolean }>({}), [tries, again] = useState(0);
  useEffect(() => {
    let live = true;
    void (async () => {
      let read = -1;
      try {
        while (live) {
          const data = await getJson<Answer | Maybe<never>>(url);
          if (!live) return;
          if ("available" in data) { set({ reason: data.available ? "" : data.reason }); return; }
          const done = data.complete || data.read <= read;
          set({ data, done });
          if (done) return;
          read = data.read;
        }
      } catch (e) { if (live) set((s) => ({ ...s, done: true, error: (e as Error).message })); }
    })();
    return () => { live = false; };
  }, [url, tries]);
  return { ...state, retry: () => { set({}); again((n) => n + 1); } };
}
const KIND: Record<Trade["kind"], [string, string]> = {
  Buy: ["Bought", "Bought shares on the open market with their own money."], Sell: ["Sold", "Sold shares on the open market."],
  Award: ["Received as pay", "Shares or share rights given by the company as part of pay."], Exercise: ["Used options", "Turned options or share rights into shares."],
  Tax: ["Given up for tax", "Shares the company kept to pay tax on share pay."], Gift: ["Gift", "Shares given away or received as a gift."], Other: ["Other", "Something else, explained in the filing."],
};
const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);
const monthOf = (iso: string) => new Date(`${iso.slice(0, 7)}-15T00:00:00Z`);

export default function Insiders({ company }: { company: Company; price?: number }) {
  return (
    <>
      <div className="lv"><BigOwners company={company} />{company.shorts && <ShortSales company={company} />}</div>
      <Trades company={company} />
      <Yearly company={company} />
    </>
  );
}

/** A year at a time, as far back as the reports go. The rest of the page only covers the last twelve months. */
function Yearly({ company }: { company: Company }) {
  const y = company.insiderYears;
  if (!y || y.bought.length < 3 || !(Math.max(...y.bought) + Math.max(...y.sold))) return null;
  const names = y.bought.map((_, i) => String(y.first + i)), money = (v: number) => short(v, "$"), some = (n: number) => (n ? people(n) : "nobody"), last = y.bought.length - 1;
  return (
    <div className="lv"><section>
      <h2>Trades by leaders and directors since {y.first}</h2>
      <PairBars apart title="Shares bought and sold by leaders and directors each year" labels={names} axis={names} series={[{ name: "Bought", className: "lv-ka", values: y.bought }, { name: "Sold", className: "lv-kb", values: y.sold }]} tick={(v) => short(v, "$", 0)}
        readout={(i) => `${names[i]}${i === last ? " so far" : ""}: ${some(y.buyers[i])} bought ${money(y.bought[i])}, ${some(y.sellers[i])} sold ${money(y.sold[i])}`} />
      <p className="dim small">Open-market trades only, without funds and owners of more than 10%. See <Link to="/insider-buying">insider buying at all companies</Link>.</p>
    </section></div>
  );
}

function Trades({ company }: { company: Company }) {
  const { data, reason, error, done, retry } = useInsiders(`/api/insiders/${company.symbol}?cik=${company.cik}`);
  const [all, setAll] = useState(false), [max, setMax] = useState(50);
  const view = useMemo(() => {
    if (!data) return null;
    const recent = data.trades.filter((t) => t.date >= data.since), side = (kind: Trade["kind"]) => {
      const rows = recent.filter((t) => t.kind === kind);
      return { rows, people: new Set(rows.map((t) => t.name)).size, value: rows.reduce((s, t) => s + (t.value ?? 0), 0), planned: rows.filter((t) => t.planned).length };
    };
    const months: string[] = [], end = new Date();
    for (let i = 11; i >= 0; i--) months.push(new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - i, 15)).toISOString().slice(0, 7));
    const total = (kind: Trade["kind"]) => months.map((m) => recent.reduce((s, t) => s + (t.kind === kind && t.date.startsWith(m) ? t.value ?? 0 : 0), 0));
    return { buys: side("Buy"), sells: side("Sell"), months, bought: total("Buy"), sold: total("Sell") };
  }, [data]);
  if (reason !== undefined) return <Unavailable reason={reason} />;
  if (error && !data) return <Failed error={error} retry={retry} />;
  if (!data || !view) return <Loading what="Reading insider filings from the SEC. The first time takes a few seconds…" />;

  const { buys, sells, months, bought, sold } = view, money = (v: number | null) => short(v, "$");
  const period = data.complete ? "In the last 12 months" : `Since ${date(data.since)}`;
  const words = !buys.rows.length && !sells.rows.length ? `${period}, no insider bought or sold shares on the open market.`
    : `${period}, ${buys.rows.length ? `${people(buys.people)} bought shares${buys.value ? ` worth ${money(buys.value)}` : ""}` : "nobody bought shares"} and ${sells.rows.length ? `${people(sells.people)} sold shares${sells.value ? ` worth ${money(sells.value)}` : ""}` : "nobody sold any"} on the open market.`;
  const list = data.trades.filter((t) => all || t.kind === "Buy" || t.kind === "Sell"), hidden = data.trades.length - data.trades.filter((t) => t.kind === "Buy" || t.kind === "Sell").length;
  const names = months.map((m) => monthOf(m).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }));
  return (
    <div className="lv">
      <section>
        <h2>Insider trades</h2>
        <p className="lv-words">{words} {sells.planned > 0 && <>{sells.planned === sells.rows.length ? "All" : `${sells.planned} of ${sells.rows.length}`} of the sales followed a <Term help="A plan set up in advance that sells shares on fixed dates or prices (rule 10b5-1). The person can't time these sales with news.">trading plan</Term>.</>}</p>
        {!done && <p className="dim small" role="status">Reading older filings: {data.read} of {data.total} so far…</p>}
        {done && !data.complete && <p className="dim small">Some filings couldn't be read, so this may be incomplete. <button type="button" onClick={retry}>Try again</button></p>}
        {(buys.value > 0 || sells.value > 0) && <PairBars apart title="Shares bought and sold by insiders each month" labels={names} axis={months.map((m) => monthOf(m).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }))}
          series={[{ name: "Bought", className: "lv-ka", values: bought }, { name: "Sold", className: "lv-kb", values: sold }]} tick={(v) => short(v, "$", 0)} readout={(i) => `${names[i]}: bought ${money(bought[i])}, sold ${money(sold[i])}`} />}
        <p className="dim small">Insiders are the company's leaders, directors and owners of more than 10%. People sell for many reasons, such as tax or a house, so a sale says little by itself.</p>
      </section>
      <section>
        <div className="controls"><h2>{all ? "All reported changes" : "Open-market trades"}</h2>{hidden > 0 && <label className="check"><input type="checkbox" checked={all} onChange={(e) => { setAll(e.target.checked); setMax(50); }} /> Show all, including share pay and gifts ({hidden})</label>}</div>
        {list.length ? (
          <div className="scroll"><table className="lv-table">
            <thead><tr><th>Date</th><th className="lv-left">Who</th><th className="lv-left">What</th><th className="wide">Shares</th><th className="wide">Average price</th><th>Value</th><th className="wide">Shares held after</th></tr></thead>
            <tbody>{list.slice(0, max).map((t, i) => (
              <tr key={i}>
                <td className="lv-nowrap"><a href={safeUrl(t.url)} target="_blank" rel="noopener noreferrer" aria-label={`${date(t.date)}, open the filing`}>{date(t.date)}</a></td>
                <td className="lv-left">{t.name}<small>{t.role}</small></td>
                <td className="lv-left"><Term help={KIND[t.kind][1]}>{KIND[t.kind][0]}</Term>{(t.planned || t.option) && <small>{t.option ? "Options or share rights" : "Planned in advance"}</small>}</td>
                <td className="wide">{short(t.shares)}</td><td className="wide">{t.price === null ? NONE : `$${fixed(t.price)}`}</td><td>{money(t.value)}</td><td className="wide">{short(t.held)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <p className="notice">No open-market trades in this period.</p>}
        <More left={list.length - max} onClick={() => setMax(max + 50)} />
        <p className="dim small lv-more">Source: Form 4 filings at the SEC, {data.read} read. Names are written as filed, last name first. "Shares held after" counts only the account the trade was made from.</p>
      </section>
    </div>
  );
}
