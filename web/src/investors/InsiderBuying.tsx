// Leaders and directors who bought their own company's shares, across all companies.
import { useMemo } from "react";
import type { InsiderBuying as Data } from "../../../shared/types.ts";
import { useJson } from "../data.ts";
import { buyers, date, fixed, short } from "../format.ts";
import { Link, useKept } from "../nav.tsx";
import { useScreener, valueOf } from "../screenerData.ts";
import { useParam } from "../stock/shared.tsx";
import { Failed, Loading, Segments, Star } from "../ui.tsx";
import { Views } from "./Investors.tsx";
import "../stock/live.css";
import "../stock/stock.css";
import "./investors.css";

type Sort = "many" | "value" | "new";
type Deal = Data["deals"][number];
export const filing = (d: { cik: number; accn: string }) => `https://www.sec.gov/Archives/edgar/data/${d.cik}/${d.accn.replaceAll("-", "")}/${d.accn}-index.htm`;
const STEP = 40;

export default function InsiderBuying() {
  const { data, error, retry } = useJson<Data>("/data/insider-buying.json", 3600_000), { data: table } = useScreener();
  const [sort, setSort] = useParam<Sort>("sort", ["many", "value", "new"], "many"), [max, setMax] = useKept("shown", STEP);
  const [owners, setOwners] = useParam("owners", ["no", "yes"], "no"), [tiny, setTiny] = useParam("small", ["no", "yes"], "no"), far = owners === "yes", small = tiny === "yes";
  document.title = "Insider buying · Deep Screener";
  const groups = useMemo(() => {
    const caps = new Map((table?.symbol ?? []).map((s, i) => [s, valueOf(table!, "marketCap", i)])), by = new Map<string, Deal[]>();
    for (const d of data?.deals ?? []) if ((far || !d.far) && (small || !table || (caps.get(d.symbol) ?? 0) >= 3e8)) by.set(d.symbol, [...(by.get(d.symbol) ?? []), d]);
    const list = [...by.values()].map((deals) => ({ symbol: deals[0].symbol, company: deals[0].company, deals, people: new Set(deals.map((d) => d.who)).size, large: new Set(deals.filter((d) => d.far).map((d) => d.who)).size, value: deals.reduce((s, d) => s + d.value, 0), last: deals.reduce((a, d) => (d.date > a ? d.date : a), ""), cap: caps.get(deals[0].symbol) ?? null }));
    return list.sort((a, b) => (sort === "many" ? b.people - a.people || b.value - a.value : sort === "value" ? b.value - a.value : b.last.localeCompare(a.last) || b.value - a.value));
  }, [data, table, sort, far, small]);
  if (error) return <Failed error={error} retry={retry} />;
  if (!data) return <Loading what="Loading insider buying…" />;
  return (
    <>
      <h1>Insider buying</h1>
      <p className="dim inv-line">Leaders and directors who bought their own company's shares on the open market in the three months to {date(data.asOf)}.</p>
      <Views at="insider-buying" />
      <div className="controls"><Segments label="Order" options={[["many", "Most buyers"], ["value", "Most money"], ["new", "Newest"]] as const} value={sort} onChange={(s) => { setSort(s); setMax(STEP); }} />
        <label className="check"><input type="checkbox" checked={far} onChange={(e) => setOwners(e.target.checked ? "yes" : "no")} /> Include funds and other large owners</label>
        <label className="check"><input type="checkbox" checked={small} onChange={(e) => setTiny(e.target.checked ? "yes" : "no")} /> Include companies under $300M</label></div>
      <p className="dim small" role="status">{groups.length.toLocaleString("en-US")} companies</p>
      <ul className="inv-buys">{groups.slice(0, max).map((g) => (
        <li key={g.symbol}>
          <div className="inv-who"><Star symbol={g.symbol} /><h2><Link to={`/stock/${g.symbol}/insiders`}><b>{g.symbol}</b> {g.company}</Link></h2></div>
          <p><b>{buyers(g.people - g.large, g.large)}</b> bought <b>{short(g.value, "$", 1)}</b>{g.cap ? <span className="dim"> · market value {short(g.cap, "$", 1)}</span> : null}</p>
          <ul>{[...g.deals].sort((a, b) => (sort === "new" ? b.date.localeCompare(a.date) : 0) || b.value - a.value).slice(0, 4).map((d, i) => (
            <li key={i}><a href={filing(d)} target="_blank" rel="noopener noreferrer" aria-label={`${date(d.date)}, open the filing`}>{date(d.date)}</a> {d.name}<span className="dim">, {d.role}</span>: {short(d.value, "$", 1)} at ${fixed(d.value / d.shares, 2)}</li>
          ))}{g.deals.length > 4 && <li><Link to={`/stock/${g.symbol}/insiders`}>and {g.deals.length - 4} more</Link></li>}</ul>
        </li>
      ))}</ul>
      {groups.length > max && <button type="button" onClick={() => setMax(max + STEP)}>Show {Math.min(STEP, groups.length - max)} more</button>}
      <p className="dim small inv-foot">From reports sent to the SEC within two business days of a trade (form 4). Purchases under $10,000 are left out. People also buy to meet a company's rules on how many shares a director must own, and they can be wrong. Nothing here is a suggestion to buy.</p>
    </>
  );
}
