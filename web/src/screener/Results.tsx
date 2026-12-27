// Two other ways to read the results: a list made for phones, and small charts of ten years or more.
import type { ReactNode } from "react";
import { METRIC } from "../../../shared/metrics.ts";
import type { ScreenerData, SeriesHistory, Value } from "../../../shared/types.ts";
import { Cell } from "../MetricTable.tsx";
import { Link } from "../nav.tsx";
import { isText, seriesOf, TEXT } from "../screens.ts";
import { show, Star } from "../ui.tsx";

const label = (id: string) => (isText(id) ? TEXT[id] : METRIC[id].short);

export function PhoneList({ data, rows, first, second, badges, selected, onSelect }: { data: ScreenerData; rows: number[]; first: { id: string; name: string; render?: (row: number) => ReactNode }; second: string; badges?: Map<string, string>; selected: Set<string>; onSelect: (symbol: string) => void }) {
  return (
    <ul className="scr-list">
      {rows.map((r) => {
        const symbol = data.symbol[r], badge = badges?.get(symbol);
        return (
          <li key={symbol} className={selected.has(symbol) ? "picked" : undefined}>
            <label className="mt-pick"><input type="checkbox" checked={selected.has(symbol)} onChange={() => onSelect(symbol)} aria-label={`Select ${symbol}`} /></label>
            <Link to={`/stock/${symbol}`}><b>{symbol} {badge && <em className="mt-badge">{badge}</em>}</b><span>{data.name[r]}</span></Link>
            <span className="scr-figures"><b>{first.render ? first.render(r) : <Cell data={data} id={first.id} row={r} />}</b>{second !== first.id && <span>{label(second)} <Cell data={data} id={second} row={r} /></span>}</span>
            <Star symbol={symbol} />
          </li>
        );
      })}
    </ul>
  );
}

const W = 220, H = 64;
function MiniBars({ values, name, kind }: { values: Value[]; name: string; kind: NonNullable<ReturnType<typeof seriesOf>>["kind"] }) {
  const line = values.slice(0, 15).reverse(), known = line.filter((v): v is number => v !== null);
  if (known.length < 2) return <p className="scr-nochart dim small">No yearly figures</p>;
  const high = Math.max(0, ...known), low = Math.min(0, ...known), y = (v: number) => ((high - v) / (high - low || 1)) * H, step = W / line.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${name}, last ${line.length} fiscal years, from ${show(known[0], kind)} to ${show(known.at(-1), kind)}`}>
      <line className="base" x1={0} x2={W} y1={y(0)} y2={y(0)} />
      {line.map((v, i) => v !== null && <rect key={i} className={v < 0 ? "loss" : undefined} x={i * step + 1} width={step - 2} y={Math.min(y(v), y(0))} height={Math.max(1, Math.abs(y(v) - y(0)))} rx={1}><title>{`${i === line.length - 1 ? "Latest year" : `${line.length - 1 - i} years before`}: ${show(v, kind)}`}</title></rect>)}
    </svg>
  );
}
export function ChartGrid({ data, rows, series, history, sortId }: { data: ScreenerData; rows: number[]; series: string; history?: SeriesHistory; sortId: string }) {
  const s = seriesOf(series)!;
  if (!history) return <p className="notice" role="status">Loading yearly figures…</p>;
  return (
    <ul className="scr-charts">
      {rows.map((r) => {
        const values = history[r] ?? [], latest = values.find((v) => v !== null);
        return (
          <li key={data.symbol[r]}>
            <p><Link to={`/stock/${data.symbol[r]}`}><b>{data.symbol[r]}</b> <span>{data.name[r]}</span></Link><Star symbol={data.symbol[r]} /></p>
            <MiniBars values={values} name={`${data.symbol[r]} ${s.name}`} kind={s.kind} />
            <p className="dim small"><span>{s.name} {show(latest, s.kind)}</span>{METRIC[sortId] && <span>{label(sortId)} <Cell data={data} id={sortId} row={r} /></span>}</p>
          </li>
        );
      })}
    </ul>
  );
}
