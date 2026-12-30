import { useEffect, useMemo, useState } from "react";
import { RANGES, type Range, type Value } from "../../../shared/types.ts";
import { alignTo, commonStart, dateLabel, rebase } from "../chart/math.ts";
import { Plot, type Line } from "../chart/Plot.tsx";
import { useFitted } from "../chart/useCharts.ts";
import { fixed, percent, step } from "../format.ts";
import { Segments } from "../ui.tsx";

const swing = step;
const long = (r: Range) => r === "5Y" || r === "MAX";

/** Price change of several companies from one shared starting date. */
export function Race({ symbols, slots, range, onRange }: { symbols: string[]; slots: Record<string, number>; range: Range; onRange: (r: Range) => void }) {
  const [minute, setMinute] = useState(0), [log, setLog] = useState(false);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) setMinute((n) => n + 1); }, 60_000); return () => clearInterval(t); }, []);
  const { charts, failed, retry, range: at } = useFitted(symbols, range, minute);
  const view = useMemo(() => {
    const ready = symbols.filter((s) => (charts[s]?.points.length ?? 0) > 1);
    if (!ready.length) return null;
    const lead = ready.reduce((a, b) => (charts[b].points.length > charts[a].points.length ? b : a)), t = charts[lead].points.map((p) => p[0]);
    const all = ready.map((s): Value[] => alignTo(t, charts[s].points.map((p) => p[0]), charts[s].points.map((p) => p[1]))), from = commonStart(all);
    if (from < 0 || from >= t.length - 1) return null;
    const first = all.map((v) => v.findIndex((x) => x !== null)), prices = all.map((v) => v.slice(from));
    const lines: Line[] = prices.map((v, i) => ({ id: ready[i], name: ready[i], values: rebase(v), color: `ch-${slots[ready[i]]}` }));
    return { t: t.slice(from), prices, lines, late: from ? ready[first.indexOf(Math.max(...first))] : null };
  }, [charts, symbols, slots]);
  const label = useMemo(() => dateLabel(at), [at]), axis = useMemo(() => {
    const mark = view ? dateLabel(at, (view.t.at(-1)! - view.t[0]) / 86400) : label;
    return (i: number) => (view ? mark(view.t[i]) : "");
  }, [view, label, at]);
  const missing = symbols.filter((s) => charts[s] && charts[s].points.length < 2);
  const waiting = symbols.some((s) => !charts[s] && !failed.includes(s));
  return (
    <section aria-labelledby="cmp-price">
      <div className="cmp-head"><h2 id="cmp-price">Share price</h2>
        <Segments label="Time range" value={range} onChange={onRange} options={RANGES.map((r) => [r, r === "MAX" ? "Max" : r] as const)} />
        {long(range) && <label className="check"><input type="checkbox" checked={log} onChange={(e) => setLog(e.target.checked)} /> Log scale</label>}
      </div>
      {missing.length > 0 && <p className="dim small" role="status">No prices found for {missing.join(", ")} in this range.</p>}
      {failed.length > 0 && <p className="dim small" role="status">Prices for {failed.join(", ")} didn't load. <button type="button" onClick={retry}>Try again</button></p>}
      {view ? (
        <Plot key={at} count={view.t.length} lines={view.lines} named format={swing} axis={axis} loading={waiting} log={log && long(range) ? "ratio" : false}
          label={`Price change of ${view.lines.map((l) => l.name).join(", ")} from ${label(view.t[0], true)} to ${label(view.t.at(-1)!, true)}.`}
          readout={(i, gap) => {
            const a = gap?.from ?? 0, b = gap?.to ?? i ?? view.t.length - 1, days = Math.round((view.t[b] - view.t[a]) / 86400);
            return <>
              <p className="dim">{label(view.t[a], true)} to {label(view.t[b], true)}{days > 0 && `, ${days.toLocaleString("en-US")} ${days === 1 ? "day" : "days"}`}</p>
              <p className="ch-more">{view.lines.map((l, k) => { const from = view.prices[k][a], to = view.prices[k][b], move = from && to ? to / from - 1 : null; return <span key={l.id} className={l.color}><i className="ch-swatch" />{l.name} <b className={move === null ? "dim" : move >= 0 ? "up" : "down"}>{percent(move, 1, true)}</b>{(gap || i !== null) && <> {gap ? `${fixed(from)} → ${fixed(to)}` : fixed(to)}</>}</span>; })}</p>
            </>;
          }} />
      ) : waiting ? <div className="plot" /> : failed.length === symbols.length ? null : <p className="notice">No price history to compare in this range.</p>}
      {view && (at === "1D" || at === "5D") && <p className="dim small">Times on the chart are New York time.</p>}
      {view?.late && <p className="dim small">Starts {label(view.t[0], true)}, the first date with a price for {view.late}.</p>}
    </section>
  );
}
