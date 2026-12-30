// Every large company as a box: the size shows what it's worth, the colour shows the number you pick.
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { MiniQuote, ScreenerData, Value } from "../../../shared/types.ts";
import { getJson } from "../data.ts";
import { date, fixed, NONE, percent, short } from "../format.ts";
import { go, Link, replace, useUrl } from "../nav.tsx";
import { useScreener } from "../screenerData.ts";
import { Change, Empty, Loading, OldPrices, Segments, Sparkline } from "../ui.tsx";
import { useWidth } from "../useWidth.ts";
import { rows, savedPalette, savePalette, shade, SHADES, together, type Row, type Shade } from "./heat.ts";
import { signed, Treemap } from "./Treemap.tsx";
import { nest, type Branch, type Leaf } from "./treemap.ts";
import "./heatmap.css";

const COUNTS = ["100", "500", "1000"];
const leavesOf = (branches: Branch<Row>[]): Leaf<Row>[] => branches.flatMap((b) => [...b.leaves, ...leavesOf(b.children)]);

export default function HeatMap() {
  const { data, error, retry } = useScreener();
  if (error && !data) return <Empty title="Heat map"><p className="dim">The company table hasn't loaded. {error}</p><p><button onClick={retry}>Try again</button></p></Empty>;
  if (!data) return <Loading what="Loading the heat map…" />;
  return <Map data={data} />;
}

function Map({ data }: { data: ScreenerData }) {
  const { query } = useUrl(), [box, width] = useWidth<HTMLDivElement>(), phone = width > 0 && width < 640;
  const [palette, setPalette] = useState(savedPalette), [more, setMore] = useState(false);
  const by = SHADES.find((s) => s.id === query.get("color")) ?? SHADES[0], equal = query.get("size") === "equal";
  const list = query.get("view") === "list", start = phone && query.get("sector") ? "100" : "500"; // fewer boxes on a phone, so that most have room for a name
  const count = COUNTS.includes(query.get("top") ?? "") ? query.get("top")! : start;
  const set = (changes: Record<string, string | null>, step = false) => {
    const next = new URLSearchParams(query);
    for (const [k, v] of Object.entries(changes)) if (v === null) next.delete(k); else next.set(k, v);
    const to = `/heatmap${next.size ? `?${next}` : ""}`;
    if (step) go(to); else replace(to);
  };
  const all = useMemo(() => rows(data), [data]);
  const sectors = useMemo(() => [...new Set(all.map((r) => r.sector))], [all]);
  const sector = sectors.find((s) => s === query.get("sector"));
  const shown = useMemo(() => all.filter((r) => !sector || r.sector === sector).slice(0, Number(count)), [all, sector, count]);
  // A sector of 240 companies has no "largest 500".
  const there = sector ? all.filter((r) => r.sector === sector).length : all.length, sizes = COUNTS.filter((n, i) => !i || Number(COUNTS[i - 1]) < there);
  const values = data.values[by.metric], known = values?.some((v) => v != null);
  // Colours that mean "above or below usual" aren't good or bad news, so they never use green and red.
  const blue = palette === "blue" || !by.price;

  return (
    <div className={`hm ${blue ? "hm-blue" : ""}`} ref={box}>
      <div className="hm-top">
        <h1>Heat map</h1>
        <p className="dim small">Prices at the close on {date(data.priceDate)}. Company figures from SEC filings.</p>
      </div>
      <OldPrices day={data.priceDate} />
      <div className={more ? "hm-controls" : "hm-controls hm-fewer"}>
        {phone && <button type="button" className="hm-more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Fewer options" : "More options"}</button>}
        <Segments label="Price change over" options={SHADES.filter((s) => s.price).map((s) => [s.id, s.name] as const)} value={by.id} onChange={(id) => set({ color: id === "1D" ? null : id })} />
        <Segments label="Or colour by" options={SHADES.filter((s) => !s.price).map((s) => [s.id, s.name] as const)} value={by.id} onChange={(id) => set({ color: id })} />
        <label>Sector <select value={sector ?? ""} onChange={(e) => set({ sector: e.target.value || null }, true)}><option value="">All sectors</option>{sectors.map((s) => <option key={s}>{s}</option>)}</select></label>
        <label>Box size <select value={equal ? "equal" : "cap"} onChange={(e) => set({ size: e.target.value === "equal" ? "equal" : null })}><option value="cap">Market cap</option><option value="equal">All the same</option></select></label>
        <label>Companies <select value={sizes.find((n) => Number(n) >= Math.min(there, Number(count))) ?? sizes.at(-1)} onChange={(e) => set({ top: e.target.value === start ? null : e.target.value })}>{sizes.map((n) => <option key={n} value={n}>{there <= Number(n) ? `All ${there.toLocaleString("en-US")}` : `Largest ${Number(n).toLocaleString("en-US")}`}</option>)}</select></label>
        {by.price && <label>Colours <select value={palette} onChange={(e) => { const p = e.target.value as "green" | "blue"; setPalette(p); savePalette(p); }}><option value="green">Green and red</option><option value="blue">Blue and orange</option></select></label>}
        <Segments label="Show as" options={[["map", "Map"], ["list", "List"]] as const} value={list ? "list" : "map"} onChange={(v) => set({ view: v === "list" ? "list" : null })} />
      </div>
      {sector && <div className="hm-back"><Link to={`/heatmap${without(query, "sector")}`}>All sectors</Link><span className="dim" aria-hidden="true">/</span><b>{sector}</b><span className={shade(together(shown, values, by.price), by.steps)}><span className="hm-chip">{signed(together(shown, values, by.price))}</span></span><span className="dim small">{by.price ? "for the whole sector, by market cap" : "for the middle company"}</span></div>}
      {!known && <p className="notice">There are no figures for "{by.name}" yet, so every box is blank.</p>}
      {!shown.length ? <p className="notice">No companies with a market cap to show yet.</p> : (
        <>
          <Legend by={by} />
          {!list && width > 0 && (phone && !sector
            ? <SectorTiles all={shown} values={values} by={by} width={width} equal={equal} />
            : <Picture key={`${by.id}${sector}`} data={data} shown={shown} by={by} width={width} equal={equal} phone={phone} zoomed={!!sector} />)}
          {(list || phone) && <SortedList shown={shown} values={values} by={by} />}
          {!list && !phone && <p className="dim small">{by.long}. Choose a sector name to look closer, or a box to open the company. The same numbers are under List.</p>}
        </>
      )}
    </div>
  );
}
const without = (query: URLSearchParams, key: string) => { const q = new URLSearchParams(query); q.delete(key); return q.size ? `?${q}` : ""; };

