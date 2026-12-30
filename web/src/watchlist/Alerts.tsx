import { useEffect, useMemo, useState } from "react";
import { fixed } from "../format.ts";
import { Link } from "../nav.tsx";
import { newId, saveUser, useUser } from "../store.ts";
import { Empty } from "../ui.tsx";
import { check, markSeen, reached, useHits, type Alert } from "./alerts.ts";
import { amount } from "./portfolio.ts";
import { useQuotes, type Quotes } from "./quotes.ts";
import { tell } from "./undo.tsx";
import "./watchlist.css";

/** Four decimals only where two would show another price, as with shares under a dollar. */
const usd = (v: number) => `$${fixed(v, Math.abs(v * 100 - Math.round(v * 100)) < 1e-6 ? 2 : 4)}`;
const words = (a: Alert) => (a.above !== null ? `rises to ${usd(a.above)}` : `falls to ${usd(a.below!)}`);
const when = (t: number) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const OPEN_ONLY = "Alerts are checked only while Deep Screener is open. Nothing is sent to your phone or email.";

/** Adds a level for one company. Which side to watch follows from today's price. */
export function AlertForm({ symbol, price }: { symbol: string; price?: number }) {
  const [text, setText] = useState(""), level = amount(text) ?? 0, good = level >= 0.0001, { alerts } = useUser();
  const rising = price === undefined ? null : level > price, same = good && level === price;
  const there = good && alerts.some((a) => a.symbol === symbol && (rising ? a.above : a.below) === level), ready = good && rising !== null && !same && !there;
  return (
    <form className="wl-alert-form" onSubmit={(e) => {
      e.preventDefault();
      if (!ready) return;
      saveUser((d) => ({ alerts: [...d.alerts, { id: newId(), symbol, above: rising ? level : null, below: rising ? null : level }] }));
      setText("");
    }}>
      <label>Tell me when {symbol} reaches<input inputMode="decimal" autoComplete="off" placeholder={price ? fixed(price) : "Price"} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <button disabled={!ready}>Set alert</button>
      <span className="dim small" role="status">{rising === null ? "Waiting for today's price." : same ? "That's the price now." : there ? "You already have that alert." : good ? `You'll see a note when it ${rising ? "rises" : "falls"} to ${usd(level)}.` : text.trim() ? "Write the price as a plain number, such as 150.25." : ""}</span>
    </form>
  );
}

/** Changes the price of an alert. It counts as a new one, so it can be reached again. */
function EditAlert({ alert, price, close }: { alert: Alert; price?: number; close: () => void }) {
  const was = alert.above ?? alert.below!, [text, setText] = useState(String(was)), level = amount(text) ?? 0, { alerts } = useUser();
  const rising = price === undefined ? null : level > price, there = alerts.some((a) => a.id !== alert.id && a.symbol === alert.symbol && (rising ? a.above : a.below) === level);
  const ready = level >= 0.0001 && rising !== null && level !== price && !there;
  return (
    <form className="wl-alert-form" onSubmit={(e) => {
      e.preventDefault();
      if (!ready) return;
      if (level !== was) saveUser((d) => ({ alerts: d.alerts.map((a) => (a.id === alert.id ? { ...a, id: newId(), above: rising ? level : null, below: rising ? null : level } : a)) }));
      close();
    }}>
      <label>New price for {alert.symbol}<input autoFocus inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} /></label>
      <div className="wl-alert-do"><button disabled={!ready}>Save</button><button type="button" className="quiet" onClick={close}>Cancel</button></div>
      <span className="dim small" role="status">{rising === null ? "Waiting for today's price." : there ? "You already have that alert." : level === price ? "That's the price now." : ready ? `You'll see a note when it ${rising ? "rises" : "falls"} to ${usd(level)}.` : "Write the price as a plain number, such as 150.25."}</span>
    </form>
  );
}

export function AlertRow({ alert, price }: { alert: Alert; price?: number }) {
  const hit = useHits()[alert.id], [editing, setEditing] = useState(false);
  const renew = () => saveUser((d) => ({ alerts: d.alerts.map((a) => (a.id === alert.id ? { ...a, id: newId() } : a)) }));
  if (editing) return <li><EditAlert alert={alert} price={price} close={() => setEditing(false)} /></li>;
  return (
    <li className="wl-alert">
      <span>When it {words(alert)}{hit && <span className="dim"> · Reached at {usd(hit.price)}, {when(hit.at)} your time</span>}</span>
      {/* Watching again only makes sense once the price is back on the other side. */}
      {hit && price !== undefined && !reached(alert, price) && <button type="button" onClick={renew}>Watch again</button>}
      <button type="button" className="quiet" aria-label={`Change the ${alert.symbol} alert`} onClick={() => setEditing(true)}>Edit</button>
      <button type="button" className="quiet" aria-label={`Delete the ${alert.symbol} alert`} onClick={() => { saveUser((d) => ({ alerts: d.alerts.filter((a) => a.id !== alert.id) })); tell(`${alert.symbol} alert deleted.`, () => saveUser((d) => (d.alerts.some((a) => a.id === alert.id) ? {} : { alerts: [...d.alerts, alert] }))); }}>Delete</button>
    </li>
  );
}

export function AlertsTab({ quotes, linkTo }: { quotes: Quotes; linkTo: (s: string) => string }) {
  const { alerts } = useUser(), symbols = [...new Set(alerts.map((a) => a.symbol))].sort();
  if (!symbols.length) return <Empty title="No price alerts yet"><p className="dim">In a watchlist, open a company with the arrow at the end of its row and set a price. {OPEN_ONLY}</p></Empty>;
  return <>
    <p className="dim small">{OPEN_ONLY}</p>
    {symbols.map((s) => <section key={s} className="wl-alert-group"><h2><Link to={linkTo(s)}>{s}</Link> <span className="dim">{fixed(quotes[s]?.price)}</span></h2><ul>{alerts.filter((a) => a.symbol === s).map((a) => <AlertRow key={a.id} alert={a} price={quotes[s]?.price} />)}</ul><AlertForm symbol={s} price={quotes[s]?.price} /></section>)}
  </>;
}

// The app and the watchlist page may both ask for it. Only the first in line shows, and the next takes over when it leaves.
const line: ((on: boolean) => void)[] = [];
/** Watches prices for every alert and shows a note when one is reached. */
export function AlertWatcher() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    line.push(setOn);
    line[0](true);
    return () => { line.splice(line.indexOf(setOn), 1); line[0]?.(true); };
  }, []);
  return on ? <Watch /> : null;
}
function Watch() {
  const { alerts } = useUser(), hits = useHits();
  const { quotes } = useQuotes(useMemo(() => alerts.map((a) => a.symbol), [alerts]));
  useEffect(() => check(alerts, quotes), [alerts, quotes]);
  const fresh = alerts.filter((a) => hits[a.id] && !hits[a.id].seen);
  return (
    <div role="alert" className={fresh.length ? "wl-hits" : undefined}>
      {fresh.slice(0, 3).map((a) => (
        <div key={a.id}><span><b>{a.symbol}</b> {a.above !== null ? "rose" : "fell"} to {usd(hits[a.id].price)}. You asked to know when it {words(a)}.</span><button type="button" onClick={() => markSeen(a.id)}>OK</button></div>
      ))}
    </div>
  );
}
