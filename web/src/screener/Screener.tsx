import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GROUPS, METRIC, METRICS, SERIES } from "../../../shared/metrics.ts";
import type { Filter, ScreenerData, Value } from "../../../shared/types.ts";
import { date } from "../format.ts";
import { MetricTable, type ExtraColumn } from "../MetricTable.tsx";
import { go, Link, useUrl } from "../nav.tsx";
import { useScreener } from "../screenerData.ts";
import { unknownIn, describeFilter, filterParam, isText, passedYears, READY_SCREENS, runScreen, seriesNeeded, seriesOf, sortRows, TEXT, useHistories, yearMarks, type Histories, type Sort, type YearsFilter } from "../screens.ts";
import { newId, saveUser, useUser } from "../store.ts";
import { downloadCsv, Failed, Loading, OldPrices, Segments, Term } from "../ui.tsx";
import { YEAR_ITEMS, type Item } from "./items.ts";
import { AddFilter, EditFilter, FilterSheet } from "./Picker.tsx";
import { ChartGrid, PhoneList } from "./Results.tsx";
import { ColumnsDialog, ReadyCard, SaveDialog, ScreensDialog, ShareDialog, useCounts } from "./Screens.tsx";
import { changes, remember, today } from "./seen.ts";
import { DEFAULT_SORT, linkTo, MY_START, readState, readyById, usePageState, usePhone, VIEWS, yearsKey, type PageState, type SavedScreen, type Show } from "./state.ts";
import { Strip } from "./Years.tsx";
import "./Screener.css";

const PER_PAGE = 50, n = (x: number) => x.toLocaleString("en-US");
const RECORD: YearsFilter[] = [
  { type: "years", id: "revenue", test: "grew", than: null, atLeast: 9, of: 10 }, { type: "years", id: "epsDiluted", test: "grew", than: null, atLeast: 8, of: 10 },
  { type: "years", id: "freeCashFlow", test: "above", than: 0, atLeast: 9, of: 10 }, { type: "years", id: "roe", test: "above", than: 0.15, atLeast: 9, of: 10 },
];
type Open = { what: "add"; start?: Item | string } | { what: "edit"; at: number } | { what: "filters" | "screens" | "save" | "share" | "columns" } | null;

export default function Screener() {
  const { data, error, retry } = useScreener();
  document.title = "Screener · Deep Screener";
  if (error) return <Failed error={error} retry={retry} />;
  if (!data) return <Loading what="Loading all companies…" />;
  return <Page data={data} />;
}

/** Column heading for a year-by-year filter: "Revenue grew", "ROE over 15%". */
function yearsName(f: YearsFilter) {
  const name = METRIC[f.id]?.short ?? seriesOf(f.id)?.name ?? f.id;
  if (f.test === "above" && !f.than) return `${name} positive`;
  if (f.test === "above" || f.test === "below") return `${name} ${f.test === "above" ? "over" : "under"} ${filterValue(f)}`;
  return `${name} ${f.test === "fell" ? "fell" : f.than === null ? "grew" : f.than > 0 ? `+${filterValue(f)}` : "held up"}`;
}
const filterValue = (f: YearsFilter) => { const k = seriesOf(f.id)?.kind; return f.test === "grew" || k === "percent" ? `${Number((f.than! * 100).toPrecision(4))}%` : String(f.than); };
const yearsColumn = (data: ScreenerData, f: YearsFilter, histories: Histories): ExtraColumn => {
  const history = histories[f.id]?.length === data.symbol.length ? histories[f.id] : undefined;
  return {
    id: yearsKey(f), name: yearsName(f), help: `${describeFilter(f)}. Each square is a fiscal year, oldest on the left. Press one to see the figures.`,
    render: (row) => <Strip data={data} row={row} filter={f} history={history} />,
    sortBy: (row) => { const marks = yearMarks(history?.[row], f); return marks.some((m) => m !== null) ? passedYears(marks) : null; },
  };
};
/** Everything a saved screen keeps, as text, to tell whether it was changed. */
const signature = (s: PageState) => JSON.stringify([s.filters.map((f) => JSON.stringify(filterParam(f))).sort(), s.gaps]);
const looks = (s: PageState) => JSON.stringify([s.view, s.view === "mine" ? s.cols : [], s.sort]);
const stateOf = (link: string) => readState(new URL(link, location.origin).searchParams);

