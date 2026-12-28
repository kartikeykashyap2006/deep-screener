import { useEffect, useMemo, useRef, useState } from "react";
import type { IndexEntry, Watchlist } from "../../../shared/types.ts";
import { Picker } from "../compare/Picker.tsx";
import { fixed } from "../format.ts";
import { MetricTable, type ExtraColumn } from "../MetricTable.tsx";
import { go, Link } from "../nav.tsx";
import { indexOf, useScreener } from "../screenerData.ts";
import { newId, saveUser, useUser } from "../store.ts";
import { Change, Empty, Failed, Loading, Sparkline } from "../ui.tsx";
import { AlertForm, AlertRow, OPEN_ONLY } from "./Alerts.tsx";
import { asOf, dayChange, type Quotes } from "./quotes.ts";
import type { Sort } from "../screens.ts";

const VIEWS: Record<string, [string, string[]]> = {
  prices: ["Prices", []],
  overview: ["Overview", ["marketCap", "sector", "pe", "dividendYield", "revenueGrowth", "return1Y"]],
  valuation: ["Valuation", ["pe", "peVs10y", "ps", "pb", "pfcf", "evEbitda", "fcfYield"]],
  growth: ["Growth", ["revenueGrowth", "revenueCagr5", "revenueCagr10", "epsGrowth", "epsCagr5", "epsCagr10", "fcfCagr5"]],
  quality: ["Profit and health", ["grossMargin", "operatingMargin", "roe", "roic", "debtToEquity", "interestCover", "currentRatio", "piotroski"]],
  record: ["Track record", ["yearsOfData", "revenueUpYears10", "epsUpYears10", "profitYears10", "fcfYears10", "roe15Years10"]],
  dividends: ["Dividends", ["dividendYield", "payoutRatio", "dividendCagr5", "dividendYearsPaid", "dividendYearsGrown", "buybackYield"]],
  returns: ["Performance", ["return1W", "return1M", "return3M", "returnYTD", "return1Y", "return5Y", "fromHigh52", "vsSma200"]],
};
type Order = "mine" | "up" | "down" | "name";
const edit = (id: string, change: (w: Watchlist) => Watchlist) => saveUser((d) => ({ watchlists: d.watchlists.map((w) => (w.id === id ? change(w) : w)) }));
const moved = <T,>(list: T[], from: number, by: number) => { const to = from + by, next = [...list]; if (to < 0 || to >= list.length) return list; next.splice(to, 0, ...next.splice(from, 1)); return next; };

