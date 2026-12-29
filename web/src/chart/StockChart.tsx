import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { RANGES, type Candles, type Chart, type Range, type Value } from "../../../shared/types.ts";
import { Picker, useCatalog } from "../compare/Picker.tsx";
import { compare } from "../compare.ts";
import { useJson } from "../data.ts";
import { fixed, percent, short } from "../format.ts";
import { useParam } from "../stock/shared.tsx";
import { Segments } from "../ui.tsx";
import { useWidth } from "../useWidth.ts";
import { mine } from "../who.ts";
import { alignTo, bundle, byClose, commonStart, dateLabel, rebase, rsi, sma } from "./math.ts";
import { Plot, type Line, type Panel } from "./Plot.tsx";
import { chartUrl, useCharts, useFitted, useSlots } from "./useCharts.ts";

const KEY = mine("deep-screener-chart"), SPY = "SPY", MOST = 3;
type Options = { candles: boolean; volume: boolean; a50: boolean; a200: boolean; rsi: boolean; dividends: boolean; log: boolean };
const PLAIN: Options = { candles: false, volume: false, a50: false, a200: false, rsi: false, dividends: false, log: false };
const remembered = (): Options => { try { return { ...PLAIN, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return PLAIN; } };

type Ask = [Candles["interval"], Range];
/** Bars to draw for each range, and the longer run of closes that averages and RSI are worked out from. */
const PLAN: Record<Range, { bars: Ask; past: Ask }> = {
  "1D": { bars: ["5m", "1D"], past: ["1d", "5Y"] }, "5D": { bars: ["15m", "5D"], past: ["1d", "5Y"] },
  "1M": { bars: ["1d", "1M"], past: ["1d", "5Y"] }, "6M": { bars: ["1d", "6M"], past: ["1d", "5Y"] },
  YTD: { bars: ["1d", "YTD"], past: ["1d", "5Y"] }, "1Y": { bars: ["1d", "1Y"], past: ["1d", "5Y"] },
  "5Y": { bars: ["1wk", "5Y"], past: ["1wk", "MAX"] }, MAX: { bars: ["1mo", "MAX"], past: ["1wk", "MAX"] },
};
const candlesUrl = (symbol: string, [interval, range]: Ask) => `/api/candles/${symbol}?interval=${interval}&range=${range}`;
const EMPTY: never[] = [];

export function StockChart({ symbol, name }: { symbol: string; name?: string }) {
  const [range, setRange] = useParam<Range>("range", RANGES, "1Y"), [options, setOptions] = useState(remembered), [others, setOthers] = useState<string[]>([]);
  const [menu, setMenu] = useState(false), [full, setFull] = useState(false), [box, width] = useWidth<HTMLDivElement>();
  const change = (part: Partial<Options>) => setOptions((o) => { const next = { ...o, ...part }; try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private browsing */ } return next; });
  // Moves on each minute so the one-day chart keeps up with trading.
  const [minute, setMinute] = useState(0);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) setMinute((n) => n + 1); }, 60_000); return () => clearInterval(t); }, []);

  const versus = others.length > 0, candle = options.candles && !versus, wantBars = candle || options.volume;
  const long = range === "5Y" || range === "MAX", all = useMemo(() => [symbol, ...others], [symbol, others]), fit = useFitted(long ? all : EMPTY, range), ready = !long || fit.settled;
  const plan = fit.step === "1d" ? { bars: ["1d", "5Y"] as Ask, past: ["1d", "5Y"] as Ask } : fit.step === "1wk" ? PLAN["5Y"] : PLAN[range], indicators = (options.a50 || options.a200) && !versus || options.rsi && range !== "1D" && range !== "5D";
  const main = useJson<Chart>(ready ? chartUrl(symbol, range, fit.step) + (range === "1D" ? `&n=${minute}` : "") : null);
  const bars = useJson<Candles>(wantBars && ready ? candlesUrl(symbol, plan.bars) + (range === "1D" ? `&n=${minute}` : "") : null);
  const past = useJson<Candles>(indicators && ready ? candlesUrl(symbol, plan.past) : null);
  // The daily ranges don't list dividends, so those come from the one-year chart.
  const paid = useJson<Chart>(options.dividends && !versus ? `/api/chart/${symbol}?range=${range === "5Y" || range === "MAX" ? range : "1Y"}` : null).data?.dividends;
  const near = useCharts(long ? EMPTY : others, range, minute), rivals = long ? fit : near, slots = useSlots(others);

  const chart = main.data, shown = chart?.range ?? range, log = options.log && (shown === "5Y" || shown === "MAX");
  // The one-day bars keep showing while their next minute loads.
  const barsReady = wantBars && shown === range && !bars.error && bars.data?.symbol === symbol && bars.data.interval === plan.bars[0] && bars.data.t.length > 1 && (!bars.loading || bars.data.interval === "5m" && range === "1D");

  const view = useMemo(() => {
    if (!chart || chart.points.length < 2) return null;
    let t = chart.points.map((p) => p[0]), close: Value[] = chart.points.map((p) => p[1]), shapes: Candles | null = null, joined = 1;
    if (barsReady) {
      // Candles thinner than about 4 pixels can't be read, so neighbours are joined.
      if (candle) joined = Math.max(1, Math.ceil((bars.data!.t.length * 4) / Math.max(200, width - 60)));
      shapes = bundle(byClose(bars.data!), joined);
      t = shapes.t; close = shapes.c;
    }
    const volume: Value[] | null = shapes && options.volume ? shapes.v.map((v) => v || null) : null, start = chart.previousClose ?? chart.points[0][1];
    const beside = others.flatMap((s) => { const d = rivals.charts[s]; return d && d.range === chart.range && d.points.length > 1 ? [{ s, points: d.points }] : []; });
    if (versus && beside.length) {
      const all = [close, ...beside.map((d) => alignTo(t, d.points.map((p) => p[0]), d.points.map((p) => p[1])))];
      const from = commonStart(all);
      if (from >= 0 && from < t.length - 1) {
        const cut = all.map((v) => v.slice(from));
        const lines: Line[] = cut.map((v, i) => ({ id: i ? beside[i - 1].s : symbol, name: i ? beside[i - 1].s : symbol, values: rebase(v), color: i ? `ch-${slots[beside[i - 1].s] + 1}` : "ch-main" }));
        return { t: t.slice(from), points: t.slice(from).map((x, i): [number, number] => [x, cut[0][i]!]), lines, prices: cut, late: from > 0, joined: 1, volume: volume?.slice(from) ?? null, start: cut[0][0]!, versus: true as const };
      }
    }
    return { t, points: t.map((x, i): [number, number] => [x, close[i]!]), lines: [{ id: symbol, name: symbol, values: close, color: "ch-main" }] as Line[], prices: [close], late: false, joined, volume, start, candles: candle && shapes ? shapes : undefined, versus: false as const };
  }, [chart, barsReady, bars.data, candle, options.volume, width, others, versus, rivals.charts, slots, symbol]);

  const drawn = useMemo(() => {
    if (!view) return null;
    const lines: Line[] = view.candles ? [] : [...view.lines], panels: Panel[] = [], notes: { name: string; values: Value[] }[] = [];
    const source = past.data?.symbol === symbol && past.data.interval === plan.past[0] && !past.loading ? byClose(past.data) : null;
    if (source && !view.versus) for (const [on, days, color] of [[options.a50, 50, "ch-2"], [options.a200, 200, "ch-3"]] as const) {
      if (!on) continue;
      const values = alignTo(view.t, source.t, sma(source.c, source.interval === "1wk" ? days / 5 : days)), title = source.interval === "1wk" ? `${days / 5}-week average` : `${days}-day average`;
      if (values.some((v) => v !== null)) { lines.push({ id: title, name: title, values, color, thin: true }); notes.push({ name: title, values }); }
    }
    if (view.volume) panels.push({ id: "volume", title: `Volume${view.versus ? `, ${symbol}` : ""}`, values: view.volume, kind: "bars", format: (v) => short(v, "", 1) });
    if (options.rsi && source && range !== "1D" && range !== "5D") panels.push({ id: "rsi", title: `RSI (14 ${source.interval === "1wk" ? "weeks" : "days"})${view.versus ? `, ${symbol}` : ""}`, values: alignTo(view.t, source.t, rsi(source.c)), kind: "line", format: (v) => fixed(v, 0), bounds: [0, 100], guides: [30, 70] });
    const marks = paid && options.dividends && !view.versus ? paid.filter(([t]) => t >= view.t[0]).map(([t, amount]) => { const at = view.t.findIndex((x) => x >= t); return { at: at < 0 ? view.t.length - 1 : at, text: "D", amount }; }) : EMPTY as { at: number; text: string; amount: number }[];
    return { lines, panels, notes, marks };
  }, [view, past.data, past.loading, plan.past[0], options, paid, symbol, range]);

  const days = view ? (view.t.at(-1)! - view.t[0]) / 86400 : Infinity, label = useMemo(() => dateLabel(shown, days), [shown, days]);
  const axis = useMemo(() => (i: number) => (view ? label(view.t[i]) : ""), [view, label]);
  const swing = useMemo(() => (view?.versus ? (v: number) => percent(v, 0, true) : undefined), [view?.versus]);

  const readout = (at: number | null, gap: { from: number; to: number } | null): ReactNode => {
    if (!view || !drawn) return null;
    const { points, versus: many, lines } = view, last = points.length - 1, i = at ?? last;
    const span = gap ?? { from: 0, to: i }, g = compare(points, span.from, span.to);
    const when = `${label(points[g.from][0], true)} to ${label(points[g.to][0], true)}${g.days > 0 ? `, ${g.days.toLocaleString("en-US")} ${g.days === 1 ? "day" : "days"}` : ""}`;
    const tone = (v: number) => (v >= 0 ? "up" : "down");
    if (many) return <>
      <p>{gap && <><b className={tone(g.change)}>{percent(g.ratio, 2, true)}</b> <span className={tone(g.change)}>({g.change > 0 ? "+" : ""}{fixed(g.change)})</span> <span>{symbol} {fixed(g.start)} → {fixed(g.end)}</span> </>}<span className="dim">{when}{view.late && !gap && ` (from the first date they all traded)`}</span></p>
      <p className="ch-more">{lines.map((l, k) => { const p = view.prices[k], from = p[g.from], to = p[g.to], move = from && to ? to / from - 1 : null; return <span key={l.id} className={l.color}><i className="ch-swatch" />{l.name} <b className={move === null ? "dim" : tone(move)}>{percent(move, 1, true)}</b></span>; })}</p>
    </>;
    const gain = points[i][1] / view.start - 1, k = view.candles, d = at === null ? undefined : drawn.marks.find((m) => m.at === at);
    return <>
      {gap ? <p>
        <b className={tone(g.change)}>{percent(g.ratio, 2, true)}</b> <span className={tone(g.change)}>({g.change > 0 ? "+" : ""}{fixed(g.change)})</span> <span>{fixed(g.start)} → {fixed(g.end)}</span> <span className="dim">{when}</span>
      </p> : <p><b>{fixed(points[i][1])}</b> <span className={tone(gain)}>{percent(gain, 2, true)}</span> <span className="dim">{at === null ? `over this range (${label(points[0][0], true)} on)` : label(points[i][0], true)}</span></p>}
      <p className={gap ? "ch-more ch-quiet" : "ch-more"} aria-hidden={!!gap}>
        {k && <span>Open <b>{fixed(k.o[i])}</b> High <b>{fixed(k.h[i])}</b> Low <b>{fixed(k.l[i])}</b> Close <b>{fixed(k.c[i])}</b></span>}
        {drawn.panels.map((p) => <span key={p.id}>{p.title} <b>{p.format(p.values[i] ?? null)}</b></span>)}
        {drawn.notes.map((n, x) => <span key={n.name} className={drawn.lines.find((l) => l.id === n.name)?.color}><i className="ch-swatch" />{n.name} <b>{fixed(n.values[i], 2)}</b></span>)}
        {d && <span>Dividend <b>${fixed(d.amount, d.amount < 0.1 ? 3 : 2)}</b></span>}
      </p>
    </>;
  };

  const catalog = useCatalog(), dialog = useRef<HTMLDialogElement>(null), wasFull = useRef(false), tools = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (full && dialog.current && !dialog.current.open) dialog.current.showModal();
    if (!full && wasFull.current) tools.current?.querySelector<HTMLElement>(":scope > button:last-of-type")?.focus({ preventScroll: true });
    wasFull.current = full;
  }, [full]);
  useEffect(() => {
    if (!menu) return;
    const away = (e: Event) => { if (!tools.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); setMenu(false); tools.current?.querySelector("button")?.focus(); } };
    addEventListener("pointerdown", away); addEventListener("keydown", esc);
    return () => { removeEventListener("pointerdown", away); removeEventListener("keydown", esc); };
  }, [menu]);

  const add = (s: string) => setOthers((o) => (o.length >= MOST || o.includes(s) || s === symbol ? o : [...o, s]));
  const failed = others.filter((s) => rivals.failed.includes(s) || (rivals.charts[s]?.points.length ?? 2) < 2);
  const problems = [
    wantBars && bars.error && `${candle ? "Candles" : "Volume"} can't be shown right now.`, indicators && past.error && "The averages and RSI can't be worked out right now.",
    failed.length > 0 && `No prices found for ${failed.join(", ")} in this range.`,
  ].filter(Boolean);
  const active = Object.entries(options).filter(([k, v]) => v && !(k === "log" && range !== "5Y" && range !== "MAX")).length;
  const intraday = range === "1D" || range === "5D";
  const option = (key: keyof Options, title: string, about: string, off?: string) => (
    <label className="ch-option"><input type="checkbox" checked={options[key] && !off} disabled={!!off} onChange={(e) => change({ [key]: e.target.checked })} /><span>{title}</span><small>{off ?? about}</small></label>
  );

  const body = <>
    <div className="ch-bar">
      <Segments label="Time range" value={range} onChange={setRange} options={RANGES.map((r) => [r, r === "MAX" ? "Max" : r] as const)} />
      <div className="ch-tools" ref={tools}>
        <button type="button" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>Options{active ? ` (${active})` : ""}</button>
        <button type="button" aria-label={full ? "Close the large chart" : "Show the chart full screen"} title={full ? "Close" : "Full screen"} onClick={() => { setMenu(false); setFull((f) => !f); }}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={full ? "M6 6l12 12M18 6L6 18" : "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"} /></svg>
        </button>
        {menu && (
          <div className="ch-menu" role="group" aria-label="Chart options">
            <section>
              <h3>Compare with</h3>
              <Picker catalog={catalog} any label="Compare with another company or fund" placeholder="Company or ticker" exclude={[symbol, ...others]} disabled={others.length >= MOST} onPick={add} />
              <div className="ch-chips">
                {!others.includes(SPY) && symbol !== SPY && others.length < MOST && <button type="button" className="ch-chip" onClick={() => add(SPY)}>+ S&amp;P 500 (SPY)</button>}
                {others.map((s) => <button key={s} type="button" className="ch-chip" aria-label={`Stop comparing with ${s}`} onClick={() => setOthers((o) => o.filter((x) => x !== s))}>{s}<i aria-hidden="true">×</i></button>)}
              </div>
              {others.length >= MOST && <p className="dim small">Up to {MOST} at a time.</p>}
            </section>
            <section>
              <h3>Style</h3>
              <Segments label="Chart style" value={options.candles ? "candles" : "line"} onChange={(v) => change({ candles: v === "candles" })} options={[["line", "Line"], ["candles", "Candles"]] as const} />
              <p className="dim small">{versus ? "Comparisons are always lines." : "Candles show the open, high, low and close of each period. A hollow one closed higher than it opened."}</p>
            </section>
            <section>
              <h3>Add to the chart</h3>
              {option("volume", "Volume", "How many shares changed hands")}
              {option("a50", "50-day average", "The average price of the last 50 trading days", versus ? "Not shown while comparing" : undefined)}
              {option("a200", "200-day average", "The same over 200 trading days, a slower trend", versus ? "Not shown while comparing" : undefined)}
              {option("rsi", "RSI", "Speed of recent price moves, 0 to 100. Over 70 is often called overbought, under 30 oversold", intraday ? "Shown for 1 month and longer" : undefined)}
              {option("dividends", "Dividends", "Marks the days the shares began trading without the next payment", versus ? "Not shown while comparing" : undefined)}
              {option("log", "Log scale", "Equal steps are equal percentages, which suits long periods", intraday || !(range === "5Y" || range === "MAX") ? "Shown for 5 years and longer" : undefined)}
            </section>
            {(active > 0 || versus) && <button type="button" onClick={() => { change(PLAIN); setOthers([]); }}>Back to the simple chart</button>}
          </div>
        )}
      </div>
    </div>
    {versus && <div className="ch-chips">{others.map((s) => <button key={s} type="button" className="ch-chip" aria-label={`Stop comparing with ${s}`} onClick={() => setOthers((o) => o.filter((x) => x !== s))}>{s}<i aria-hidden="true">×</i></button>)}</div>}
    {problems.map((p) => <p key={String(p)} className="dim small" role="status">{p}</p>)}
    {main.error ? <p className="notice" role="alert">{main.error} <button onClick={main.retry}>Try again</button></p>
      : !chart ? <div className="plot" />
      : !view || !drawn ? <div className="plot"><p className="notice">No price history for this range yet.</p></div>
      : <Plot key={shown} count={view.t.length} lines={drawn.lines} candles={view.candles} panels={drawn.panels} marks={drawn.marks} area={!view.versus && !view.candles} reference={view.versus ? null : chart.previousClose}
          named={view.versus} log={log ? (view.versus ? "ratio" : "price") : false} format={swing} axis={axis} readout={readout} loading={shown !== range} height={full ? Math.max(innerHeight < 500 ? 180 : 260, innerHeight - (innerHeight < 500 ? 150 : innerWidth < 640 ? 295 : 250) - drawn.panels.length * 90) : undefined}
          label={`Price of ${name ?? symbol} from ${label(view.t[0], true)} to ${label(view.t.at(-1)!, true)}.`} />}
    {view && view.joined > 1 && <p className="dim small">Each candle covers {view.joined} {{ "5m": "five-minute steps", "15m": "fifteen-minute steps", "1d": "trading days", "1wk": "weeks", "1mo": "months" }[plan.bars[0] as string] ?? "periods"}, to keep them wide enough to read.</p>}
    {!versus && (options.a50 || options.a200) && plan.past[0] === "1wk" && <p className="dim small">Over 5 years and longer the averages use weekly prices: 10 weeks is about 50 trading days and 40 weeks about 200.</p>}
  </>;
  return (
    <div ref={box}>
      {full ? <><div className="plot" /><dialog ref={dialog} className="ch-full" aria-label={`${name ?? symbol} price chart`} onClose={() => setFull(false)}><h2>{name ?? symbol} {name && <span className="dim">{symbol}</span>}</h2>{body}</dialog></> : body}
    </div>
  );
}
