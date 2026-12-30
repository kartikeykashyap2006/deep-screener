// Every US-listed ETF we have, to search, narrow down and sort. The choices live in the address.
import { useDeferredValue, useEffect, useMemo, useRef } from "react";
import type { EtfEntry } from "../../../shared/types.ts";
import { useJson } from "../data.ts";
import { percent, short } from "../format.ts";
import { Link, replace, useKept, useUrl } from "../nav.tsx";
import { Change, downloadCsv, Empty, Failed, Loading, Star } from "../ui.tsx";
import { ABOUT, GROUPS, MIN_ASSETS, MIN_RETURN, MIN_YIELD, pick, readView, SORTS, START, unknownIn, viewUrl, type SortId, type View } from "./filter.ts";
import "./etf.css";

type Entry = EtfEntry & { wholeFund?: true };
const STEP = 100;
const COLUMNS: [SortId, string, string][] = [
  ["assets", "Assets", "All the money in the fund at its latest report."],
  ["return1Y", "1 year", "Gain or loss over one year, counting distributions as put back in."],
  ["return5Y", "5 years, a year", "Average gain or loss a year over five years, counting distributions as put back in."],
  ["dividendYield", "Yield", "What it paid out over 12 months as a share of the price."],
  ["holdings", "Holdings", "How many different things the fund held at its latest report."],
];