function Legend({ by }: { by: Shade }) {
  const pc = (n: number) => percent(n, n * 100 % 1 ? (n * 1000 % 1 ? 2 : 1) : 0);
  const [a, b, c, d] = by.steps, minus = (n: number) => `-${pc(n)}`;
  const cells: [string, string, string][] = [
    ["n4", minus(d), `down ${pc(d)} or more`], ["n3", minus(c), `down ${pc(c)} to ${pc(d)}`], ["n2", minus(b), `down ${pc(b)} to ${pc(c)}`], ["n1", minus(a), `down ${pc(a)} to ${pc(b)}`], ["zero", "0", `within ${pc(a)} of zero`],
    ["p1", `+${pc(a)}`, `up ${pc(a)} to ${pc(b)}`], ["p2", `+${pc(b)}`, `up ${pc(b)} to ${pc(c)}`], ["p3", `+${pc(c)}`, `up ${pc(c)} to ${pc(d)}`], ["p4", `+${pc(d)}`, `up ${pc(d)} or more`],
  ];
  return (
    <div className="hm-legend">
      <span className="small dim">{by.low}</span>
      <ol aria-label={`Colour key: ${by.long}`}>{cells.map(([k, text, title]) => <li key={k} className={k} title={title}>{text}</li>)}</ol>
      <span className="small dim">{by.high}. "{NONE}" means no figure.</span>
    </div>
  );
}

