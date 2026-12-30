// The one table for lists of companies: screener, watchlist, heat map and peers.
import { memo, useEffect, useId, useMemo, useState, type FocusEvent, type PointerEvent, type ReactNode } from "react";
import { METRIC } from "../../shared/metrics.ts";
import type { ScreenerData } from "../../shared/types.ts";
import { NONE } from "./format.ts";
import { Link } from "./nav.tsx";
import { isText, sortRows, TEXT, type Sort } from "./screens.ts";
import { Change, show, Star } from "./ui.tsx";
import "./MetricTable.css";

export type ExtraColumn = { id: string; name: string; help?: string; render: (row: number) => ReactNode; num?: boolean; /** Makes the column sortable. */ sortBy?: (row: number) => number | null };

const CHUNK = 100;
/** Measures whose direction is news rather than quality, so they get a sign and a colour. */
export const isChange = (id: string) => /^(change|return)/.test(id);
const TEXT_HELP = { sector: "The broad part of the economy the company works in.", industry: "What the company does, more exactly.", country: "Where the company is based.", exchange: "The stock exchange it trades on." };

export function Cell({ data, id, row }: { data: ScreenerData; id: string; row: number }) {
  if (isText(id)) return <>{data[id]?.[row] || <span className="dim">{NONE}</span>}</>;
  const v = data.values[id]?.[row];
  if (v == null) return <span className="dim">{NONE}</span>;
  return isChange(id) ? <Change value={v} digits={1} /> : <>{show(v, METRIC[id].kind)}</>;
}

