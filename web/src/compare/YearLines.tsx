import { useEffect, useMemo, useRef, useState } from "react";
import { SERIES } from "../../../shared/metrics.ts";
import type { Company, Value } from "../../../shared/types.ts";
import { Plot, type Line } from "../chart/Plot.tsx";
import { useCharts } from "../chart/useCharts.ts";
import { getJson } from "../data.ts";
import { percent, short } from "../format.ts";
import { Link } from "../nav.tsx";
import { Failed, Segments, show } from "../ui.tsx";
import { yearly } from "./yearly.ts";

const NEVER: string[] = [];
type Span = "10" | "15" | "20" | "all";

function useCompanies(symbols: string[]) {
  const [state, set] = useState<{ found: Record<string, Company>; failed: string[] }>({ found: {}, failed: [] }), [tries, setTries] = useState(0);
  const key = symbols.join();
  useEffect(() => {
    let live = true;
    set((s) => ({ ...s, failed: [] }));
    for (const symbol of key.split(",").filter((s) => s && !state.found[s])) getJson<Company>(`/data/companies/${symbol}.json`).then(
      (c) => { if (live) set((s) => ({ ...s, found: { ...s.found, [symbol]: c } })); },
      () => { if (live) set((s) => ({ ...s, failed: [...s.failed, symbol] })); });
    return () => { live = false; };
  }, [key, tries]);
  return { ...state, retry: () => setTries((n) => n + 1) };
}

/** Any yearly figure for every company as lines, with the same numbers in a table. */
export function YearLines({ symbols, slots, metric, onMetric }: { symbols: string[]; slots: Record<string, number>; metric: string; onMetric: (id: string) => void }) {
  const series = SERIES.find((s) => s.id === metric) ?? SERIES[0], [span, setSpan] = useState<Span>("15"), [together, setTogether] = useState(false);
  const { found, failed, retry } = useCompanies(symbols), prices = useCharts(series.id === "pe" ? symbols : NEVER, "MAX").charts;
  const grows = series.kind === "money" || series.kind === "price" || series.kind === "volume";
  const view = useMemo(() => {
    const ready = symbols.filter((s) => found[s]);
    const maps = ready.map((s) => {
      const months = new Map((prices[s]?.points ?? []).map(([t, p]) => [new Date(t * 1000).toISOString().slice(0, 7), p]));
      return yearly(found[s], series.id, (iso) => months.get(iso.slice(0, 7)) ?? null);
    });
    const known = maps.flatMap((m) => [...m].filter(([, v]) => v !== null).map(([y]) => y));
    if (!known.length) return null;
    const last = Math.max(...known), first = Math.max(Math.min(...known), span === "all" ? 0 : last - Number(span) + 1);
    const years = Array.from({ length: last - first + 1 }, (_, i) => first + i), raw = maps.map((m) => years.map((y): Value => m.get(y) ?? null));
    // Growing from one start only makes sense when every company was above zero that year. One with no figures at all has no say.
    const start = years.findIndex((_, i) => raw.every((r) => (r[i] ?? 0) > 0 || r.every((v) => v === null))), indexed = grows && together && start >= 0;
    const rows = indexed ? raw.map((r) => r.map((v, i) => (i < start || v === null ? null : v / r[start]! - 1))) : raw;
    // Year ends differ, so the newest year may have only one company in it yet. Start on the last year that more than half of them have.
    const count = years.map((_, i) => raw.filter((r) => r[i] !== null).length), full = count.findLastIndex((n) => n > Math.max(...count) / 2);
    return { ready, years, raw, rows, start, indexed, full };
  }, [symbols, found, prices, series.id, span, together, grows]);
  const lines = useMemo((): Line[] => (view ? view.ready.map((s, i) => ({ id: s, name: s, values: view.rows[i], color: `ch-${slots[s]}` })).filter((l) => l.values.some((v) => v !== null)) : []), [view, slots]);
  const format = useMemo(() => (view?.indexed ? (v: number) => percent(v, 0, true) : series.kind === "percent" ? (v: number) => percent(v, 0) : series.kind === "money" ? (v: number) => short(v, "$", 0) : series.kind === "volume" ? (v: number) => short(v, "", 1) : (v: number) => String(Number(v.toFixed(2)))), [view?.indexed, series.kind]);
  const axis = useMemo(() => (i: number) => (view ? String(view.years[i]) : ""), [view]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (box.current) box.current.scrollLeft = box.current.scrollWidth; }, [view]);
  const foreign = symbols.filter((s) => found[s]?.currency && found[s].currency !== "USD"), gone = failed.filter((s) => symbols.includes(s));
  return (
    <section aria-labelledby="cmp-years">
      <div className="cmp-head"><h2 id="cmp-years">Year by year</h2>
        <select aria-label="Figure to compare" value={series.id} onChange={(e) => onMetric(e.target.value)}>{SERIES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <Segments<Span> label="Years" value={span} onChange={setSpan} options={[["10", "10 years"], ["15", "15"], ["20", "20"], ["all", "All"]]} />
        {grows && <label className="check"><input type="checkbox" checked={together} onChange={(e) => setTogether(e.target.checked)} /> Show growth from the same start</label>}
      </div>
      {gone.length === symbols.length ? <Failed error="The yearly figures aren't available right now." retry={retry} /> : !view || !lines.length ? <p className="notice" role="status">{symbols.some((s) => !found[s] && !failed.includes(s)) ? "Loading yearly figures…" : `No yearly figures for ${series.name.toLowerCase()}.`}</p> : <>
        <Plot count={view.years.length} lines={lines} named dots axis={axis} format={format} height={300} label={`${series.name} by year for ${lines.map((l) => l.name).join(", ")}.`}
          readout={(at, gap) => {
            const i = at ?? view.full;
            return <>
              <p className="dim">{series.name}, {gap ? `${view.years[gap.from]} to ${view.years[gap.to]}` : view.years[i]}{view.indexed && ` (change since ${view.years[view.start]})`}</p>
              <p className="ch-more">{lines.map((l) => {
                const raw = view.raw[view.ready.indexOf(l.id)], a = gap && raw[gap.from], b = gap && raw[gap.to];
                return <span key={l.id} className={l.color}><i className="ch-swatch" />{l.name} <b>{gap ? `${show(a, series.kind)} → ${show(b, series.kind)}` : show(raw[i], series.kind)}</b>{gap && grows && a !== null && b !== null && a > 0 && b > 0 ? ` ${percent(b / a - 1, 0, true)}` : view.indexed && !gap ? ` ${percent(l.values[i], 0, true)}` : ""}</span>;
              })}</p>
            </>;
          }} hint={together && !view.indexed ? "These companies have no shared year above zero to start from, so the amounts are shown." : undefined} />
        <div className="scroll cmp-scroll" ref={box} tabIndex={0} role="region" aria-label={`${series.name} table`}>
          <table className="cmp-table">
            <thead><tr><th scope="col">{series.name}</th>{view.years.map((y) => <th key={y} scope="col">{y}</th>)}</tr></thead>
            <tbody>{view.ready.map((s, i) => <tr key={s} className={`ch-${slots[s]}`}><th scope="row"><i className="ch-swatch" /><Link to={`/stock/${s}`}>{s}</Link></th>{view.raw[i].map((v, k) => <td key={k}>{show(v, series.kind)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </>}
      <p className="dim small">From company filings, each year ending at the company's own year end. A year ending in the first months counts to the year before.
        {foreign.length > 0 && ` ${foreign.join(", ")} converted to US dollars at today's exchange rate.`}{gone.length > 0 && ` No statements for ${gone.join(", ")}.`}</p>
    </section>
  );
}