function Picture({ data, shown, by, width, equal, phone, zoomed }: { data: ScreenerData; shown: Row[]; by: Shade; width: number; equal: boolean; phone: boolean; zoomed: boolean }) {
  const height = phone ? Math.round(width * 1.25) : Math.round(Math.max(480, Math.min(860, width * 0.6)));
  const values = data.values[by.metric];
  const { branches, leaves } = useMemo(() => {
    const industryName = (b: { w: number; h: number }) => (zoomed && b.w > 70 && b.h > 44 ? 15 : 0);
    const levels = [{ by: (r: Row) => r.sector, gap: zoomed ? 0 : 1.5, header: (b: { w: number; h: number }) => (!zoomed && b.w > 44 && b.h > 40 ? 18 : 0) }, { by: (r: Row) => r.industry, gap: zoomed ? 1.5 : 0.5, header: industryName }];
    const made = nest(shown, (r) => (equal ? 1 : r.cap), levels, { x: 0, y: 0, w: width, h: height }).branches;
    return { branches: made, leaves: new globalThis.Map(leavesOf(made).map((l) => [l.item.i, l])) };
  }, [shown, equal, width, height, zoomed]);
  const [on, setOn] = useState<{ i: number; touch: boolean } | null>(null), area = useRef<HTMLDivElement>(null);
  const { query } = useUrl();
  const cellAt = (e: { target: EventTarget }) => { const g = (e.target as Element).closest?.("[data-i]"); return g ? Number(g.getAttribute("data-i")) : null; };
  const move = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    const i = cellAt(e);
    setOn((was) => (was?.i === i && !was?.touch ? was : i === null ? null : { i, touch: false }));
  };
  // A finger can't hover, so the first tap opens the card and the card holds the link.
  const touched = useRef(false);
  const click = (e: React.MouseEvent) => {
    const i = cellAt(e), group = (e.target as Element).closest?.("[data-group]")?.getAttribute("data-group");
    if (group) { const q = new URLSearchParams(query); q.set("sector", group); go(`/heatmap?${q}`); return; }
    if (i === null) return;
    if (touched.current) setOn({ i, touch: true }); else go(`/stock/${data.symbol[i]}`);
  };
  useEffect(() => {
    if (!on?.touch) return;
    const away = (e: Event) => { if (!area.current?.contains(e.target as Node)) setOn(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOn(null); };
    addEventListener("pointerdown", away); addEventListener("keydown", esc);
    return () => { removeEventListener("pointerdown", away); removeEventListener("keydown", esc); };
  }, [on]);
  const leaf = on && leaves.get(on.i);
  return (
    <div className="hm-map" ref={area}>
      <div onPointerDown={(e) => { touched.current = e.pointerType === "touch"; }} onPointerMove={move} onPointerLeave={(e) => { if (e.pointerType !== "touch") setOn(null); }} onClick={click}>
        <Treemap branches={branches} width={width} height={height} values={values} steps={by.steps} label={`${shown.length} companies as boxes, coloured by: ${by.long}. Choose List above for the same numbers as text.`} />
      </div>
      {width < 640 && <p className="dim small">Tap a box to see the company. The smallest ones have no room for a name.</p>}
      {on && leaf && <>
        <div className="hm-ring" style={{ left: leaf.x, top: leaf.y, width: leaf.w, height: leaf.h }} />
        <Card data={data} i={on.i} leaf={leaf} width={width} height={height} by={by} touch={on.touch} close={() => setOn(null)} />
      </>}
    </div>
  );
}

function Card({ data, i, leaf, width, height, by, touch, close }: { data: ScreenerData; i: number; leaf: Leaf<Row>; width: number; height: number; by: Shade; touch: boolean; close: () => void }) {
  const symbol = data.symbol[i], spark = useDayLine(symbol), v = (id: string) => data.values[id]?.[i];
  const w = width < 640 ? Math.min(300, width) : 270, tall = touch ? 340 : 280;
  // Beside the box, on whichever side has room.
  const left = leaf.x + leaf.w + 8 + w <= width ? leaf.x + leaf.w + 8 : leaf.x - w - 8 >= 0 ? leaf.x - w - 8 : Math.max(0, Math.min(width - w, leaf.x + leaf.w / 2 - w / 2));
  const top = Math.max(0, Math.min(height - tall, leaf.y));
  return (
    <div className={`hm-card ${touch ? "" : "passive"}`} style={{ left, top }}>
      <b>{symbol}</b> <span className="dim">{data.name[i]}</span>
      <p className="dim">{data.industry[i] || data.sector[i]}</p>
      {spark && <Sparkline points={spark} width={w - 30} height={34} up={(v("change1D") ?? 0) >= 0} />}
      <dl>
        <div><dt>Price</dt><dd>{v("price") == null ? NONE : `$${fixed(v("price"))}`} <Change value={v("change1D")} /></dd></div>
        <div><dt>Market cap</dt><dd>{short(v("marketCap"), "$")}</dd></div>
        <div><dt>1 month / YTD</dt><dd>{signed(v("return1M"))} / {signed(v("returnYTD"))}</dd></div>
        <div><dt>P/E</dt><dd>{fixed(v("pe"), 1)}</dd></div>
        {by.id !== "1D" && by.id !== "1M" && by.id !== "YTD" && <div><dt>{by.name}</dt><dd>{signed(v(by.metric))}</dd></div>}
      </dl>
      {touch && <div className="hm-go"><Link className="primary" to={`/stock/${symbol}`}>Open {symbol}</Link><button type="button" onClick={close}>Close</button></div>}
    </div>
  );
}
/** Today's price line, asked for only once the pointer rests on a company. */
function useDayLine(symbol: string) {
  const [line, setLine] = useState<{ symbol: string; points: number[] }>();
  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => {
      getJson<Record<string, MiniQuote>>(`/api/quotes?symbols=${encodeURIComponent(symbol)}`).then((q) => { const points = q[symbol]?.spark; if (live && points) setLine({ symbol, points }); }, () => {});
    }, 300);
    return () => { live = false; clearTimeout(wait); };
  }, [symbol]);
  return line?.symbol === symbol && line.points.length > 1 ? line.points : undefined;
}