function Page({ data }: { data: ScreenerData }) {
  const { state, move, adjust } = usePageState(), user = useUser(), phone = usePhone();
  const { filters, gaps, view, page } = state;
  const [open, setOpen] = useState<Open>(null), [selected, setSelected] = useState<Set<string>>(new Set()), [second, setSecond] = useState(""), [said, setSaid] = useState("");
  const results = useRef<HTMLDivElement>(null), close = () => setOpen(null), show: Exclude<Show, ""> | "list" = state.show || (phone ? "list" : "table");

  // ---- Filtering, sorting and the visible page
  const yearly = useMemo(() => (view === "record" ? RECORD : view === "filters" ? filters.filter((f): f is YearsFilter => f.type === "years" && !!seriesOf(f.id)) : []), [view, filters]);
  const { histories, failed, retry } = useHistories([...seriesNeeded(filters), ...yearly.map((f) => f.id), ...(show === "charts" ? [state.chart] : [])]);
  const result = useMemo(() => runScreen(data, filters, histories, gaps), [data, filters, histories, gaps]);
  const waiting = result.waiting.length > 0, broken = result.waiting.filter((id) => failed.includes(id)), stale = waiting && result.waiting.every((id) => histories[id]);
  const extra = useMemo(() => yearly.map((f) => yearsColumn(data, f, histories)), [data, yearly, histories]);
  const mine = state.cols.length ? state.cols : user.settings.columns?.length ? user.settings.columns : MY_START;
  const columns = useMemo(() => {
    const list = view === "mine" ? mine : view === "filters" ? [...filters.filter((f) => f.type !== "years").map((f) => f.id), "marketCap", "price"] : VIEWS.find((v) => v.id === view)!.columns;
    return [...new Set(list)].filter((id) => isText(id) || data.values[id]);
  }, [data, view, filters, mine.join()]);
  const sort: Sort = state.sort.id === "symbol" || isText(state.sort.id) || data.values[state.sort.id] || extra.some((x) => x.id === state.sort.id) ? state.sort : DEFAULT_SORT;
  const sorted = useMemo(() => sortRows(data, result.rows, sort, extra.find((x) => x.id === sort.id)?.sortBy), [data, result, sort.id, sort.desc, extra]);
  const pages = Math.max(1, Math.ceil(sorted.length / PER_PAGE)), at = Math.min(page, pages), rows = useMemo(() => sorted.slice((at - 1) * PER_PAGE, at * PER_PAGE), [sorted, at]);

  // ---- Which screen this is, and whether it has been changed
  const saved = user.screens.find((s) => s.id === state.screen) as SavedScreen | undefined, ready = saved ? undefined : readyById(state.screen), base = saved ?? ready;
  const original = useMemo(() => (base ? stateOf(linkTo(base)) : null), [base]);
  const refiltered = !!original && signature(original) !== signature(state), edited = refiltered || (!!saved && !!original && looks(original) !== looks(state));
  const name = base ? base.name : filters.length ? "New screen" : "All companies", symbols = useMemo(() => result.rows.map((r) => data.symbol[r]), [result, data]);
  const settled = !!saved && !refiltered && !waiting;
  useEffect(() => { if (settled) remember(saved.id, symbols); }, [settled, saved?.id, symbols]);
  const news = useMemo(() => (settled ? changes(saved.id, symbols) : null), [settled, saved?.id, symbols]);
  const badges = useMemo(() => (news?.added.length ? new Map(news.added.map((s) => [s, "New"])) : undefined), [news]);

  const store = (part: { id: string; name: string }) => {
    const screen: SavedScreen = { ...part, filters, sort: state.sort, view, columns: view === "mine" ? mine : undefined, includeMissing: gaps || undefined, createdAt: saved?.id === part.id ? saved.createdAt : Date.now() };
    saveUser((d) => ({ screens: d.screens.some((s) => s.id === part.id) ? d.screens.map((s) => (s.id === part.id ? screen : s)) : [...d.screens, screen] }));
    if (!waiting) remember(part.id, symbols, true);
    adjust({ screen: part.id, cols: view === "mine" ? mine : [] });
    setSaid(`Saved “${part.name}”`);
  };
  const { query } = useUrl(), odd = useMemo(() => unknownIn(query), [query]);
  // A sector or country written in a way that no company here has.
  const nowhere = useMemo(() => filters.flatMap((f) => (f.type === "text" ? f.any.filter((v) => !(data[f.id] as string[]).includes(v)).map((v) => `${TEXT[f.id].toLowerCase()} “${v}”`) : [])), [data, filters]);
  const apply = useCallback((next: Filter[]) => move({ filters: next }), [move]);
  // Also the order, which would otherwise stay on a column the cleared filters brought in.
  const clear = () => move({ filters: [], screen: "", sort: DEFAULT_SORT });
  const drop = (i: number) => apply(filters.filter((_, k) => k !== i));
  const pick = useCallback((symbol: string) => setSelected((s) => { const next = new Set(s); if (!next.delete(symbol)) next.add(symbol); return next; }), []);
  const setSort = useCallback((s: Sort) => adjust({ sort: s, page: 1 }), [adjust]);
  const turn = (to: number) => { move({ page: to }); results.current?.scrollIntoView(); };
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(""), 4000); return () => clearTimeout(t); }, [said]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "f" && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector("dialog[open]") && !(e.target as HTMLElement).closest("input,select,textarea")) { e.preventDefault(); setOpen({ what: "add" }); } };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  const save = (all: boolean) => {
    const list = !all ? sorted.filter((r) => selected.has(data.symbol[r])) : sorted, head = (id: string) => (isText(id) ? TEXT[id] : `${METRIC[id].name}${METRIC[id].kind === "percent" ? " (%)" : ""}`);
    const value = (id: string, r: number): Value | string => { if (isText(id)) return data[id][r]; const v = data.values[id][r]; return v !== null && METRIC[id].kind === "percent" ? Number((v * 100).toPrecision(8)) : v; };
    downloadCsv(`${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "screen"}-${today()}.csv`, [
      ["Ticker", "Company", ...columns.map(head), ...yearly.map((f) => `${yearsName(f)} (years of last ${f.of})`)],
      ...list.map((r) => [data.symbol[r], data.name[r], ...columns.map((id) => value(id, r)), ...extra.map((x) => x.sortBy!(r))]),
    ]);
    setSaid(`Exported ${n(list.length)} ${list.length === 1 ? "company" : "companies"}`);
  };
  const addTo = (id: string) => {
    const list = user.watchlists.find((w) => w.id === id);
    if (!list) return;
    saveUser((d) => ({ watchlists: d.watchlists.map((w) => (w.id === id ? { ...w, symbols: [...new Set([...w.symbols, ...selected])] } : w)) }));
    setSaid(`Added ${selected.size} to ${list.name}`); setSelected(new Set());
  };

  const priced = useMemo(() => data.values.price?.reduce<number>((a, v) => a + (v === null ? 0 : 1), 0) ?? 0, [data]);
  const words = [name, ...filters.map((f) => `- ${describeFilter(f)}`), waiting ? "" : `${n(sorted.length)} companies match, prices from ${date(data.priceDate)}`].filter(Boolean).join("\n");
  const start = !filters.length && !base, secondId = second && second !== sort.id && (isText(second) || data.values[second]) ? second : columns.find((c) => c !== sort.id) ?? "marketCap";
  const sortName = extra.find((x) => x.id === sort.id)?.name ?? (sort.id === "symbol" ? "Ticker" : isText(sort.id) ? TEXT[sort.id] : METRIC[sort.id]?.short ?? "");
  const cuts = result.perFilter.map((p, i) => ({ ...p, i })).filter((p) => p.used && p.without > 0).sort((a, b) => b.without - a.without);
  return (
    <div className="scr">
      <div className="scr-top">
        <div className="scr-title">
          <button type="button" className="scr-name" aria-haspopup="dialog" onClick={() => setOpen({ what: "screens" })}><h1>{name}</h1><span aria-hidden="true">▾</span><span className="mt-hidden">Open another screen</span></button>
          {edited && <span className="mt-badge">Edited</span>}
        </div>
        <div className="scr-actions">
          {edited && <button type="button" className="quiet" onClick={() => go(linkTo(base!))}>Undo changes</button>}
          {saved && edited && <button type="button" onClick={() => store(saved)}>Save changes</button>}
          {(filters.length > 0 || view === "mine") && (!saved || edited) && <button type="button" className="primary" onClick={() => setOpen({ what: "save" })}>{saved ? "Save as new" : "Save"}</button>}
          <button type="button" onClick={() => setOpen({ what: "share" })}>Share</button>
          <button type="button" disabled={waiting || !sorted.length} onClick={() => save(true)} title="Opens in Excel or Google Sheets">Export CSV</button>
        </div>
      </div>
      {ready && <p className="dim scr-line">{ready.line}. <span className="small">A starting point for research, not a recommendation.</span></p>}
      {start && <Start data={data} onYears={(item) => setOpen({ what: "add", start: item })} onAll={() => setOpen({ what: "screens" })} />}

      <div className="scr-chips" role="group" aria-label="Active filters">
        {result.perFilter.map((p, i) => (
          <span className="scr-chip" key={filterParam(p.filter).join()}>
            <button type="button" onClick={() => setOpen({ what: "edit", at: i })} title="Change this filter">{describeFilter(p.filter)}
              {!waiting && p.used && p.without > result.rows.length && <em title={`Without this filter: ${n(p.without)} companies`}>−{n(p.without - result.rows.length)}<span className="mt-hidden"> companies left out only by this filter</span></em>}
              {!p.used && !waiting && <em>not available</em>}
            </button>
            <button type="button" className="scr-chip-x" aria-label={`Remove ${describeFilter(p.filter)}`} onClick={() => drop(i)}>×</button>
          </span>
        ))}
        <button type="button" className={filters.length ? "scr-add" : "scr-add primary"} onClick={() => setOpen({ what: "add" })} title="Shortcut: F">+ Add a filter</button>
        {!filters.some((f) => f.id === "marketCap") && <button type="button" className="scr-add" onClick={() => apply([...filters, { type: "range", id: "marketCap", min: 3e8, max: null }])}>Hide companies under $300M</button>}
        {filters.length > 1 && <button type="button" className="quiet" onClick={clear}>Clear all</button>}
      </div>

      <OldPrices day={data.priceDate} />
      {odd.length > 0 && <p className="scr-news small" role="status">This link has {odd.length === 1 ? "a filter" : `${odd.length} filters`} we don't know, so {odd.length === 1 ? "it was" : "they were"} left out: {odd.join(", ")}.</p>}
      {nowhere.length > 0 && <p className="scr-news small" role="status">No company here has the {nowhere.join(" or the ")}.</p>}
      <div className="scr-bar" ref={results}>
        <p className="scr-count" aria-live="polite">{waiting ? <span className="dim">{broken.length ? "Not counted" : "Counting…"}</span> : <><b>{n(sorted.length)}</b> {sorted.length === 1 ? "company" : "companies"}{filters.length > 0 && <span className="dim"> of {n(data.symbol.length)}</span>}</>}</p>
        {phone && <button type="button" onClick={() => setOpen({ what: "filters" })}>Filters{filters.length > 0 && ` (${filters.length})`}</button>}
        <span className="scr-show"><Segments label="Show results as" value={show} options={phone ? [["list", "List"], ["table", "Table"], ["charts", "Charts"]] : [["table", "Table"], ["charts", "Charts"]]} onChange={(k) => adjust({ show: k === "list" || (k === "table" && !phone) ? "" : k })} /></span>
      </div>
      {!waiting && result.missing > 0 && (
        <p className="scr-missing dim small">
          <Term help="These companies pass every filter we can check, but at least one figure a filter needs is missing: too few years, no such line in its reports, no dividend to measure, or a ratio that means nothing because of a loss.">{gaps ? `Includes ${n(result.missing)} with missing figures` : `${n(result.missing)} more left out: no figure to check`}</Term>
          {" "}<button type="button" className="scr-link" onClick={() => move({ gaps: !gaps })}>{gaps ? "Leave them out" : "Include them"}</button>
        </p>
      )}
      {priced < data.symbol.length * 0.9 && <p className="scr-news small">Prices are in for {n(priced)} of {n(data.symbol.length)} companies so far. Measures that need a price, such as market cap and P/E, only cover those.</p>}
      {news && (news.added.length > 0 || news.gone.length > 0) && (
        <p className="scr-news small"><b>{n(news.added.length)} new, {n(news.gone.length)} gone</b> since {date(news.since)}.{news.gone.length > 0 && <> Gone: {news.gone.slice(0, 12).map((s, i) => <span key={s}>{i > 0 && ", "}<Link to={`/stock/${s}`}>{s}</Link></span>)}{news.gone.length > 12 && ` and ${news.gone.length - 12} more`}.</>}</p>
      )}

      {show === "table" && (
        <div className="scr-views">
          <div className="scr-tabs" role="group" aria-label="Columns to show">
            {VIEWS.map((v) => <button key={v.id} type="button" aria-pressed={v.id === view} onClick={() => adjust({ view: v.id, cols: v.id === "mine" ? mine : [] })}>{v.name}{v.id === "filters" && filters.length > 0 && <em>{filters.length}</em>}</button>)}
          </div>
          <button type="button" onClick={() => setOpen({ what: "columns" })}>Columns</button>
        </div>
      )}
      {show !== "table" && (
        <div className="scr-sort">
          <label>Sort by <MetricSelect data={data} value={sort.id} extra={extra} onChange={(id) => setSort({ id, desc: METRIC[id]?.better !== "low" && !isText(id) && id !== "symbol" })} /></label>
          <button type="button" aria-label={sort.desc ? "Highest first. Switch to lowest first" : "Lowest first. Switch to highest first"} onClick={() => setSort({ id: sort.id, desc: !sort.desc })}>{sort.desc ? "↓" : "↑"}</button>
          {show === "list" ? <label>Also show <MetricSelect data={data} value={secondId} onChange={setSecond} /></label>
            : <label>Chart <select value={state.chart} onChange={(e) => adjust({ chart: e.target.value })}>{SERIES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        </div>
      )}

      {waiting ? (
        broken.length ? <Failed error={`The yearly figures for ${broken.map((id) => seriesOf(id)!.name.toLowerCase()).join(" and ")} couldn't be loaded.`} retry={retry} />
          : stale ? <Failed error="The data has just been updated." retry={() => location.reload()} /> : <Loading what="Loading yearly figures…" />
      ) : !sorted.length ? (
        <div className="empty">
          <h2>No company passes every filter</h2>
          {cuts.length ? (
            <>
              <p className="dim">Removing one of these would help the most:</p>
              <ul className="scr-cuts">{cuts.slice(0, 5).map((c) => <li key={c.i}><span>Without “{describeFilter(c.filter)}”: <b>{n(c.without)}</b> {c.without === 1 ? "company" : "companies"}</span><button type="button" onClick={() => setOpen({ what: "edit", at: c.i })}>Change</button><button type="button" onClick={() => drop(c.i)}>Remove</button></li>)}</ul>
            </>
          ) : <p className="dim">No single filter is the cause. Try loosening two of them, or <button type="button" className="scr-link" onClick={() => move({ filters: [], screen: "" })}>start again</button>.</p>}
        </div>
      ) : show === "table" ? <MetricTable data={data} rows={rows} columns={columns} sort={sort} onSort={setSort} extra={extra} extraFirst selected={selected} onSelect={pick} badges={badges} caption={`${name}: companies ${n((at - 1) * PER_PAGE + 1)} to ${n(Math.min(at * PER_PAGE, sorted.length))}`} />
        : show === "charts" ? <ChartGrid data={data} rows={rows} series={state.chart} history={histories[state.chart]} sortId={sort.id} />
        : <PhoneList data={data} rows={rows} first={{ id: sort.id === "symbol" ? "marketCap" : sort.id, name: sortName, render: extra.find((x) => x.id === sort.id)?.render }} second={secondId} badges={badges} selected={selected} onSelect={pick} />}

      {!waiting && pages > 1 && (
        <nav className="scr-pages" aria-label="Pages of results">
          <button type="button" disabled={at === 1} onClick={() => turn(at - 1)}>Previous</button>
          <span>{n((at - 1) * PER_PAGE + 1)} to {n(Math.min(at * PER_PAGE, sorted.length))} of {n(sorted.length)}</span>
          <button type="button" disabled={at === pages} onClick={() => turn(at + 1)}>Next</button>
        </nav>
      )}
      <p className="dim small">Prices and price measures: close of {date(data.priceDate)}. Financials: each company's latest SEC filing. “TTM” means the last 12 months, or the last full year for companies that report once a year, mostly foreign ones. A dash means the figure is missing or has no meaning.</p>

      {selected.size > 0 && (
        <div className="scr-selected" role="region" aria-label="Selected companies">
          <b>{selected.size} selected</b>
          <button type="button" className="primary" disabled={selected.size < 2} onClick={() => go(`/compare?s=${[...selected].slice(0, 6).join(",")}`)}>Compare{selected.size > 6 && " first 6"}</button>
          {user.watchlists.length > 1 ? (
            <select aria-label="Add to a watchlist" value="" onChange={(e) => addTo(e.target.value)}><option value="" disabled>Add to…</option>{user.watchlists.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
          ) : <button type="button" onClick={() => addTo(user.watchlists[0]?.id)}>Add to watchlist</button>}
          <button type="button" onClick={() => save(false)}>Export</button>
          <button type="button" className="quiet" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}
      <p className={said ? "scr-said on" : "scr-said"} role="status">{said}</p>

      {open?.what === "add" && <AddFilter data={data} filters={filters} gaps={gaps} start={open.start} onApply={apply} onClose={close} />}
      {open?.what === "edit" && filters[open.at] && <EditFilter key={open.at} data={data} filters={filters} gaps={gaps} at={open.at} onApply={(f) => { apply(f); close(); }} onClose={close} />}
      {open?.what === "filters" && <FilterSheet onClear={clear} data={data} filters={filters} gaps={gaps} onApply={apply} onClose={close} onEdit={(i) => setOpen({ what: "edit", at: i })} onAdd={() => setOpen({ what: "add" })} />}
      {open?.what === "screens" && <ScreensDialog data={data} onClose={close} />}
      {open?.what === "share" && <ShareDialog text={words} onClose={close} />}
      {open?.what === "save" && <SaveDialog start={base ? `${base.name}${saved ? " (copy)" : ""}` : filters.length ? describeFilter(filters[0]).slice(0, 60) : "My screen"} onClose={close} onSave={(title) => { store({ id: newId(), name: title }); close(); }} />}
      {open?.what === "columns" && <ColumnsDialog start={view === "mine" ? mine : columns} onClose={close} onSave={(ids) => { saveUser((d) => ({ settings: { ...d.settings, columns: ids } })); adjust({ view: "mine", cols: ids, show: phone ? "table" : "" }); close(); }} />}
    </div>
  );
}

function MetricSelect({ data, value, onChange, extra }: { data: ScreenerData; value: string; onChange: (id: string) => void; extra?: ExtraColumn[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {!!extra?.length && <optgroup label="Year by year">{extra.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
      <optgroup label="Company"><option value="symbol">Ticker</option>{Object.entries(TEXT).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</optgroup>
      {GROUPS.map((g) => <optgroup key={g} label={g}>{METRICS.filter((m) => m.group === g && data.values[m.id]).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>)}
    </select>
  );
}

const FEATURED = ["steady-growers", "high-returns", "cash-machines", "below-usual-price", "dividend-raisers", "strong-balance-sheet"].map((id) => READY_SCREENS.find((s) => s.id === id)).filter((s) => !!s);
/** Shown before any filter is set, so a first visit has an obvious next step. */
function Start({ data, onYears, onAll }: { data: ScreenerData; onYears: (item: Item) => void; onAll: () => void }) {
  const counts = useCounts(data, FEATURED);
  return (
    <section className="scr-start" aria-label="Where to start">
      <p className="dim">A screener narrows {n(data.symbol.length)} companies down to the ones that fit what you're looking for. Start with a sentence, or open a ready-made screen.</p>
      <button type="button" className="scr-prompt" onClick={() => onYears(YEAR_ITEMS[0])}>
        <span><mark>Revenue</mark> <mark>grew</mark> in at least <mark>9</mark> of the last <mark>10</mark> years</span><b>Fill in this sentence</b>
      </button>
      <div className="scr-cards">{FEATURED.map((s, i) => <ReadyCard key={s.id} screen={s} n={counts[i]} />)}</div>
      <p><button type="button" className="scr-link" onClick={onAll}>See all {READY_SCREENS.length} ready-made screens</button> <span className="dim small">Starting points for research, not recommendations.</span></p>
    </section>
  );
}
