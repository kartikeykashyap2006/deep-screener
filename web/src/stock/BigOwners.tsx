// Who owns the company: what big investors report to the SEC every quarter.
import type { Company, Value } from "../../../shared/types.ts";
import { date, fixed, NONE, percent, short } from "../format.ts";
import { Link } from "../nav.tsx";
import { Term } from "../ui.tsx";
import { Lines } from "./Lines.tsx";
import { helpFor, useSector } from "./shared.tsx";

/** Words, because a green or red number would call one of them good. */
export function Moved({ now, before }: { now: number; before: Value }) {
  if (before === null) return <span className="dim" title="Sent no report for the quarter before">{NONE}</span>;
  if (!before) return <span className="own-new">New</span>;
  const by = now / before - 1;
  return Math.abs(by) < 0.0005 ? <span className="dim">No change</span> : <>{percent(by, Math.abs(by) < 0.1 ? 1 : 0, true)}</>;
}

export function BigOwners({ company }: { company: Company }) {
  const o = company.owners, { data, row, of, sector } = useSector(company);
  if (!o) return <section><h2>Big investors</h2><p className="notice">No big investor has reported owning these shares, or the reports use a number we can't match.</p></section>;
  const at = (id: string) => (data && row >= 0 ? data.values[id]?.[row] ?? null : null), share = at("bigShare"), usual = of("bigShare"), total = share ? o.shares.at(-1)! / share : null, n = o.ends.length;
  const ten = o.top.slice(0, 10).reduce((s, h) => s + h.shares, 0), widest = o.top[0]?.shares || 1;
  const facts: [string, string, string][] = [
    ["Held by big investors", helpFor("bigShare"), percent(share, 0)], ["Big investors", helpFor("bigCount"), o.investors[n - 1].toLocaleString("en-US")],
    ["Change over the quarter", helpFor("bigChange"), percent(at("bigChange"), 1, true)], ["Ten largest together", "How much of the company the ten largest of them hold.", percent(total ? ten / total : null, 0)],
    ...(o.moves ? [["Bought more", "Investors that added shares or bought them for the first time during the quarter.", o.moves[0].toLocaleString("en-US")], ["Sold some or all", "Investors that ended the quarter with fewer shares, or none.", o.moves[1].toLocaleString("en-US")]] as [string, string, string][] : []),
  ];
  return (
    <section>
      <h2>Big investors</h2>
      <p>{o.investors[n - 1].toLocaleString("en-US")} big investors {share === null ? "owned shares" : <>held <b>{percent(share, 0)}</b> of the company</>} on {date(o.ends[n - 1])}{share !== null && usual !== null && sector && <>; {percent(usual, 0)} is usual in the {sector} sector</>}.</p>
      <dl className="stk-stats">{facts.map(([k, help, v]) => <div key={k}><dt><Term help={help}>{k}</Term></dt><dd>{v}</dd></div>)}</dl>
      <h3 className="own-head">Largest of them</h3>
      <table className="own-table">
        <thead><tr><th scope="col">Investor</th><th scope="col">Of the company</th><th scope="col" className="wide">Shares</th><th scope="col"><Term help="Change in the number of shares since the quarter before.">Quarter</Term></th></tr></thead>
        <tbody>{o.top.map((h) => (
          <tr key={h.name}><th scope="row">{h.id ? <Link to={`/investors/${h.id}`}>{h.name}</Link> : h.name}<i aria-hidden="true"><i style={{ width: `${(h.shares / widest) * 100}%` }} /></i></th>
            <td>{total ? percent(h.shares / total, h.shares / total < 0.1 ? 2 : 1) : NONE}</td><td className="wide">{short(h.shares)}</td><td>{o.moves ? <Moved now={h.shares} before={h.before} /> : NONE}</td></tr>
        ))}</tbody>
      </table>
      {n > 2 && <>
        <h3 className="own-head">Shares held by big investors since {new Date(o.ends[0]).getUTCFullYear()}</h3>
        <Lines name="Shares held" times={o.ends.map((d) => Date.parse(d))} series={[{ name: "Shares held", values: o.shares }]} format={(v) => short(v)} tick={(v) => (v >= 1e9 ? `${fixed(v / 1e9, v % 1e9 ? 1 : 0)}B` : v >= 1e6 ? `${fixed(v / 1e6, v < 1e7 && v % 1e6 ? 1 : 0)}M` : short(v, "", 0))} when={(t) => date(new Date(t).toISOString().slice(0, 10))} fromZero />
      </>}
      <p className="dim small">From form 13F, which anyone managing $100 million or more in US stocks files with the SEC within 45 days of each quarter's end. It lists shares owned, not bets against a company, and it may have changed since. Changes count only investors that reported in both quarters. The line uses year-ends, then every quarter of the last two years, adjusted for splits.</p>
    </section>
  );
}
