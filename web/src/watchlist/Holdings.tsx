import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { IndexEntry, Value } from "../../../shared/types.ts";
import { Picker } from "../compare/Picker.tsx";
import { fixed, percent, portion } from "../format.ts";
import { Link } from "../nav.tsx";
import { indexOf, useScreener } from "../screenerData.ts";
import { getUser, newId, saveUser, useUser } from "../store.ts";
import { Change, downloadCsv, Empty } from "../ui.tsx";
import { amount, notYetIn, positions, readHoldings, split, totals, type Holding, MOST as LARGEST } from "./portfolio.ts";
import { asOf, dayChange, type Quotes } from "./quotes.ts";

/** Far more than a person holds, and still quick to show and to share between devices. */
const MOST = 1000;
const number = (t: string) => { const v = amount(t); return v !== null && v >= 0 ? v : null; };
const money = (v: Value) => (v === null ? "–" : `${v < 0 ? "-" : ""}$${fixed(Math.abs(v))}`);
const Signed = ({ value, ratio }: { value: Value; ratio?: Value }) => value === null ? <span className="dim">–</span> : <span className={value > 0 ? "up" : value < 0 ? "down" : "dim"}>{value > 0 ? "+" : ""}{money(value)}{ratio !== undefined && ratio !== null && ` (${percent(ratio, 1, true)})`}</span>;

export function HoldingsTab({ catalog, quotes, error, tell, linkTo, nameOf }: { catalog: IndexEntry[]; quotes: Quotes; error?: string; tell: (text: string, undo: () => void) => void; linkTo: (s: string) => string; nameOf: (s: string) => string }) {
  const { holdings } = useUser(), { data } = useScreener(), [form, setForm] = useState<Holding | "new" | null>(null), [problem, setProblem] = useState(""), file = useRef<HTMLInputElement>(null);
  const rows = useMemo(() => positions(holdings, quotes).sort((a, b) => (b.value ?? -1) - (a.value ?? -1)), [holdings, quotes]), sum = totals(rows);
  const groups = useMemo(() => {
    // Other share classes, such as GOOG, are listed under the company's main ticker.
    const kinds = new Map(catalog.flatMap((c) => [c.symbol, ...c.aliases].map((s) => [s, c] as const)));
    return split(rows, (s) => { const r = data ? indexOf(data, s) : -1, c = kinds.get(s); return (r >= 0 && data!.sector[r]) || c?.sector || (c?.kind === "etf" ? "Funds" : "Funds and others"); });
  }, [rows, data, catalog]);
  const load = async (f: File | undefined) => {
    if (!f) return;
    const { found, skipped, problem } = readHoldings(await f.text()), have = getUser().holdings, fresh = notYetIn(have, found), known = found.length - fresh.length;
    const fit = fresh.slice(0, Math.max(0, MOST - have.length)), over = fresh.length - fit.length, lines = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "line was" : "lines were"}`;
    setProblem(problem ?? [skipped && `${lines(skipped)} left out: no ticker or share count.`, known && `${lines(known)} already in your holdings, so not added again.`, over && `${lines(over)} left out: there's room for ${MOST.toLocaleString("en-US")} holdings.`].filter(Boolean).join(" "));
    if (!fit.length) return;
    const added = fit.map((h) => ({ ...h, id: newId() })), ids = new Set(added.map((h) => h.id));
    saveUser((d) => ({ holdings: [...d.holdings, ...added] }));
    tell(`${added.length} ${added.length === 1 ? "holding" : "holdings"} added from the file.`, () => saveUser((d) => ({ holdings: d.holdings.filter((h) => !ids.has(h.id)) })));
  };
  const remove = (h: Holding) => {
    const { id, symbol, shares, cost, date } = h;
    saveUser((d) => ({ holdings: d.holdings.filter((x) => x.id !== id) })); setForm(null);
    tell(`${symbol} removed from your holdings.`, () => saveUser((d) => ({ holdings: [...d.holdings, { id, symbol, shares, cost, ...(date && { date }) }] })));
  };
  const chooser = <input ref={file} type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ""; }} />;
  const actions = <div className="wl-tools">
    <button type="button" className="primary" onClick={() => setForm("new")}>Add a holding</button>
    <button type="button" onClick={() => file.current?.click()}>Import CSV</button>
    {holdings.length > 0 && <button type="button" onClick={() => downloadCsv("holdings.csv", [["Symbol", "Shares", "Average cost", "Date"], ...holdings.map((h) => [h.symbol, h.shares, h.cost, h.date])])}>Export CSV</button>}{chooser}
  </div>;
  const editor = form && <HoldingForm key={form === "new" ? "new" : form.id} start={form === "new" ? undefined : form} catalog={catalog} onClose={() => setForm(null)} onRemove={remove} />;
  if (!holdings.length) return <Empty title="No holdings yet"><p className="dim">Write down what you own to see its value, today's change, your gain and how it splits by sector. This is only a record: nothing is bought or sold here.</p>{actions}{editor}{problem && <p role="status">{problem}</p>}<p className="dim small">A CSV needs a heading row with Symbol and Shares. Average cost and Date are optional.</p></Empty>;
  const top = groups[0]?.[1] ?? 1;
  return <>
    <dl className="wl-sums">
      <div><dt>Total value</dt><dd>{money(sum.value)}</dd></div>
      <div><dt>Today</dt><dd><Signed value={sum.day} ratio={sum.dayRatio} /></dd></div>
      <div><dt>Total gain</dt><dd><Signed value={sum.gain} ratio={sum.gainRatio} /></dd></div>
    </dl>
    {(sum.noPrice > 0 || sum.noCost > 0) && <p className="dim small">{sum.noPrice > 0 && `${sum.noPrice === 1 ? "1 holding has no price, so it isn't" : `${sum.noPrice} holdings have no price, so they aren't`} counted. `}{sum.noCost > 0 && `${sum.noCost === 1 ? "1 holding has no cost, so it isn't" : `${sum.noCost} holdings have no cost, so they aren't`} part of the total gain.`}</p>}
    {error && <p className="dim small" role="status">{error} The last known prices are shown.</p>}
    {actions}{editor}{problem && <p className="dim small" role="status">{problem}</p>}
    <div className="scroll">
      <table className="wl-holdings">
        <thead><tr><th scope="col">Holding</th><th scope="col">Value</th><th scope="col">Today</th><th scope="col">Gain</th><th scope="col">Share of total</th><th scope="col">Price</th><th scope="col">Shares</th><th scope="col">Average cost</th><th scope="col" aria-label="Edit" /></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}><th scope="row"><Link to={linkTo(r.symbol)}><b>{r.symbol}</b><span className="dim small">{nameOf(r.symbol)}</span></Link></th>
            <td><b>{money(r.value)}</b></td><td><Signed value={r.day} /> <Change value={dayChange(quotes[r.symbol])} /></td><td><Signed value={r.gain} ratio={r.gainRatio} /></td>
            <td>{portion(r.value !== null && sum.value ? r.value / sum.value : null)}</td><td>{fixed(r.price)}</td><td>{r.shares.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td><td>{fixed(r.cost)}</td><td><button type="button" className="quiet" aria-label={`Edit ${r.symbol}`} onClick={() => setForm({ id: r.id, symbol: r.symbol, shares: r.shares, cost: r.cost, ...(r.date && { date: r.date }) })}>Edit</button></td></tr>
        ))}</tbody>
      </table>
    </div>
    <p className="dim small">{asOf(quotes, holdings.map((h) => h.symbol))}. In US dollars, without dividends, fees or tax.</p>
    {groups.length > 0 && <section className="wl-split" aria-labelledby="wl-split"><h2 id="wl-split">Split by sector</h2>
      <ul>{groups.map(([name, value, share]) => <li key={name}><span>{name}</span><i aria-hidden="true"><i style={{ width: `${(value / top) * 100}%` }} /></i><span><b>{portion(share)}</b> <span className="dim">{money(value)}</span></span></li>)}</ul></section>}
  </>;
}

