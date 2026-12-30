import { useMemo } from "react";
import { SERIES } from "../../../shared/metrics.ts";
import { RANGES, type Range } from "../../../shared/types.ts";
import { useSlots } from "../chart/useCharts.ts";
import { fixed } from "../format.ts";
import { Link, replace, useUrl } from "../nav.tsx";
import { indexOf, useScreener } from "../screenerData.ts";
import { useUser } from "../store.ts";
import { Change, Failed, Loading, OldPrices } from "../ui.tsx";
import { asOf, dayChange, useQuotes } from "../watchlist/quotes.ts";
import { MetricGrid } from "./MetricGrid.tsx";
import { Picker, stockUrl, useCatalog } from "./Picker.tsx";
import { Race } from "./Race.tsx";
import { peersOf } from "./yearly.ts";
import { YearLines } from "./YearLines.tsx";
import "../chart/chart.css";
import "./compare.css";

const MOST = 6, TICKER = /^[A-Z][A-Z0-9-]{0,9}$/;
const IDEAS: [string, string[]][] = [["Chip makers", ["NVDA", "AMD", "INTC"]], ["Cola", ["KO", "PEP"]], ["Big banks", ["JPM", "BAC", "WFC"]], ["Card networks", ["V", "MA", "AXP"]], ["Big tech", ["AAPL", "MSFT", "GOOGL", "AMZN", "META"]]];

export default function Compare() {
  const { query } = useUrl(), asked = query.get("s") ?? "";
  const symbols = useMemo(() => [...new Set(asked.toUpperCase().split(",").map((s) => s.trim().replace(".", "-")).filter((s) => TICKER.test(s)))].slice(0, MOST), [asked]);
  const range = RANGES.find((r) => r === query.get("r")) ?? "1Y", metric = SERIES.find((s) => s.id === query.get("m"))?.id ?? "revenue", different = query.get("d") === "1";
  const set = (part: Record<string, string | null>) => {
    const next = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(part)) if (v) next.set(k, v); else next.delete(k);
    const text = next.toString().replaceAll("%2C", ",");
    replace(`/compare${text && `?${text}`}`);
  };
  const choose = (list: string[]) => set({ s: list.join(",") || null });
  const catalog = useCatalog(), { data, error, retry } = useScreener(), slots = useSlots(symbols), user = useUser();
  const { quotes } = useQuotes(symbols), names = useMemo(() => new Map(catalog.flatMap((c) => [c.symbol, ...c.aliases].map((s) => [s, c.name] as const))), [catalog]);
  const lead = symbols[0], peers = useMemo(() => (lead ? peersOf(lead, data, catalog).filter((s) => !symbols.includes(s)).slice(0, 6) : []), [lead, data, catalog, symbols]);
  /** Second share classes and preferred shares, with the ticker the company's figures are under. */
  const others = symbols.flatMap((s): [string, string][] => { const c = catalog.find((c) => c.aliases.includes(s)); return c && c.symbol !== s ? [[s, c.symbol]] : []; });
  const none = !!data && symbols.every((s) => indexOf(data, s) < 0);
  document.title = symbols.length ? `Compare ${symbols.join(", ")}` : "Compare · Deep Screener";

  const picker = <Picker catalog={catalog} any label="Add a company to compare" placeholder={symbols.length ? "Add another" : "Company or ticker"} exclude={symbols} disabled={symbols.length >= MOST} onPick={(s) => choose([...symbols, s])} />;
  if (!symbols.length) {
    const watched = user.watchlists.find((w) => w.symbols.length > 1), ideas = IDEAS.filter(([, list]) => list.every((s) => names.has(s)));
    return (
      <div className="empty cmp-empty">
        <h1>Compare companies</h1>
        <p className="dim">Put two to six side by side: share price, every key number, and up to 20 years of results.</p>
        {picker}
        <h2>Or start with</h2>
        <div className="ch-chips">
          {watched && <button type="button" className="ch-chip" onClick={() => choose(watched.symbols.slice(0, MOST))}>{watched.name}: {watched.symbols.slice(0, MOST).join(", ")}</button>}
          {ideas.map(([name, list]) => <button key={name} type="button" className="ch-chip" onClick={() => choose(list)}>{name}: {list.join(", ")}</button>)}
        </div>
      </div>
    );
  }
  return (
    <div className="cmp">
      <h1>Compare companies</h1>
      <ul className="cmp-cards">
        {symbols.map((s) => (
          <li key={s} className={`ch-${slots[s]}`}>
            <Link to={stockUrl(catalog, s)}><b>{s}</b><span className="dim small">{names.get(s) ?? ""}</span></Link>
            <span className="cmp-price">{fixed(quotes[s]?.price)} <Change value={dayChange(quotes[s])} /></span>
            <button type="button" className="quiet" aria-label={`Remove ${s}`} onClick={() => choose(symbols.filter((x) => x !== s))}>×</button>
          </li>
        ))}
      </ul>
      <div className="cmp-add">
        {picker}
        {symbols.length >= MOST ? <span className="dim small">Six is the most that fit side by side.</span> : peers.length > 0 && <div className="cmp-peers"><span className="dim small">Similar to {lead}:</span>{peers.map((s) => <button key={s} type="button" className="ch-chip" title={names.get(s)} onClick={() => choose([...symbols, s])}>+ {s}</button>)}</div>}
      </div>
      <p className="dim small">{asOf(quotes, symbols)}</p>
      {others.map(([s, main]) => <p key={s} className="notice">{s} is another share of {names.get(main) ?? main}, so its company figures are under {main}. <button type="button" onClick={() => choose([...new Set(symbols.map((x) => (x === s ? main : x)))])}>Use {main} instead</button></p>)}
      {none && symbols.length > 1 && !others.length && <p className="notice">Only prices can be compared here, because none of these are companies we have figures for.</p>}
      {symbols.length === 1 && <p className="notice">Add one more company to compare it with {names.get(lead) ?? lead}.</p>}
      <Race symbols={symbols} slots={slots} range={range} onRange={(r: Range) => set({ r: r === "1Y" ? null : r })} />
      <OldPrices day={data?.priceDate} />
      {data ? <MetricGrid data={data} symbols={symbols} slots={slots} onlyDifferent={different} onOnlyDifferent={(v) => set({ d: v ? "1" : null })} />
        : <section><div className="cmp-head"><h2>All the numbers</h2></div>{error ? <Failed error="The table of numbers isn't available right now." retry={retry} /> : <Loading />}</section>}
      {!none && <YearLines symbols={symbols} slots={slots} metric={metric} onMetric={(m) => set({ m: m === "revenue" ? null : m })} />}
    </div>
  );
}