/** A name is only drawn when its longest word fits. Small tiles still have it for hover and screen readers. */
let pen: CanvasRenderingContext2D | null | undefined;
const wide = (word: string) => { pen ??= document.createElement("canvas").getContext("2d"); if (!pen) return word.length * 8; pen.font = "12px system-ui, sans-serif"; return pen.measureText(word).width; };
const named = (t: { name: string; w: number; h: number }) => Math.max(...t.name.split(" ").map(wide)) + 7 <= t.w && t.h > (wide(t.name) + 7 > t.w ? 58 : 42);
/** Sectors as big tiles: the phone's first step into the map, and the small map on the home page. */
export function SectorTiles({ all, values, by, width, equal = false, height = Math.round(width * 1.05) }: { all: Row[]; values: Value[] | undefined; by: Shade; width: number; equal?: boolean; height?: number }) {
  const { path, query } = useUrl();
  const tiles = useMemo(() => {
    const { branches } = nest(all, (r) => (equal ? 1 : r.cap), [{ by: (r) => r.sector, gap: 0, header: () => 0 }], { x: 0, y: 0, w: width, h: height });
    return branches.map((b) => ({ ...b, change: together(b.leaves.map((l) => l.item), values, by.price), count: b.leaves.length })).sort((a, b) => b.value - a.value);
  }, [all, values, by, width, height, equal]);
  const to = (sector: string) => { const q = new URLSearchParams(path === "/heatmap" ? query : undefined); q.set("sector", sector); return `/heatmap?${q}`; };
  const counted = (t: { w: number; h: number }) => t.w > 50 && t.h > 24, small = tiles.filter((t) => !named(t) || !counted(t));
  return <>
    <div className="hm-tiles" style={{ height }}>
      {tiles.map((t) => (
        <Link key={t.name} to={to(t.name)} className={`hm-tile ${shade(t.change, by.steps)}`} style={{ left: t.x, top: t.y, width: t.w, height: t.h }} aria-label={`${t.name}, ${signed(t.change)}, ${t.count} companies`} title={`${t.name} ${signed(t.change)}`}>
          {named(t) && <span>{t.name}</span>}{counted(t) && <b>{signed(t.change)}</b>}
        </Link>
      ))}
    </div>
    {small.length > 0 && <p className="hm-small small"><span className="dim">Smallest boxes:</span>{small.map((t) => <Link key={t.name} to={to(t.name)}>{t.name} <b>{signed(t.change)}</b></Link>)}</p>}
  </>;
}

function SortedList({ shown, values, by }: { shown: Row[]; values: Value[] | undefined; by: Shade }) {
  const [order, setOrder] = useState<"high" | "low" | "cap">("cap"), [more, setMore] = useState(50);
  const sorted = useMemo(() => {
    if (order === "cap") return shown;
    const v = (r: Row) => values?.[r.i] ?? null, way = order === "high" ? -1 : 1;
    // Companies without a figure always go last.
    return [...shown].sort((a, b) => { const x = v(a), y = v(b); return x === null ? (y === null ? 0 : 1) : y === null ? -1 : (x - y) * way; });
  }, [shown, values, order]);
  return (
    <section>
      <div className="hm-listhead"><h2>{by.long}</h2><Segments label="Sort by" options={[["cap", "Largest"], ["high", "Highest"], ["low", "Lowest"]] as const} value={order} onChange={setOrder} /></div>
      <ul className="hm-list">
        {sorted.slice(0, more).map((r) => <li key={r.i}><Link to={`/stock/${r.symbol}`}><b>{r.symbol}</b><span className="who">{r.name}</span><span className="cap">{short(r.cap, "$")}</span><span className={shade(values?.[r.i], by.steps)}><span className="hm-chip">{signed(values?.[r.i])}</span></span></Link></li>)}
      </ul>
      {sorted.length > more && <p><button onClick={() => setMore((n) => n + 50)}>Show 50 more of {sorted.length - more}</button></p>}
    </section>
  );
}
