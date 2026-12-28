// A line chart over time with an optional usual range, middle line and reference line. Gaps stay gaps.
import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { Value } from "../../../shared/types.ts";
import { ticks, useWidth } from "../useWidth.ts";

export type Series = { name: string; values: Value[] };
type Props = {
  name: string; times: number[]; series: Series[]; format: (v: Value) => string; tick?: (v: number) => string;
  band?: [Value, Value]; middle?: Value; mark?: { at: number; name: string }; tall?: number;
  /** Values above this run off the top, so one odd year doesn't flatten the rest. */
  limit?: number; fromZero?: boolean; when?: (time: number) => string; note?: ReactNode;
};
const monthYear = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export function Lines({ name, times, series, format, tick = format, band, middle, mark, tall, limit = Infinity, fromZero, when = monthYear, note }: Props) {
  const [box, width] = useWidth<HTMLElement>(), [at, setAt] = useState<number | null>(null);
  const known = series.flatMap((s) => s.values).filter((v) => v !== null);
  if (times.length < 2 || known.length < 2) return <p className="notice">Not enough history to draw {name.toLowerCase()} yet.</p>;

  const height = tall ?? (width < 520 ? 220 : 280), right = 58, bottom = 24, top = 10, w = Math.max(10, width - right), h = height - top - bottom;
  const inView = [...known.map((v) => Math.min(v, limit)), ...(band ?? []), middle ?? null, mark?.at ?? null].filter((v) => v !== null);
  let low = Math.min(...inView, fromZero ? 0 : Infinity), high = Math.max(...inView, fromZero ? 0 : -Infinity);
  const pad = (high - low) * 0.06 || Math.abs(high) * 0.1 || 1;
  high += pad; low = low >= 0 ? Math.max(0, low - (fromZero ? 0 : pad)) : low - pad;
  const first = times[0], span = times.at(-1)! - first || 1;
  const x = (i: number) => ((times[i] - first) / span) * w, y = (v: number) => top + h - ((Math.min(v, high) - low) / (high - low)) * h;
  const path = (values: Value[]) => values.map((v, i) => (v === null ? "" : `${i && values[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}${values[i - 1] == null && values[i + 1] == null ? "h0.1" : ""}`)).join("");
  const last = times.findLastIndex((_, i) => series.some((s) => s.values[i] !== null)), shown = at ?? last;
  // Label whole years at even steps, or months when the line is short.
  const count = Math.max(2, Math.min(7, Math.floor(w / 80))), from = new Date(first).getUTCFullYear() + 1, whole = new Date(times.at(-1)!).getUTCFullYear() - from + 1, every = Math.max(1, Math.ceil(whole / count));
  const labels = whole >= 3 ? Array.from({ length: Math.ceil(whole / every) }, (_, i) => Date.UTC(from + i * every, 0, 1)) : Array.from({ length: count }, (_, i) => first + ((i + 0.5) / count) * span);
  const cut = known.some((v) => v > limit);

  const under = (e: PointerEvent<SVGSVGElement>) => {
    const t = first + (Math.max(0, Math.min(w, e.clientX - e.currentTarget.getBoundingClientRect().left)) / w) * span;
    let best = 0;
    times.forEach((v, i) => { if (Math.abs(v - t) < Math.abs(times[best] - t)) best = i; });
    setAt(best);
  };
  const key = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) { e.preventDefault(); setAt(Math.max(0, Math.min(times.length - 1, shown + step))); } else if (e.key === "Escape") setAt(null);
  };
  return (
    <figure ref={box} className="stk-lines">
      <figcaption className="readout" aria-live="polite">
        {series.map((s, i) => <span key={s.name} className="stk-key">{series.length > 1 && <i className={`stk-swatch stk-c${i + 1}`} />}<b>{format(s.values[shown])}</b> <span className="dim">{s.name}</span></span>)} <span className="dim">{when(times[shown])}</span>
      </figcaption>
      {width > 0 && (
        <svg width={width} height={height} tabIndex={0} role="img" aria-label={`${name}, ${when(first)} to ${when(times.at(-1)!)}. Use the arrow keys to read values.`}
          onPointerMove={under} onPointerDown={under} onPointerLeave={() => setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}>
          {band?.[0] != null && band[1] != null && <rect className="stk-band" x={0} width={w} y={y(band[1])} height={Math.max(1, y(band[0]) - y(band[1]))} />}
          {ticks(low, high, 4).filter((v) => v <= high).map((v) => <g key={v}><line className="grid" x1={0} x2={w} y1={y(v)} y2={y(v)} /><text x={w + 8} y={y(v) + 4}>{tick(v)}</text></g>)}
          {mark && <g><line className="reference" x1={0} x2={w} y1={y(mark.at)} y2={y(mark.at)} /><text x={4} y={y(mark.at) - 5}>{mark.name}</text></g>}
          {middle != null && <line className="stk-middle" x1={0} x2={w} y1={y(middle)} y2={y(middle)} />}
          {series.map((s, i) => <path key={s.name} d={path(s.values)} className={`line ${series.length > 1 ? `stk-c${i + 1}` : ""}`} strokeLinecap="round" />)}
          {labels.map((t) => <text key={t} x={Math.max(16, ((t - first) / span) * w)} y={height - 6} textAnchor="middle">{whole >= 3 ? new Date(t).getUTCFullYear() : monthYear(t)}</text>)}
          {at !== null && <line className="cross" x1={x(at)} x2={x(at)} y1={top} y2={top + h} />}
          {at !== null && series.map((s, i) => s.values[at] !== null && <circle key={s.name} className={`dot ${series.length > 1 ? `stk-c${i + 1}` : ""}`} cx={x(at)} cy={y(s.values[at]!)} r={4.5} />)}
        </svg>
      )}
      {(note || cut) && <p className="dim small">{note}{cut && ` Values above ${format(limit)} run off the top.`}</p>}
    </figure>
  );
}
