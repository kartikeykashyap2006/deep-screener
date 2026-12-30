// Adding and changing filters, always showing how many companies would match before anything is applied.
import { useEffect, useMemo, useRef, useState } from "react";
import { METRIC } from "../../../shared/metrics.ts";
import type { Filter, ScreenerData } from "../../../shared/types.ts";
import { describeFilter, filterParam, isKnown, runScreen, seriesNeeded, TEXT, useHistories, type TextFilter } from "../screens.ts";
import { Dialog } from "./Dialog.tsx";
import { RangeEditor, TextEditor, YearsEditor } from "./Editors.tsx";
import { GROUP_NAMES, inGroup, ITEMS, searchItems, type Item } from "./items.ts";
import { usePhone } from "./state.ts";

const companies = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "company" : "companies"}`;
const titleOf = (f: Filter) => (f.type === "years" ? "Year by year" : f.type === "text" ? TEXT[f.id] : METRIC[f.id].name);
/** The same measure is changed rather than added twice. Year-by-year filters can repeat, since each says something different. */
const twin = (filters: Filter[], f: Filter) => (f.type === "years" ? -1 : filters.findIndex((x) => x.type === f.type && x.id === f.id));

type Common = { data: ScreenerData; filters: Filter[]; gaps: boolean; onApply: (filters: Filter[]) => void; onClose: () => void };

/** One filter's form with the live count. `at` is its place in the list, or -1 for a new one. */
function useDraft({ data, filters, gaps }: Common, at: number, draft: Filter | null) {
  const others = useMemo(() => filters.filter((_, i) => i !== at), [filters, at]);
  const ready = !!draft && isKnown(draft), next = useMemo(() => (ready ? (at < 0 ? [...others, draft] : filters.map((f, i) => (i === at ? draft : f))) : others), [others, draft, ready]);
  const { histories, failed, retry } = useHistories([...seriesNeeded(filters), ...(draft?.type === "years" ? [draft.id] : [])]);
  const result = useMemo(() => runScreen(data, next, histories, gaps), [data, next, histories, gaps]);
  const within = useMemo(() => runScreen(data, others, histories, gaps).rows, [data, others, histories, gaps]);
  return { ready, next, histories, failed, retry, result, within, waiting: result.waiting.length > 0 };
}
function Form({ data, draft, onChange, d }: { data: ScreenerData; draft: Filter; onChange: (f: Filter) => void; d: ReturnType<typeof useDraft> }) {
  return draft.type === "range" ? <RangeEditor key={draft.id} data={data} filter={draft} onChange={onChange} />
    : draft.type === "text" ? <TextEditor key={draft.id} data={data} filter={draft} onChange={onChange} within={d.within} />
    : <YearsEditor data={data} filter={draft} onChange={onChange} histories={d.histories} failed={d.failed.includes(draft.id)} retry={d.retry} />;
}
const Count = ({ d, others, incomplete }: { d: ReturnType<typeof useDraft>; others: number; incomplete: string }) => (
  <p className="scr-live" aria-live="polite">
    {!d.ready ? <span className="dim">{incomplete}</span> : d.waiting ? <span className="dim">{d.failed.length ? "Couldn't load the yearly figures" : "Counting…"}</span>
      : <><b>{companies(d.result.rows.length)}</b> <span className="dim">{d.result.rows.length === 1 ? "matches" : "match"}{others > 0 && ` with your ${others === 1 ? "other filter" : `${others} other filters`}`}</span></>}
  </p>
);
const incomplete = (f: Filter | null) => (f?.type === "text" ? "Tick at least one" : f?.type === "range" ? "Choose or type a limit" : "Type a number");

/** Changes one active filter. */
export function EditFilter({ at, ...rest }: Common & { at: number }) {
  const { data, filters, onApply, onClose } = rest, [draft, setDraft] = useState(filters[at]), d = useDraft(rest, at, draft);
  return (
    <Dialog title={titleOf(draft)} onClose={onClose} foot={
      <>
        <Count d={d} others={filters.length - 1} incomplete={incomplete(draft)} />
        <button type="button" onClick={() => onApply(filters.filter((_, i) => i !== at))}>Remove</button>
        <button type="button" className="primary" disabled={!d.ready} onClick={() => onApply(d.next)}>{d.ready && !d.waiting ? `Show ${companies(d.result.rows.length)}` : "Apply"}</button>
      </>
    }>
      <div className="scr-form"><Form data={data} draft={draft} onChange={setDraft} d={d} /></div>
    </Dialog>
  );
}

/** Browse or search every measure, then set it. */
export function AddFilter({ start, ...rest }: Common & { start?: Item | string }) {
  const { data, filters, onApply, onClose } = rest, phone = usePhone(), first = typeof start === "object" ? start : undefined;
  const [group, setGroup] = useState(typeof start === "string" ? start : first?.group ?? "Popular"), [find, setFind] = useState(""), [item, setItem] = useState<Item | undefined>(first);
  const [draft, setDraft] = useState<Filter | null>(first?.draft ?? null), at = draft ? twin(filters, draft) : -1, d = useDraft(rest, at, draft), body = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  // A measure nobody has a figure for would be an empty filter.
  const items = useMemo(() => ITEMS.filter((i) => i.draft.type === "years" || (i.draft.type === "text" ? data[i.draft.id]?.some(Boolean) : data.values[i.key]?.some((v) => v !== null))), [data]);
  const found = useMemo(() => {
    if (!find.trim()) return inGroup(items, group);
    // "energy" or "banks" should lead straight to that sector or industry.
    const q = find.trim().toLowerCase(), words: Item[] = [];
    if (q.length > 1) for (const id of ["sector", "industry", "country", "exchange"] as const) {
      const count = new Map<string, number>();
      for (const v of data[id]) if (v && v.toLowerCase().split(/[\s,&/-]+/).some((w, i, all) => all.slice(i).join(" ").startsWith(q.replace(/[\s,&/-]+/g, " ")))) count.set(v, (count.get(v) ?? 0) + 1);
      for (const [v, n] of [...count].sort((a, b) => b[1] - a[1]).slice(0, 3)) words.push({ key: `${id}:${v}`, name: `${TEXT[id]}: ${v}`, group: "Company", help: companies(n), words: [], draft: { type: "text", id, any: [v] } });
    }
    const measures = searchItems(items, find);
    return [...measures.slice(0, 3), ...words, ...measures.slice(3)].slice(0, 30);
  }, [items, group, find, data]);
  const open = (i: Item) => {
    const k = twin(filters, i.draft), have = k < 0 ? null : filters[k];
    // An active filter opens as it stands; a sector picked by name joins the ones already chosen.
    setDraft(have?.type === "text" ? { ...have, any: [...new Set([...have.any, ...(i.draft as TextFilter).any])] } : have ?? i.draft);
    setItem(i);
  };
  useEffect(() => { body.current?.scrollTo(0, 0); }, [group, find, item]);
  const form = item && draft;
  const finish = (more: boolean) => { onApply(d.next); if (more) { setItem(undefined); setDraft(null); setFind(""); if (!phone) search.current?.focus(); } else onClose(); };
  const listing = (
    <div className="scr-pick">
      <nav className="scr-groups" aria-label="Groups of filters">
        {GROUP_NAMES.filter((g) => inGroup(items, g).length).map((g) => <button key={g} type="button" aria-pressed={!find && g === group} onClick={() => { setGroup(g); setFind(""); }}>{g === "Year by year" ? <>{g} <em>10+ years</em></> : g}</button>)}
      </nav>
      <div className="scr-items" ref={body}>
        {!find && group === "Year by year" && <p className="dim small">These check every single year, not just the average. Pick a starting point, then change any word in it.</p>}
        <ul>
          {found.map((i) => (
            <li key={i.key}><button type="button" aria-pressed={item?.key === i.key} onClick={() => open(i)}>
              <b>{i.name}{i.draft.type !== "years" && twin(filters, i.draft) >= 0 && <em className="mt-badge">Active</em>}</b><span>{i.help}</span>
            </button></li>
          ))}
          {!found.length && <li className="dim">Nothing matches “{find}”. Try a simpler word, such as sales, debt or dividend.</li>}
        </ul>
      </div>
    </div>
  );
  const pane = form && (
    <div className="scr-form" key={item.key}>
      {!phone && <h3>{draft.type === "years" ? "Fill in the sentence" : titleOf(draft)}</h3>}
      <Form data={data} draft={draft} onChange={setDraft} d={d} />
    </div>
  );
  return (
    <Dialog wide title={phone && form ? titleOf(draft) : "Add a filter"} onClose={onClose} onBack={phone && form ? () => { setItem(undefined); setDraft(null); } : undefined} foot={form ? (
      <>
        <Count d={d} others={filters.length - (at < 0 ? 0 : 1)} incomplete={incomplete(draft)} />
        <button type="button" disabled={!d.ready} onClick={() => finish(true)}>{phone ? "Add another" : "Add and pick another"}</button>
        <button type="button" className="primary" disabled={!d.ready} onClick={() => finish(false)}>{d.ready && !d.waiting ? `Show ${companies(d.result.rows.length)}` : "Add filter"}</button>
      </>
    ) : (
      <>
        {!phone && <p className="scr-live dim">{filters.length ? `${filters.length} ${filters.length === 1 ? "filter" : "filters"} so far` : "No filters yet"}</p>}
        <button type="button" className={filters.length ? "primary" : undefined} onClick={onClose}>{filters.length ? `Show ${d.waiting ? "results" : companies(d.result.rows.length)}` : "Close"}</button>
      </>
    )}>
      {!(phone && form) && (
        <input ref={search} className="scr-find" type="search" data-focus={phone ? undefined : true} placeholder="Search, such as sales, P/E, dividend or banks" aria-label="Search filters" value={find} onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && found[0]) { e.preventDefault(); open(found[0]); } }} />
      )}
      {phone ? pane ?? listing : <div className="scr-two">{listing}{pane ?? <div className="scr-form scr-hint"><p className="dim">Pick a measure to see what it means, how all companies are spread, and how many would match.</p></div>}</div>}
    </Dialog>
  );
}

/** Phone: every active filter in one sheet. */
export function FilterSheet({ data, filters, gaps, onApply, onClose, onEdit, onAdd, onClear }: Common & { onClear: () => void; onEdit: (at: number) => void; onAdd: () => void }) {
  const { histories } = useHistories(seriesNeeded(filters)), result = useMemo(() => runScreen(data, filters, histories, gaps), [data, filters, histories, gaps]);
  return (
    <Dialog title={`Filters (${filters.length})`} onClose={onClose} foot={<button type="button" className="primary scr-full" onClick={onClose}>Show {result.waiting.length ? "results" : companies(result.rows.length)}</button>}>
      <ul className="scr-active">
        {result.perFilter.map((p, i) => (
          <li key={filterParam(p.filter).join()}>
            <button type="button" onClick={() => onEdit(i)}><b>{describeFilter(p.filter)}</b><span className="dim small">{!p.used ? "Loading or not available" : p.without > result.rows.length ? `Without it: ${companies(p.without)}` : "Leaves out nobody the others don't"}</span></button>
            <button type="button" className="scr-x" aria-label={`Remove ${describeFilter(p.filter)}`} onClick={() => onApply(filters.filter((_, k) => k !== i))}>×</button>
          </li>
        ))}
        {!filters.length && <li className="dim">No filters yet, so every company is listed.</li>}
      </ul>
      <p className="scr-quick"><button type="button" onClick={onAdd}>+ Add a filter</button>{filters.length > 0 && <button type="button" className="quiet" onClick={onClear}>Clear all</button>}</p>
    </Dialog>
  );
}
