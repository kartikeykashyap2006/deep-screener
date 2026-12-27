// Small pieces shared by the earnings, insiders, filings and news tabs.
import { useState } from "react";
import type { Value } from "../../../shared/types.ts";
import { ticks, useWidth } from "../useWidth.ts";
import "./live.css";

/** Only web addresses may be opened, whatever a feed or filing says. */
export const safeUrl = (url: string) => (/^https?:\/\//i.test(url) ? url : undefined);
export const Unavailable = ({ reason }: { reason: string }) => <p className="notice">Not available here yet. {reason}</p>;
export const More = ({ left, onClick }: { left: number; onClick: () => void }) => (left > 0 ? <button type="button" className="lv-more" onClick={onClick}>Show {Math.min(50, left)} more</button> : null);
export const agoDays = (iso: string, now = Date.now()) => Math.round((now - Date.parse(`${iso}T12:00:00Z`)) / 864e5);

type Series = { name: string; className: string; values: Value[] };
/** Bars in pairs, one pair for each label. `apart`: the second series hangs below the line. */
export function PairBars({ title, labels, axis, series, apart = false, tick, readout }: { title: string; labels: string[]; axis: string[]; series: [Series, Series]; apart?: boolean; tick: (v: Value) => string; readout: (i: number) => string }) {
  const [box, width] = useWidth<HTMLDivElement>(), [at, setAt] = useState<number | null>(null);
  const shapes = series.map((s, n) => ({ ...s, values: s.values.map((v) => (v !== null && apart && n ? -v : v)) }));
  const known = shapes.flatMap((s) => s.values.filter((v) => v !== null)), n = labels.length;
  if (!known.length) return null;
  const height = width < 520 ? 200 : 240, right = 62, bottom = 24, top = 8, w = Math.max(10, width - right), h = height - top - bottom;
  const low = Math.min(0, ...known), high = Math.max(0, ...known), marks = ticks(low, high, 4), min = Math.min(low, marks[0]), max = Math.max(high, marks.at(-1)!);
  const y = (v: number) => top + h - ((v - min) / (max - min || 1)) * h, slot = w / n, bar = Math.min(34, (slot * 0.76) / (apart ? 1 : 2)), every = Math.ceil(n / Math.max(1, Math.floor(w / 62)));
  const shown = at ?? n - 1;
  return (
    <figure ref={box} className="plot bars">
      <div className="lv-key small">{series.map((s) => <span key={s.name} className={s.className}>{s.name}</span>)}</div>
      <figcaption className="readout" aria-live="polite">{readout(shown)}</figcaption>
      {width > 0 && (
        <svg width={width} height={height} role="group" aria-label={title} onPointerLeave={() => setAt(null)}>
          {marks.map((v) => <g key={v}><line className="grid" x1={0} x2={w} y1={y(v)} y2={y(v)} /><text x={w + 8} y={y(v) + 4}>{tick(apart ? Math.abs(v) : v)}</text></g>)}
          {labels.map((l, i) => (
            <g key={l} tabIndex={0} role="img" aria-label={readout(i)} className={at === i ? "lv-on" : undefined} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}>
              <rect className="lv-slot" x={slot * i} y={top} width={slot} height={h} />
              {shapes.map((s, k) => {
                const v = s.values[i];
                if (v === null || v === 0) return null;
                const x = slot * (i + 0.5) + (apart ? -bar / 2 : k ? 1 : -bar - 1);
                return <rect key={s.name} className={`lv-fill ${s.className}`} x={x} width={bar} y={Math.min(y(v), y(0))} height={Math.max(1, Math.abs(y(v) - y(0)))} rx={2} />;
              })}
            </g>
          ))}
          <line className="base" x1={0} x2={w} y1={y(0)} y2={y(0)} />
          {axis.map((l, i) => ((n - 1 - i) % every === 0 ? <text key={i} x={slot * (i + 0.5)} y={height - 6} textAnchor="middle">{l}</text> : null))}
        </svg>
      )}
    </figure>
  );
}
