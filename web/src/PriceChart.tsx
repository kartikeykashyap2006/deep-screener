import { useId } from "react";
import type { Chart } from "../../shared/types.ts";
import { dateLabel, logTicks } from "./chart/math.ts";
import { useReader } from "./chart/useReader.ts";
import { compare } from "./compare.ts";
import { fixed, percent } from "./format.ts";
import { ticks, useWidth } from "./useWidth.ts";

export function PriceChart({ chart, log, loading }: { chart: Chart; log: boolean; loading: boolean }) {
  const { points, range, previousClose } = chart;
  const [box, width] = useWidth<HTMLDivElement>(), fill = useId();
  const height = width < 520 ? 260 : 340, right = 58, bottom = 26, top = 10;
  const w = Math.max(10, width - right), h = height - bottom - top;
  const { at, anchor, x, handlers } = useReader(points.length, w);
  // The box stays even without prices, so its width is still being measured when they arrive.
  if (points.length < 2) return <div ref={box} className="plot"><p className="notice">No price history for this range yet.</p></div>;

  const label = dateLabel(range);
  const values = points.map((p) => p[1]).concat(previousClose ?? []);
  let low = Math.min(...values), high = Math.max(...values);
  const scale = log ? Math.log10 : (n: number) => n;
  if (log) { low *= 0.95; high *= 1.05; } else { const pad = (high - low) * 0.06 || high * 0.01; low = Math.max(0, low - pad); high += pad; }
  const y = (v: number) => top + h - ((scale(v) - scale(low)) / (scale(high) - scale(low))) * h;
  const marks = log ? logTicks(low, high) : ticks(low, high, 6);
  const line = points.map(([, v], i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const count = Math.max(2, Math.min(6, Math.floor(w / 90)));
  const labels = Array.from({ length: count }, (_, i) => Math.round(((i + 0.5) / count) * (points.length - 1)));

  const start = previousClose ?? points[0][1], here = points[at ?? points.length - 1], gain = here[1] / start - 1;
  const gap = anchor !== null && at !== null && anchor !== at ? compare(points, anchor, at) : null;
  return (
    <div ref={box} className="plot" style={{ opacity: loading ? 0.5 : 1 }}>
      {gap ? (
        <p className="readout" aria-live="polite">
          <b className={gap.change >= 0 ? "up" : "down"}>{percent(gap.ratio, 2, true)}</b> <span className={gap.change >= 0 ? "up" : "down"}>({gap.change > 0 ? "+" : ""}{fixed(gap.change)})</span>{" "}
          <span>{fixed(gap.start)} → {fixed(gap.end)}</span> <span className="dim">{label(points[gap.from][0], true)} to {label(points[gap.to][0], true)}{gap.days > 0 && `, ${gap.days.toLocaleString("en-US")} ${gap.days === 1 ? "day" : "days"}`}</span>
        </p>
      ) : <p className="readout" aria-live="polite">
        <b>{fixed(here[1])}</b> <span className={gain >= 0 ? "up" : "down"}>{percent(gain, 2, true)}</span> <span className="dim">{at === null ? `over this range (${label(points[0][0], true)} on)` : label(here[0], true)}</span>
      </p>}
      <p className="dim small"><span className="with-mouse">Press and drag to compare two dates.</span><span className="with-touch">Use two fingers to compare two dates.</span></p>
      {width > 0 && (
        <svg width={width} height={height} tabIndex={0} role="img" aria-label={`Price from ${label(points[0][0], true)} to ${label(points.at(-1)![0], true)}. Use the arrow keys to read values and hold Shift to compare two dates.`} {...handlers}>
          <defs><linearGradient id={fill} x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="fade-a" /><stop offset="1" className="fade-b" /></linearGradient></defs>
          {marks.map((v) => <g key={v}><line className="grid" x1={0} x2={w} y1={y(v)} y2={y(v)} /><text x={w + 8} y={y(v) + 4}>{v >= 1000 ? v.toLocaleString("en-US") : fixed(v, v < 10 ? 2 : high - low < 8 ? 1 : 0)}</text></g>)}
          {previousClose !== null && <line className="reference" x1={0} x2={w} y1={y(previousClose)} y2={y(previousClose)} />}
          <path d={`${line}L${w},${top + h}L0,${top + h}Z`} fill={`url(#${fill})`} />
          {gap && <rect className={gap.change >= 0 ? "span-up" : "span-down"} x={x(gap.from)} y={top} width={x(gap.to) - x(gap.from)} height={h} />}
          <path d={line} className="line" />
          {labels.map((i) => <text key={i} x={x(i)} y={height - 6} textAnchor="middle">{label(points[i][0])}</text>)}
          {anchor !== null && <g><line className="pinned" x1={x(anchor)} x2={x(anchor)} y1={top} y2={top + h} /><circle className="dot" cx={x(anchor)} cy={y(points[anchor][1])} r={5} /></g>}
          {at !== null && <g><line className="cross" x1={x(at)} x2={x(at)} y1={top} y2={top + h} /><circle className="dot" cx={x(at)} cy={y(here[1])} r={5} /></g>}
        </svg>
      )}
    </div>
  );
}
