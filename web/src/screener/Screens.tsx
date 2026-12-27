// Ready-made and saved screens, saving, sharing and choosing columns.
import { useMemo, useState } from "react";
import { GROUPS, METRIC, METRICS } from "../../../shared/metrics.ts";
import type { ScreenerData } from "../../../shared/types.ts";
import { go, Link } from "../nav.tsx";
import { describeFilter, isText, READY_SCREENS, runScreen, seriesNeeded, TEXT, useHistories, type ReadyScreen } from "../screens.ts";
import { saveUser, useUser } from "../store.ts";
import { Dialog } from "./Dialog.tsx";
import { forget } from "./seen.ts";
import { linkTo, MY_START, type SavedScreen } from "./state.ts";

/** How many companies each screen finds right now. Null until its yearly figures are in. */
export function useCounts(data: ScreenerData, screens: (ReadyScreen | SavedScreen)[]): (number | null)[] {
  const { histories } = useHistories(screens.flatMap((s) => seriesNeeded(s.filters)));
  return useMemo(() => screens.map((s) => { const r = runScreen(data, s.filters, histories, (s as SavedScreen).includeMissing); return r.waiting.length ? null : r.rows.length; }), [data, histories, screens]);
}
const count = (n: number | null) => (n === null ? "…" : n.toLocaleString("en-US"));

export function ReadyCard({ screen, n, onOpen }: { screen: ReadyScreen; n: number | null; onOpen?: () => void }) {
  return (
    <Link to={linkTo(screen)} className="scr-card" onClickCapture={onOpen}>
      <b>{screen.name}</b><span className="scr-card-n">{count(n)}</span><span className="scr-card-line">{screen.line}</span>
    </Link>
  );
}