function Choice({ label, value, any, options, onChange }: { label: string; value: string; any: string; options: readonly (readonly [string, string])[]; onChange: (v: string) => void }) {
  return <label className={value ? "etf-choice on" : "etf-choice"}><span>{label}</span><select value={value} onChange={(e) => onChange(e.target.value)}><option value="">{any}</option>{options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select></label>;
}

export default function EtfList() {
  const { data, error, retry } = useJson<Entry[]>("/data/etfs.json", 3600_000), { query } = useUrl();
  const view = readView(query), set = (part: Partial<View>) => replace(viewUrl({ ...view, ...part })), key = viewUrl(view);
  const [limit, setLimit] = useKept("shown", STEP), late = useDeferredValue(key), was = useRef(key);
  useEffect(() => { if (was.current !== key) { was.current = key; setLimit(STEP); } }, [key]);
  useEffect(() => { document.title = "ETFs · Deep Screener"; }, []);
  const found = useMemo(() => (data ? pick(data, readView(new URLSearchParams(late.split("?")[1]))) : []), [data, late]);
  const issuers = useMemo(() => {
    const count = new Map<string, number>();
    for (const e of data ?? []) if (e.issuer) count.set(e.issuer, (count.get(e.issuer) ?? 0) + 1);
    return [...count].sort(([a], [b]) => a.localeCompare(b)).map(([name, n]) => [name, `${name} (${n})`] as const);
  }, [data]);
  if (error) return <Failed error={error} retry={retry} />;
  if (!data) return <Loading what="Loading ETFs…" />;

  const sortBy = (id: SortId) => set({ sort: id, desc: view.sort === id ? !view.desc : id !== "symbol" });
  const narrowed = [view.q, view.kind, view.issuer, view.assets, view.yield, view.ret].some(Boolean), rows = found.slice(0, limit);
  const head = (id: SortId, name: string, help?: string) => (
    <th key={id} scope="col" className={id === "symbol" ? undefined : "num"} aria-sort={view.sort === id ? (view.desc ? "descending" : "ascending") : undefined}>
      <button type="button" title={help} onClick={() => sortBy(id)}>{name}<span aria-hidden="true">{view.sort === id ? (view.desc ? " ▼" : " ▲") : ""}</span></button>
    </th>
  );
  return (
    <>
      <h1>ETFs</h1>
      <p className="lead">Funds you can buy like a share. Open one to see what it holds, and how much it has in common with another.</p>
      <div className="etf-filters" role="search">
        <label className="etf-find"><span>Find</span><input type="search" value={view.q} placeholder="Name or ticker" onChange={(e) => set({ q: e.target.value })} /></label>
        <label className={view.kind ? "etf-choice on" : "etf-choice"}><span>Kind</span>
          <select value={view.kind} onChange={(e) => set({ kind: e.target.value })}>
            <option value="">All kinds</option>
            {GROUPS.map(([g, kinds]) => <optgroup key={g} label={g}><option value={g}>All: {g.toLowerCase().replace(/^us/, "US")}</option>{kinds.map((k) => <option key={k}>{k}</option>)}</optgroup>)}
          </select>
        </label>
        <Choice label="Run by" any="Anyone" value={view.issuer} options={issuers} onChange={(issuer) => set({ issuer })} />
        <Choice label="Assets" any="Any size" value={view.assets} options={MIN_ASSETS} onChange={(assets) => set({ assets })} />
        <Choice label="Yield" any="Any yield" value={view.yield} options={MIN_YIELD} onChange={(y) => set({ yield: y })} />
        <Choice label="Return" any="Any return" value={view.ret} options={MIN_RETURN} onChange={(ret) => set({ ret })} />
        <div className="etf-sort"><Choice label="Sort by" any="Largest" value={view.sort === "assets" ? "" : view.sort} options={SORTS.slice(1)} onChange={(s) => set({ sort: (s || "assets") as SortId, desc: s !== "symbol" })} /></div>
      </div>
      {unknownIn(query).length > 0 && <p className="dim small" role="status">This link has a choice we don't know, so it was left out: {unknownIn(query).join(", ")}.</p>}
      <div className="etf-count">
        <p role="status"><b>{found.length.toLocaleString("en-US")}</b> {found.length === 1 ? "fund" : "funds"}{narrowed && <span className="dim"> of {data.length.toLocaleString("en-US")}</span>}</p>
        {narrowed && <button type="button" onClick={() => replace(viewUrl({ ...START, sort: view.sort, desc: view.desc }))}>Clear filters</button>}
        {found.length > 0 && <button type="button" className="etf-save wide" onClick={() => downloadCsv("etfs.csv", [["Ticker", "Name", "Run by", "Kind", "Assets", "Holdings", "Price", "Return 1 year", "Return 5 years, a year", "Yield"], ...found.map((e) => [e.symbol, e.name, e.issuer, e.category, e.assets, e.holdings, e.price, e.return1Y, e.return5Y, e.dividendYield])])}>Download</button>}
      </div>
      {ABOUT[view.kind] && <p className="etf-note">{ABOUT[view.kind]}</p>}
      {!found.length ? <Empty title="No funds match"><p className="dim">Try fewer filters or a shorter search. New funds can take a few days to appear.</p></Empty> : (
        <div className="etf-scroll">
          <table className="etf-table">
            <thead><tr>{head("symbol", "Fund")}<th scope="col" className="etf-kind">Kind</th>{COLUMNS.map(([id, name, help]) => head(id, name, help))}</tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.symbol}>
                  <th scope="row"><span className="etf-who"><Star symbol={e.symbol} /><Link to={`/etf/${e.symbol}`}><b>{e.symbol}</b><span>{e.name}</span></Link></span></th>
                  <td className="etf-kind">{e.category}</td>
                  <td className="num" data-label="Assets">{short(e.assets, "$")}{e.wholeFund && <span className="dim" title="Counts the fund's other share classes too">*</span>}</td>
                  <td className="num" data-label="1 year"><Change value={e.return1Y} digits={1} /></td>
                  <td className="num" data-label="5 yr/yr"><Change value={e.return5Y} digits={1} /></td>
                  <td className="num" data-label="Yield">{percent(e.dividendYield, 1)}</td>
                  <td className="num" data-label="Holdings">{e.holdings?.toLocaleString("en-US") ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {found.length > limit && <button type="button" className="etf-more" onClick={() => setLimit(limit + STEP)}>Show {Math.min(STEP, found.length - limit)} more</button>}
      <p className="dim small etf-foot">Assets and holdings come from each fund's latest public SEC report, which is usually 2 to 5 months old. Returns count distributions as put back in, and use Yahoo Finance prices. * This figure covers the whole fund, including versions of it sold as a mutual fund. A dash means we don't have the figure, for example because the fund is too new.</p>
    </>
  );
}
