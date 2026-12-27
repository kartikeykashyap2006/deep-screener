import { useState } from "react";
import type { Value } from "../../shared/types.ts";
import { ticks, useWidth } from "./useWidth.ts";

const brief = (label: string) => (label.startsWith("FY ") ? label.slice(3) : label.replace(" 20", " '"));
type Props = {
  name: string; labels: string[]; values: Value[]; format: (v: Value) => string; tick: (v: Value) => string;
  /** A second set of bars beside the first. */
  also?: { name: string; values: Value[] }; small?: boolean;
};
export function Bars({ name, labels, values, format, tick, also, small }: Props) {
  const [box, width] = useWidth<HTMLElement>(), [at, setAt] = useState<number | null>(null);
  const sets = also ? [values, also.values] : [values], known = sets.flat().filter((v) => v !== null);
  if (!known.length) return <p className="notice">The company doesn't report {name.toLowerCase()}.</p>;
  const lastKnown = labels.findLastIndex((_, i) => sets.some((s) => s[i] !== null)), shown = at ?? lastKnown;
  const height = small ? 150 : width < 520 ? 200 : 240, right = small ? 46 : 62, bottom = 24, top = 8, w = Math.max(10, width - right), h = height - top - bottom;
  const low = Math.min(0, ...known), high = Math.max(0, ...known), marks = ticks(low, high, small ? 3 : 4);
  const min = Math.min(low, marks[0]), max = Math.max(high, marks.at(-1)!);
  const y = (v: number) => top + h - ((v - min) / (max - min || 1)) * h;
  const slot = w / values.length, group = Math.min(also ? 56 : 44, slot - Math.min(slot * 0.25, 8)), bar = group / sets.length, every = Math.ceil(values.length / Math.max(1, Math.floor(w / 62)));
  const shape = (v: number, l: number, wide: number) => {
    const a = Math.min(y(v), y(0)), tall = Math.max(1, Math.abs(y(v) - y(0))), r = Math.min(3, wide / 2, tall);
    return v < 0 ? `M${l},${a}h${wide}v${tall - r}q0,${r} ${-r},${r}h${2 * r - wide}q${-r},0 ${-r},${-r}Z` : `M${l},${a + tall}v${r - tall}q0,${-r} ${r},${-r}h${wide - 2 * r}q${r},0 ${r},${r}v${tall - r}Z`;
  };
  const read = (i: number) => (also ? `${name} ${format(values[i])}, ${also.name.toLowerCase()} ${format(also.values[i])}` : format(values[i]));
  return (
    <figure ref={box} className={`plot bars${small ? " stk-small" : ""}`}>
      <figcaption className="readout" aria-live="polite">
        {also ? <>{[[name, values], [also.name, also.values] as const].map(([n, v], i) => <span key={n as string} className="stk-key"><i className={`stk-swatch stk-c${i + 1}`} /><b>{format((v as Value[])[shown])}</b> <span className="dim">{n as string}</span></span>)} <span className="dim">{labels[shown]}</span></>
          : <><b>{format(values[shown])}</b> <span className="dim">{name}, {labels[shown]}</span></>}
      </figcaption>
      {width > 0 && (
        <svg width={width} height={height} role="group" aria-label={`${name}${also ? ` and ${also.name.toLowerCase()}` : ""} by period`} onPointerLeave={() => setAt(null)}>
          {marks.map((v) => <g key={v}><line className="grid" x1={0} x2={w} y1={y(v)} y2={y(v)} /><text x={w + 8} y={y(v) + 4}>{tick(v)}</text></g>)}
          {labels.map((l, i) => {
            const empty = sets.every((s) => s[i] === null);
            return (
              <g key={i} tabIndex={empty ? -1 : 0} role="img" aria-label={`${l}: ${read(i)}`} className={shown === i && at !== null ? "bar on" : "bar"}
                onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}>
                <rect x={slot * i} y={top} width={slot} height={h} fill="transparent" />
                {sets.map((s, n) => s[i] !== null && <path key={n} className={also ? `stk-c${n + 1}` : undefined} d={shape(s[i]!, slot * (i + 0.5) - group / 2 + n * bar, Math.max(1, bar - (also ? 1 : 0)))} />)}
              </g>
            );
          })}
          <line className="base" x1={0} x2={w} y1={y(0)} y2={y(0)} />
          {labels.map((l, i) => ((labels.length - 1 - i) % every === 0 ? <text key={i} x={slot * (i + 0.5)} y={height - 6} textAnchor="middle">{brief(l)}</text> : null))}
        </svg>
      )}
    </figure>
  );
}