export function ScreensDialog({ data, onClose }: { data: ScreenerData; onClose: () => void }) {
  const mine = useUser().screens as SavedScreen[], [naming, setNaming] = useState<string | null>(null), [name, setName] = useState(""), [asking, setAsking] = useState<string | null>(null);
  const ready = useCounts(data, READY_SCREENS), saved = useCounts(data, mine), groups = [...new Set(READY_SCREENS.map((s) => s.group))];
  const rename = (id: string) => { const n = name.trim(); if (n) saveUser((d) => ({ screens: d.screens.map((s) => (s.id === id ? { ...s, name: n.slice(0, 80) } : s)) })); setNaming(null); };
  return (
    <Dialog wide title="Screens" onClose={onClose}>
      <div className="scr-screens">
        <section>
          <h3>My screens</h3>
          {!mine.length && <p className="dim">Nothing saved yet. Set some filters, then press Save.</p>}
          <ul className="scr-mine">
            {mine.map((s, i) => (
              <li key={s.id}>
                {naming === s.id ? (
                  <form onSubmit={(e) => { e.preventDefault(); rename(s.id); }}><input className="scr-find" autoFocus aria-label="Screen name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /><button className="primary">Save</button><button type="button" onClick={() => setNaming(null)}>Cancel</button></form>
                ) : asking === s.id ? (
                  <><span>Delete “{s.name}”? This can't be undone.</span><button type="button" onClick={() => { saveUser((d) => ({ screens: d.screens.filter((x) => x.id !== s.id) })); forget(s.id); setAsking(null); }}>Delete</button><button type="button" onClick={() => setAsking(null)}>Keep</button></>
                ) : (
                  <>
                    <button type="button" className="scr-open" onClick={() => { onClose(); go(linkTo(s)); }}><b>{s.name}</b> <span className="dim">{count(saved[i])} now</span><span className="dim small">{s.filters.map(describeFilter).join(" · ") || "All companies"}</span></button>
                    <button type="button" className="quiet" onClick={() => { setNaming(s.id); setName(s.name); }}>Rename</button><button type="button" className="quiet" onClick={() => setAsking(s.id)}>Delete</button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
        <p className="dim small">Ready-made screens are starting points for research, not recommendations. The number is how many companies match now.</p>
        {groups.map((g) => (
          <section key={g}><h3>{g}</h3><div className="scr-cards">{READY_SCREENS.map((s, i) => s.group === g && <ReadyCard key={s.id} screen={s} n={ready[i]} onOpen={onClose} />)}</div></section>
        ))}
      </div>
    </Dialog>
  );
}

export function SaveDialog({ start, onSave, onClose }: { start: string; onSave: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(start), ok = name.trim().length > 0;
  return (
    <Dialog title="Save this screen" onClose={onClose} foot={<><button type="button" onClick={onClose}>Cancel</button><button type="submit" form="scr-save" className="primary" disabled={!ok}>Save</button></>}>
      <form id="scr-save" className="scr-form" onSubmit={(e) => { e.preventDefault(); if (ok) onSave(name.trim()); }}>
        <label>Name<input className="scr-find" data-focus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} /></label>
        <p className="dim small">Keeps the filters, columns and sorting. When you open it again on another day, it shows which companies are new and which are gone.</p>
      </form>
    </Dialog>
  );
}

export function ShareDialog({ text, onClose }: { text: string; onClose: () => void }) {
  const [done, setDone] = useState(""), link = location.href;
  const copy = async (what: string, value: string) => { try { await navigator.clipboard.writeText(value); setDone(what); } catch { setDone("fail"); } };
  return (
    <Dialog title="Share this screen" onClose={onClose}>
      <div className="scr-form">
        <label>Link<input className="scr-find" readOnly value={link} onFocus={(e) => e.target.select()} /></label>
        <p className="scr-quick"><button type="button" className="primary" onClick={() => copy("link", link)}>{done === "link" ? "Link copied" : "Copy link"}</button><button type="button" onClick={() => copy("text", text)}>{done === "text" ? "Text copied" : "Copy as text"}</button></p>
        {done === "fail" && <p role="alert">The browser didn't allow copying. Select the link above and copy it yourself.</p>}
        <pre className="scr-text">{text}</pre>
        <p className="dim small">The link opens the same filters, columns and sorting. The other person needs this app's password too. Nothing from your watchlist or notes is in the link.</p>
      </div>
    </Dialog>
  );
}

const nameOf = (id: string) => (isText(id) ? TEXT[id] : METRIC[id].name);
export function ColumnsDialog({ start, onSave, onClose }: { start: string[]; onSave: (ids: string[]) => void; onClose: () => void }) {
  const [ids, setIds] = useState(start), [find, setFind] = useState(""), q = find.trim().toLowerCase();
  const all = [{ group: "Company", list: Object.entries(TEXT).map(([id, name]) => ({ id, name, help: "" })) }, ...GROUPS.map((g) => ({ group: g as string, list: METRICS.filter((m) => m.group === g).map((m) => ({ id: m.id, name: m.name, help: m.help })) }))];
  const move = (i: number, by: number) => setIds((l) => { const n = [...l], [x] = n.splice(i, 1); n.splice(i + by, 0, x); return n; });
  return (
    <Dialog wide title="Choose columns" onClose={onClose} foot={<><p className="scr-live dim">{ids.length} {ids.length === 1 ? "column" : "columns"}</p><button type="button" onClick={() => setIds(MY_START)}>Reset</button><button type="button" className="primary" disabled={!ids.length} onClick={() => onSave(ids)}>Show these columns</button></>}>
      <div className="scr-columns">
        <section>
          <h3>In this order</h3>
          <ol>
            {ids.map((id, i) => (
              <li key={id}><span>{nameOf(id)}</span>
                <button type="button" className="quiet" disabled={i === 0} aria-label={`Move ${nameOf(id)} up`} onClick={() => move(i, -1)}>↑</button>
                <button type="button" className="quiet" disabled={i === ids.length - 1} aria-label={`Move ${nameOf(id)} down`} onClick={() => move(i, 1)}>↓</button>
                <button type="button" className="quiet" aria-label={`Remove ${nameOf(id)}`} onClick={() => setIds(ids.filter((x) => x !== id))}>×</button></li>
            ))}
          </ol>
        </section>
        <section>
          <input className="scr-find" type="search" placeholder="Find a column" aria-label="Find a column" value={find} onChange={(e) => setFind(e.target.value)} />
          {all.map(({ group, list }) => {
            const some = list.filter((m) => !q || m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.help.toLowerCase().includes(q));
            return some.length > 0 && (
              <fieldset key={group}><legend>{group}</legend>
                {some.map((m) => <label key={m.id} title={m.help}><input type="checkbox" checked={ids.includes(m.id)} disabled={ids.length >= 40 && !ids.includes(m.id)} onChange={() => setIds(ids.includes(m.id) ? ids.filter((x) => x !== m.id) : [...ids, m.id])} /><span>{m.name}</span></label>)}
              </fieldset>
            );
          })}
        </section>
      </div>
    </Dialog>
  );
}
