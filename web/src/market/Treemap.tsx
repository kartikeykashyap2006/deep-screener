// The heat map drawing itself. Memoised, so moving the mouse over 500 boxes never redraws them.
import { memo } from "react";
import type { Value } from "../../../shared/types.ts";
import { NONE, percent } from "../format.ts";
import { shade, type Row, type Shade } from "./heat.ts";
import type { Branch, Leaf } from "./treemap.ts";

/** Bold capitals are roughly 0.7 as wide as they are tall. */
const fit = (text: string, w: number, h: number, most: number) => Math.min(most, h, (w - 8) / (text.length * 0.7));
const cut = (text: string, w: number, size = 12.5) => { const n = Math.floor((w - 8) / (size * 0.56)); return n >= text.length ? text : n < 4 ? "" : `${text.slice(0, n - 1).trimEnd()}…`; };
/** A short signed percentage. Tiny moves read 0.0%, not -0.0%. */
export const signed = (v: Value | undefined) => (v == null ? NONE : Math.abs(v) < 0.0005 ? "0.0%" : percent(v, Math.abs(v) >= 1 ? 0 : 1, true));

const Cell = ({ leaf: { item, x, y, w, h }, value, steps }: { leaf: Leaf<Row>; value: Value; steps: Shade["steps"] }) => {
  const size = fit(item.symbol, w, h * 0.42, 30), change = signed(value);
  const small = fit(change, w, h * 0.28, Math.max(10, size * 0.6)), both = size >= 9 && small >= 9;
  const alone = fit(item.symbol, w, h * 0.8, 14);
  return (
    <g className={shade(value, steps)} data-i={item.i}>
      <rect className="cell" x={x} y={y} width={w} height={h} />
      {(both || alone >= 8) && <text className="cell-text name" x={x + w / 2} y={y + h / 2 + (both ? -size * 0.1 : alone * 0.35)} style={{ fontSize: both ? size : alone }}>{item.symbol}</text>}
      {both && <text className="cell-text" x={x + w / 2} y={y + h / 2 + small * 1.15} style={{ fontSize: small }}>{change}</text>}
    </g>
  );
};

export const Treemap = memo(function Treemap({ branches, width, height, values, steps, label }: { branches: Branch<Row>[]; width: number; height: number; values: Value[] | undefined; steps: Shade["steps"]; label: string }) {
  const draw = (b: Branch<Row>, depth: number) => (
    <g key={b.name}>
      {b.header > 0 && <g data-group={depth ? undefined : b.name}><rect className="back" x={b.x} y={b.y} width={b.w} height={b.header} /><text className={depth ? "sub" : "head"} x={b.x + 4} y={b.y + b.header - 4}>{cut(b.name, b.w, depth ? 11 : 12.5)}</text></g>}
      {b.children.map((c) => draw(c, depth + 1))}
      {b.leaves.map((l) => <Cell key={l.item.i} leaf={l} value={values?.[l.item.i] ?? null} steps={steps} />)}
    </g>
  );
  return <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>{branches.map((b) => draw(b, 0))}</svg>;
});
