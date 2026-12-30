import { useId, useMemo, type ReactNode } from "react";
import type { Value } from "../../../shared/types.ts";
import { fixed } from "../format.ts";
import { ticks, useWidth } from "../useWidth.ts";
import { logTicks, spread } from "./math.ts";
import { useReader } from "./useReader.ts";
import "./chart.css";

/** `color` is a class from chart.css: ch-main, ch-1 to ch-6. */
export type Line = { id: string; name: string; values: Value[]; color: string; thin?: boolean };
export type Panel = { id: string; title: string; values: Value[]; kind: "bars" | "line"; format: (v: Value) => string; bounds?: [number, number]; guides?: number[] };
type Props = {
  count: number; lines: Line[]; label: string; axis: (i: number) => string; readout: (at: number | null, gap: { from: number; to: number } | null) => ReactNode;
  format?: (v: number) => string;
  candles?: { o: number[]; h: number[]; l: number[]; c: number[] };
  panels?: Panel[]; marks?: { at: number; text: string }[];
  /** Fade under the first line. Only for a single line. */
  area?: boolean;
  /** Dashed line at one value, such as yesterday's close. */
  reference?: Value;
  /** "ratio" is for changes stored as 0.25, which need 1 added before taking a log. */
  log?: false | "price" | "ratio";
  /** Writes each line's name at its right end, with the axis numbers inside on the left. */
  named?: boolean;
  dots?: boolean; loading?: boolean; height?: number; hint?: string;
};