function Head({ id, name, help, sort, onSort, num, high, first }: { id: string; name: string; help?: string; sort?: Sort; onSort?: (s: Sort) => void; num?: boolean; /** Starts from the highest even when it isn't a plain number. */ high?: boolean; first?: boolean }) {
  const on = sort?.id === id, [tip, setTip] = useState<{ left: number; top: number } | null>(null), tipId = useId();
  // Fixed to the window, because the scrolling table would cut it off.
  const open = (e: { currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    setTip({ left: Math.max(8, Math.min(r.left, innerWidth - 288)), top: r.bottom + 4 });
  };
  useEffect(() => {
    if (!tip) return;
    const close = () => setTip(null);
    addEventListener("scroll", close, true); addEventListener("pointerdown", close);
    return () => { removeEventListener("scroll", close, true); removeEventListener("pointerdown", close); };
  }, [tip]);
  const hints = help ? { onPointerEnter: (e: PointerEvent<HTMLElement>) => { if (e.pointerType === "mouse") open(e); }, onPointerLeave: () => setTip(null), onFocus: (e: FocusEvent<HTMLElement>) => { if (e.target.matches(":focus-visible")) open(e); }, onBlur: () => setTip(null), "aria-describedby": tip ? tipId : undefined } : {};
  return (
    <th scope="col" className={num ? "num" : first ? "mt-name" : undefined} aria-sort={on ? (sort.desc ? "descending" : "ascending") : undefined}>
      <span className="mt-head">
        {onSort ? (
          <button type="button" className={on ? "mt-sort on" : "mt-sort"} {...hints} onClick={(e) => { onSort({ id, desc: on ? !sort.desc : !!(num || high) && METRIC[id]?.better !== "low" }); if (help && matchMedia("(hover: none)").matches) open(e); }}>
            {name}<span className="mt-arrow" aria-hidden="true">{on ? (sort.desc ? "▼" : "▲") : "↕"}</span>
          </button>
        ) : <span className="mt-label" tabIndex={help ? 0 : undefined} {...hints}>{name}</span>}
        {tip && help && <span className="tip mt-tip" role="tooltip" id={tipId} style={tip}>{help}</span>}
      </span>
    </th>
  );
}

const Row = memo(function Row({ data, row, columns, extra, extraFirst, picked, onSelect, badge, list }: { list?: string; data: ScreenerData; row: number; columns: string[]; extra?: ExtraColumn[]; extraFirst?: boolean; picked: boolean; onSelect?: (symbol: string) => void; badge?: string }) {
  const symbol = data.symbol[row], more = extra?.map((x) => <td key={x.id} className={x.num ? "num" : undefined}>{x.render(row)}</td>);
  return (
    <tr className={picked ? "picked" : undefined}>
      <th scope="row" className="mt-name">
        <span className="mt-who">
          {onSelect && <label className="mt-pick"><input type="checkbox" checked={picked} onChange={() => onSelect(symbol)} aria-label={`Select ${symbol}`} /></label>}
          <Star symbol={symbol} list={list} />
          <Link to={`/stock/${symbol}`} title={data.name[row]}><b>{symbol}</b>{badge && <em className="mt-badge">{badge}</em>}<span>{data.name[row]}</span></Link>
        </span>
      </th>
      {extraFirst && more}
      {columns.map((id) => <td key={id} className={isText(id) ? "mt-text" : "num"}><Cell data={data} id={id} row={row} /></td>)}
      {!extraFirst && more}
    </tr>
  );
});

/**
 * `rows` are positions in the screener data. Without `onSort` the table keeps track of sorting itself.
 * Unknown columns are skipped, blanks always sort last, and long lists open 100 rows at a time.
 */
export function MetricTable({ data, rows, columns, sort, onSort, extra, extraFirst, selected, onSelect, caption, badges, list }: {
  /** The watchlist its stars belong to, instead of the first one. */ list?: string;
  data: ScreenerData; rows: number[]; columns: string[]; sort?: Sort; onSort?: (s: Sort) => void; extra?: ExtraColumn[]; extraFirst?: boolean;
  selected?: Set<string>; onSelect?: (symbol: string) => void; caption: string; badges?: Map<string, string>;
}) {
  const [own, setOwn] = useState<Sort | undefined>(sort), [limit, setLimit] = useState(CHUNK);
  const by = onSort ? sort : own, change = onSort ?? setOwn;
  const shown = useMemo(() => columns.filter((id) => METRIC[id] || isText(id)), [columns.join()]);
  const order = useMemo(() => sortRows(data, rows, by, extra?.find((x) => x.id === by?.id)?.sortBy), [data, rows, by?.id, by?.desc, extra]);
  const more = extra?.map((x) => <Head key={x.id} id={x.id} name={x.name} help={x.help} sort={by} onSort={x.sortBy && change} num={x.num} high />);
  const width = 2 + shown.length + (extra?.length ?? 0);
  return (
    <div className="mt">
      <div className="mt-scroll" tabIndex={0} role="region" aria-label={caption}>
        <table className="mt-table">
          <caption className="mt-hidden">{caption}</caption>
          <thead>
            <tr>
              <Head id="symbol" name="Company" sort={by} onSort={change} first />
              {extraFirst && more}
              {shown.map((id) => isText(id) ? <Head key={id} id={id} name={TEXT[id]} help={TEXT_HELP[id]} sort={by} onSort={change} />
                : <Head key={id} id={id} name={METRIC[id].short} help={`${METRIC[id].name}. ${METRIC[id].help}`} sort={by} onSort={change} num />)}
              {!extraFirst && more}
            </tr>
          </thead>
          <tbody>
            {order.slice(0, limit).map((row) => <Row key={data.symbol[row]} list={list} data={data} row={row} columns={shown} extra={extra} extraFirst={extraFirst} picked={selected?.has(data.symbol[row]) ?? false} onSelect={onSelect} badge={badges?.get(data.symbol[row])} />)}
            {!order.length && <tr><td colSpan={width} className="dim">No companies to show.</td></tr>}
          </tbody>
        </table>
      </div>
      {order.length > limit && <p className="mt-more"><button type="button" onClick={() => setLimit(limit + CHUNK)}>Show {Math.min(CHUNK, order.length - limit)} more</button> <span className="dim small">{limit} of {order.length.toLocaleString("en-US")} shown</span></p>}
    </div>
  );
}