export function ListView({ list, catalog, quotes, error, view, onView, onList, tell, linkTo, nameOf }: {
  list: Watchlist; catalog: IndexEntry[]; quotes: Quotes; error?: string; view: string; onView: (v: string) => void; onList: (id: string) => void;
  tell: (text: string, undo: () => void) => void; linkTo: (s: string) => string; nameOf: (s: string) => string;
}) {
  const user = useUser(), lists = user.watchlists, at = lists.findIndex((w) => w.id === list.id);
  const [editing, setEditing] = useState(false), [order, setOrder] = useState<Order>("mine"), [open, setOpen] = useState<string | null>(null), [sort, setSort] = useState<Sort>();
  const { data, error: dataError, retry } = useScreener(), key = VIEWS[view] ? view : "prices", columns = VIEWS[key][1];
  const shown = useMemo(() => {
    if (order === "mine" || editing) return list.symbols;
    const by = (s: string) => dayChange(quotes[s]) ?? null;
    return [...list.symbols].sort((a, b) => {
      if (order === "name") return a.localeCompare(b);
      const x = by(a), y = by(b);
      return x === null ? 1 : y === null ? -1 : order === "up" ? y - x : x - y;
    });
  }, [list.symbols, order, editing, order === "up" || order === "down" ? quotes : null]);
  const rows = useMemo(() => (data ? list.symbols.map((s) => indexOf(data, s)).filter((r) => r >= 0) : []), [data, list.symbols]);
  const extra = useMemo((): ExtraColumn[] => (data ? [
    { id: "now", name: "Price now", num: true, render: (r) => fixed(quotes[data.symbol[r]]?.price), sortBy: (r) => quotes[data.symbol[r]]?.price ?? null },
    { id: "day", name: "Today", num: true, render: (r) => <Change value={dayChange(quotes[data.symbol[r]])} />, sortBy: (r) => dayChange(quotes[data.symbol[r]]) },
  ] : []), [data, quotes]);
  const add = (s: string) => edit(list.id, (w) => (w.symbols.includes(s) ? w : { ...w, symbols: [...w.symbols, s] }));
  const drop = (s: string) => {
    const before = list.symbols;
    edit(list.id, (w) => ({ ...w, symbols: w.symbols.filter((x) => x !== s) }));
    tell(`${s} removed from ${list.name}.`, () => edit(list.id, (w) => (w.symbols.includes(s) ? w : { ...w, symbols: [...w.symbols.slice(0, before.indexOf(s)), s, ...w.symbols.slice(before.indexOf(s))] })));
  };
  const create = () => {
    // The first free number: after deleting List 3 of 4, counting the lists would give a second List 4.
    const id = newId(); let n = lists.length + 1;
    while (lists.some((w) => w.name === `List ${n}`)) n++;
    saveUser((d) => ({ watchlists: [...d.watchlists, { id, name: `List ${n}`, symbols: [] }] })); onList(id); setEditing(true);
  };
  const remove = () => {
    saveUser((d) => ({ watchlists: d.watchlists.filter((w) => w.id !== list.id) }));
    onList(lists[at ? at - 1 : 1].id); setEditing(false);
    tell(`${list.name} deleted.`, () => { saveUser((d) => (d.watchlists.some((w) => w.id === list.id) ? {} : { watchlists: [...d.watchlists.slice(0, at), list, ...d.watchlists.slice(at)] })); onList(list.id); });
  };
  /** Second share classes, such as GOOG, with the ticker the company's figures are under. */
  const others = data ? list.symbols.flatMap((s): [string, string][] => { const c = catalog.find((c) => c.aliases.includes(s)); return c && indexOf(data, s) < 0 && indexOf(data, c.symbol) >= 0 ? [[s, c.symbol]] : []; }) : [];
  const uncovered = data ? list.symbols.filter((s) => indexOf(data, s) < 0 && !others.some(([o]) => o === s)) : [];
  const starters = ["AAPL", "MSFT", "KO", "JPM", "JNJ", "SPY"].filter((s) => !list.symbols.includes(s));
  const pills = useRef<HTMLDivElement>(null);
  // With several lists on a phone, the open one can sit past the edge.
  useEffect(() => { const box = pills.current, on = box?.querySelector<HTMLElement>("[aria-pressed=true]"); if (box && on) box.scrollLeft = on.offsetLeft - box.offsetLeft - (box.clientWidth - on.offsetWidth) / 2; }, [list.id]);
  return <>
    <div ref={pills} className="wl-lists" role="group" aria-label="Your lists">
      {lists.map((w) => <button key={w.id} type="button" className="wl-list" aria-pressed={w.id === list.id} onClick={() => { onList(w.id); setOpen(null); }}>{w.name} <span className="dim">{w.symbols.length}</span></button>)}
      <button type="button" className="wl-list" onClick={create}>+ New list</button>
    </div>
    {editing && (
      <div className="wl-edit">
        <NameBox key={list.id} name={list.name} onSave={(name) => edit(list.id, (w) => ({ ...w, name }))} />
        {lists.length > 1 && <>
          <button type="button" disabled={!at} onClick={() => saveUser((d) => ({ watchlists: moved(d.watchlists, at, -1) }))}>Move earlier</button>
          <button type="button" disabled={at === lists.length - 1} onClick={() => saveUser((d) => ({ watchlists: moved(d.watchlists, at, 1) }))}>Move later</button>
          <button type="button" onClick={remove}>Delete list</button>
        </>}
        <p className="dim small">{at === 0 ? "This is your first list, so the star on any company adds to it." : `The star on any company adds to your first list, ${lists[0].name}.`}</p>
      </div>
    )}
    <div className="wl-tools">
      <Picker catalog={catalog} any shares label={`Add to ${list.name}`} exclude={list.symbols} onPick={add} />
      {list.symbols.length > 0 && <>
        {key === "prices" && !editing && <label className="wl-order"><span className="dim">Order</span> <select aria-label="Order" value={order} onChange={(e) => setOrder(e.target.value as Order)}><option value="mine">My order</option><option value="up">Biggest rise today</option><option value="down">Biggest fall today</option><option value="name">Ticker</option></select></label>}
        {list.symbols.length > 1 && <button type="button" onClick={() => go(`/compare?s=${list.symbols.slice(0, 6).join(",")}`)}>Compare{list.symbols.length > 6 ? " first 6" : ""}</button>}
      </>}
      <button type="button" aria-pressed={editing} onClick={() => { setEditing((e) => !e); setOpen(null); if (!editing) onView("prices"); }}>{editing ? "Done" : "Edit list"}</button>
    </div>
    {!list.symbols.length ? (
      <Empty title={`${list.name} is empty`}><p className="dim">Follow companies and funds here to see their prices, key numbers and your own notes in one place. Search above, tap the star on any company, or start with one of these.</p>
        <div className="ch-chips">{starters.map((s) => <button key={s} type="button" className="ch-chip" onClick={() => add(s)}>+ {s}</button>)}</div></Empty>
    ) : <>
      {!editing && <div className="segments wl-views" role="group" aria-label="Columns">{Object.entries(VIEWS).map(([k, [name]]) => <button key={k} type="button" aria-pressed={k === key} onClick={() => onView(k)}>{name}</button>)}</div>}
      {error && <p className="dim small" role="status">{error} The last known prices are shown.</p>}
      {key === "prices" || editing ? (
        <ul className="wl-rows">
          {shown.map((s, i) => {
            const q = quotes[s], alerts = user.alerts.filter((a) => a.symbol === s), note = user.notes[s], on = open === s;
            return (
              <li key={s}>
                <div className={editing ? "wl-row wl-row-edit" : "wl-row"}>
                  <Link to={linkTo(s)} className="wl-name"><b>{s}</b><span className="dim small">{nameOf(s)}</span>{note && !on && <span className="wl-note small">{note}</span>}</Link>
                  {editing ? <>
                    <button type="button" className="quiet" disabled={!i} aria-label={`Move ${s} up`} onClick={() => edit(list.id, (w) => ({ ...w, symbols: moved(w.symbols, i, -1) }))}>↑</button>
                    <button type="button" className="quiet" disabled={i === shown.length - 1} aria-label={`Move ${s} down`} onClick={() => edit(list.id, (w) => ({ ...w, symbols: moved(w.symbols, i, 1) }))}>↓</button>
                    <button type="button" className="quiet" aria-label={`Remove ${s}`} onClick={() => drop(s)}>×</button>
                  </> : <>
                    <span className="wl-spark">{q?.spark && <Sparkline points={q.spark} up={q.price >= q.previousClose} width={92} height={32} />}</span>
                    <span className="wl-price"><b>{fixed(q?.price)}</b><Change value={dayChange(q)} /></span>
                    <button type="button" className="quiet wl-more" aria-expanded={on} aria-label={`Note and alerts for ${s}${alerts.length ? `, ${alerts.length} set` : ""}`} onClick={() => setOpen(on ? null : s)}>
                      {alerts.length > 0 && <span className="wl-count">{alerts.length}</span>}<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d={on ? "M5 15l7-7 7 7" : "M5 9l7 7 7-7"} /></svg>
                    </button>
                  </>}
                </div>
                {on && !editing && (
                  <div className="wl-panel">
                    <label>Your note<textarea rows={3} maxLength={5000} placeholder={`Why you follow ${s}, or what to check next`} value={note ?? ""} onChange={(e) => { const text = e.target.value; saveUser((d) => { const { [s]: _, ...rest } = d.notes; return { notes: text ? { ...rest, [s]: text } : rest }; }); }} /></label>
                    <div><AlertForm symbol={s} price={q?.price} />{alerts.length > 0 && <ul>{alerts.map((a) => <AlertRow key={a.id} alert={a} price={q?.price} />)}</ul>}<p className="dim small">{OPEN_ONLY}</p></div>
                    <button type="button" onClick={() => { setOpen(null); drop(s); }}>Remove from {list.name}</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : data ? <>
        {rows.length > 0 && <MetricTable data={data} rows={rows} columns={columns} extra={extra} sort={sort} onSort={setSort} caption={`${list.name}: ${VIEWS[key][0]}`} />}
        {others.map(([s, main]) => <p key={s} className="dim small"><Link to={linkTo(s)}>{s}</Link> {fixed(quotes[s]?.price)} is another share of {nameOf(main)}, so its figures are under <Link to={linkTo(main)}>{main}</Link>.</p>)}
        {uncovered.length > 0 && <p className="dim small">Only prices are available for {uncovered.map((s, i) => <span key={s}>{i > 0 && ", "}<Link to={linkTo(s)}>{s}</Link> {fixed(quotes[s]?.price)}</span>)}.</p>}
      </> : dataError ? <Failed error="Key numbers aren't available right now." retry={retry} /> : <Loading />}
      <p className="dim small">{asOf(quotes, list.symbols)}{key !== "prices" && data && ". Other figures come from company filings and the latest saved closing prices"}</p>
    </>}
  </>;
}

function NameBox({ name, onSave }: { name: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(name), box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (/^List \d+$/.test(name)) box.current?.select(); }, []);
  return <label>List name<input ref={box} value={text} maxLength={60} onChange={(e) => { setText(e.target.value); if (e.target.value.trim()) onSave(e.target.value.trim()); }} onBlur={() => { if (!text.trim()) setText(name); }} /></label>;
}