const plain = (span: number) => (v: number) => (v === 0 ? "0" : v >= 1000 ? v.toLocaleString("en-US") : fixed(v, v < 10 ? 2 : span < 8 ? 1 : 0));
const path = (values: Value[], x: (i: number) => number, y: (v: number) => number) => {
  let pen = "M";
  return values.map((v, i) => { if (v === null) { pen = "M"; return ""; } const d = `${pen}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = "L"; return d; }).join("");
};
const TOP = 10, BOTTOM = 26, GAP = 26, PANEL = 64;

/** Lines or candles over time with optional panels underneath, all read with one shared cross line. */
export function Plot(props: Props) {
  const { count, lines, label, axis, readout, format, candles, panels = [], marks = [], area, reference = null, log = false, named, dots, loading, hint } = props;
  const [box, width] = useWidth<HTMLDivElement>(), fill = useId();
  // Named lines end in their names on the right, so their scale stands on the left, clear of the lines.
  const left = useMemo(() => {
    if (!named) return 0;
    let low = 0, high = 0;
    for (const l of lines) for (const v of l.values) if (v !== null) { if (v < low) low = v; if (v > high) high = v; }
    const write = format ?? plain(high - low);
    return 12 + 7 * Math.max(write(low).length, write(high).length);
  }, [named, lines, format]);
  const right = named ? 62 : 58, w = Math.max(10, width - left - right), band = !!candles || panels.some((p) => p.kind === "bars");
  const main = (props.height ?? (width < 520 ? 260 : 340)) - TOP - BOTTOM, height = TOP + main + panels.length * (GAP + PANEL) + BOTTOM;
  const { at, anchor, x, handlers } = useReader(count, w, band);
  const gap = at !== null && anchor !== null && at !== anchor ? { from: Math.min(at, anchor), to: Math.max(at, anchor) } : null;

  const { y, still, panelY } = useMemo(() => {
    const known = lines.flatMap((l) => l.values).concat(candles?.h ?? [], candles?.l ?? [], reference).filter((v): v is number => v !== null && Number.isFinite(v));
    let low = Math.min(...known), high = Math.max(...known);
    if (!known.length) { low = 0; high = 1; }
    const shift = log === "ratio" ? 1 : 0, onLog = log !== false && low + shift > 0;
    if (onLog) { low = (low + shift) * 0.95 - shift; high = (high + shift) * 1.05 - shift; }
    else { const pad = (high - low) * 0.06 || Math.abs(high) * 0.01 || 1, keep = low >= 0 && !named; low -= pad; high += pad; if (keep) low = Math.max(0, low); }
    const scale = onLog ? (v: number) => Math.log10(v + shift) : (v: number) => v;
    const y = (v: number) => TOP + main - ((scale(v) - scale(low)) / (scale(high) - scale(low))) * main;
    const grid = onLog ? logTicks(low + shift, high + shift).map((v) => Number((v - shift).toPrecision(6))) : ticks(low, high, 6);
    const write = format ?? plain(high - low);
    const bodies = panels.map((p, k) => {
      const top = TOP + main + k * (GAP + PANEL) + GAP, seen = p.values.filter((v): v is number => v !== null);
      const [a, b] = p.bounds ?? [0, Math.max(1, ...seen)];
      return { top, y: (v: number) => top + PANEL - ((v - a) / (b - a)) * PANEL, peak: b };
    });
    const slot = w / Math.max(1, count);
    // A few points (years) are labelled at even steps back from the newest; many are labelled at even distances.
    const few = count <= 60 && !band, room = Math.max(52, axis(count - 1).length * 10), every = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(w / room)))), labels = Math.max(2, Math.min(6, Math.floor(w / 90)));
    const labelled = (few ? Array.from({ length: count }, (_, i) => i).filter((i) => (count - 1 - i) % every === 0) : Array.from({ length: labels }, (_, i) => Math.round(((i + 0.5) / labels) * (count - 1)))).filter((i, k, all) => !k || axis(i) !== axis(all[k - 1]));
    const ends = named ? lines.map((l) => { const i = l.values.findLastIndex((v) => v !== null); return i < 0 ? null : { line: l, y: y(l.values[i]!) }; }).filter((e) => e !== null) : [];
    const placed = spread(ends.map((e) => e.y), 15, TOP + 4, TOP + main);
    return {
      y, panelY: bodies,
      still: width > 0 && (
        <g>
          {area && <defs><linearGradient id={fill} x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="fade-a" /><stop offset="1" className="fade-b" /></linearGradient></defs>}
          {grid.map((v) => <line key={v} className={named && v === 0 ? "base" : "grid"} x1={0} x2={w} y1={y(v)} y2={y(v)} />)}
          {reference !== null && <line className="reference" x1={0} x2={w} y1={y(reference)} y2={y(reference)} />}
          {area && lines[0] && <path d={`${path(lines[0].values, x, y)}L${x(count - 1)},${TOP + main}L${x(0)},${TOP + main}Z`} fill={`url(#${fill})`} />}
          {candles && candles.c.map((c, i) => {
            const rose = c >= candles.o[i], a = y(Math.max(c, candles.o[i])), tall = Math.max(1, Math.abs(y(c) - y(candles.o[i]))), wide = Math.max(1, Math.min(12, slot * 0.7));
            return <g key={i} className={rose ? "ch-rose" : "ch-fell"}><path d={`M${x(i).toFixed(1)},${y(candles.h[i]).toFixed(1)}V${y(candles.l[i]).toFixed(1)}`} /><rect x={x(i) - wide / 2} y={a} width={wide} height={tall} /></g>;
          })}
          {lines.map((l) => (
            <g key={l.id} className={l.color}>
              <path d={path(l.values, x, y)} className={l.thin ? "ch-line ch-thin" : "ch-line"} />
              {l.values.map((v, i) => v !== null && (dots || (l.values[i - 1] ?? null) === null && (l.values[i + 1] ?? null) === null) && <circle key={i} className="ch-dot" cx={x(i)} cy={y(v)} r={dots ? 3 : 2} />)}
            </g>
          ))}
          {grid.map((v) => <text key={v} x={named ? -8 : w + 8} y={y(v) + 4} textAnchor={named ? "end" : undefined}>{write(v)}</text>)}
          {ends.map((e, k) => <g key={e.line.id} className={e.line.color}><circle className="ch-dot" cx={w + 9} cy={placed[k]} r={4} /><text className="ch-name" x={w + 17} y={placed[k] + 4}>{e.line.name}</text></g>)}
          {marks.map((m) => <g key={m.at}><circle className="ch-mark" cx={x(m.at)} cy={TOP + main - 8} r={marks.length > w / 18 ? 2.5 : 7} />{marks.length <= w / 18 && <text className="ch-mark-text" x={x(m.at)} y={TOP + main - 4.5} textAnchor="middle">{m.text}</text>}</g>)}
          {panels.map((p, k) => (
            <g key={p.id}>
              <text x={0} y={bodies[k].top - 7}>{p.title}</text>
              <line className="grid" x1={0} x2={w} y1={bodies[k].top + PANEL} y2={bodies[k].top + PANEL} />
              {p.guides?.map((g) => <g key={g}><line className="reference" x1={0} x2={w} y1={bodies[k].y(g)} y2={bodies[k].y(g)} /><text x={w + 8} y={bodies[k].y(g) + 4}>{g}</text></g>)}
              {p.kind === "bars" ? <>
                <text x={w + 8} y={bodies[k].top + 8}>{p.format(bodies[k].peak)}</text>
                <path className="ch-volume" d={p.values.map((v, i) => (v ? `M${(x(i) - Math.max(0.6, slot * 0.7) / 2).toFixed(1)},${(bodies[k].top + PANEL).toFixed(1)}V${bodies[k].y(v).toFixed(1)}h${Math.max(0.6, slot * 0.7).toFixed(1)}V${(bodies[k].top + PANEL).toFixed(1)}Z` : "")).join("")} />
              </> : <g className="ch-main"><path className="ch-line ch-thin" d={path(p.values, x, bodies[k].y)} /></g>}
            </g>
          ))}
          {labelled.map((i) => <text key={i} x={x(i)} y={height - 6} textAnchor={few && i === 0 ? "start" : few && i === count - 1 && !named ? "end" : "middle"}>{axis(i)}</text>)}
        </g>
      ),
    };
    // x follows count, w and band, so those stand in for it.
  }, [lines, candles, panels, marks, area, reference, log, named, dots, format, axis, count, w, band, main, width]);

  const cross = (i: number, name: string) => (
    <g>
      <line className={name} x1={x(i)} x2={x(i)} y1={TOP} y2={height - BOTTOM} />
      {lines.map((l) => { const v = l.values[i] ?? null; return v !== null && <g key={l.id} className={l.color}><circle className="ch-dot ch-ring" cx={x(i)} cy={y(v)} r={l.thin ? 3.5 : 5} /></g>; })}
      {candles && <circle className="dot" cx={x(i)} cy={y(candles.c[i])} r={4} />}
      {panels.map((p, k) => { const v = p.values[i] ?? null; return p.kind === "line" && v !== null && <circle key={p.id} className="dot" cx={x(i)} cy={panelY[k].y(v)} r={3.5} />; })}
    </g>
  );
  const lead = candles?.c ?? lines[0]?.values, rose = gap && lead ? (lead[gap.to] ?? 0) >= (lead[gap.from] ?? 0) : true;
  return (
    <div ref={box} className={loading ? "plot ch-plot ch-waiting" : "plot ch-plot"}>
      <div className="ch-readout" aria-live="polite">{readout(at, gap)}</div>
      {hint !== "" && <p className="dim small ch-hint">{hint ?? <><span className="with-mouse">Press and drag to compare two dates.</span><span className="with-touch">Use two fingers to compare two dates.</span></>}</p>}
      {width > 0 && (
        <svg width={width - left} height={height} style={left ? { marginLeft: left, overflow: "visible" } : undefined} tabIndex={0} role="img" aria-label={`${label} Use the arrow keys to read values and hold Shift to compare two dates.`} {...handlers}>
          {still}
          {gap && <rect className={rose ? "span-up" : "span-down"} x={x(gap.from)} y={TOP} width={x(gap.to) - x(gap.from)} height={height - BOTTOM - TOP} />}
          {anchor !== null && cross(anchor, "pinned")}
          {at !== null && cross(at, "cross")}
        </svg>
      )}
    </div>
  );
}