function HoldingForm({ start, catalog, onClose, onRemove }: { start?: Holding; catalog: IndexEntry[]; onClose: () => void; onRemove: (h: Holding) => void }) {
  const [symbol, setSymbol] = useState(start?.symbol ?? ""), [shares, setShares] = useState(start ? String(start.shares) : ""), [cost, setCost] = useState(start?.cost != null ? String(start.cost) : ""), [date, setDate] = useState(start?.date ?? "");
  // Pressing Edit far down the list would otherwise open the form out of sight.
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: "nearest" }); box.current?.focus({ preventScroll: true }); }, []);
  const n = number(shares), c = number(cost), ready = symbol !== "" && !!n && (cost.trim() === "" || c !== null);
  const huge = [shares, cost].some((t) => /^\d+(\.\d*)?$/.test(t.replace(/[$,\s]/g, "")) && Number(t.replace(/[$,\s]/g, "")) > LARGEST);
  const hint = huge ? "That number is too large: one billion is the most that can be saved." : shares.trim() && !n ? "Write the number of shares as a plain number, such as 10 or 2.5." : cost.trim() && c === null ? "Write the cost as a plain number, such as 150.25, or leave it empty." : "";
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const next: Holding = { id: start?.id ?? newId(), symbol, shares: n!, cost: c, ...(date && { date }) };
    saveUser((d) => ({ holdings: start ? d.holdings.map((h) => (h.id === start.id ? next : h)) : [...d.holdings, next] }));
    onClose();
  };
  return (
    <form ref={box} tabIndex={-1} className="card wl-form" onSubmit={save} aria-label={start ? `Edit ${start.symbol}` : "Add a holding"}>
      <div className="wl-field">{symbol ? <><span>Company or fund</span><span className="wl-chosen"><b>{symbol}</b>{!start && <button type="button" onClick={() => setSymbol("")}>Change</button>}</span></> : <><span>Company or fund</span><Picker catalog={catalog} any shares label="Company or fund" placeholder="Name or ticker" onPick={setSymbol} /></>}</div>
      <label>Shares<input inputMode="decimal" autoComplete="off" value={shares} onChange={(e) => setShares(e.target.value)} /></label>
      <label>Average cost per share<input inputMode="decimal" autoComplete="off" placeholder="Optional" value={cost} onChange={(e) => setCost(e.target.value)} /></label>
      <label>Date bought<input type="date" max={new Date().toLocaleDateString("en-CA")} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      {hint && <p className="dim small" role="status">{hint}</p>}
      <div className="wl-tools"><button className="primary" disabled={!ready}>Save</button><button type="button" onClick={onClose}>Cancel</button>{start && <button type="button" className="quiet" onClick={() => onRemove(start)}>Delete</button>}</div>
    </form>
  );
}
