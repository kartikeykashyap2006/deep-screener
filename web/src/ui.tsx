// Small pieces shared by every page.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Value } from "../../shared/types.ts";
import type { MetricKind } from "../../shared/metrics.ts";
import { daysMissed } from "../../shared/days.ts";
import { date, fixed, NONE, percent, short } from "./format.ts";
import { getUser, isWatched, toggleWatched, unfollow, useUser } from "./store.ts";
import { tell } from "./watchlist/undo.tsx";

/** Shows a screener metric the way its kind asks for. */
export function show(v: Value | undefined, kind: MetricKind): string {
  if (v == null || !Number.isFinite(v)) return NONE;
  switch (kind) {
    case "money": return short(v, "$");
    case "price": return fixed(v, Math.abs(v) < 0.1 && v !== 0 ? 4 : 2);
    case "percent": return percent(v, 1);
    case "volume": return short(v);
    case "count": case "year": return String(Math.round(v));
    case "score": return fixed(v, Number.isInteger(v) ? 0 : 1);
    default: return fixed(v);
  }
}
/** A signed percentage, green up and red down. The sign carries the meaning too, not only the colour. */
export const Change = ({ value, digits = 2 }: { value: Value | undefined; digits?: number }) =>
  value == null ? <span className="dim">{NONE}</span> : <span className={value > 0 ? "up" : value < 0 ? "down" : "dim"}>{percent(value, digits, true)}</span>;

export function Segments<T extends string>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return <div className="segments" role="group" aria-label={label}>{options.map(([k, name]) => <button key={k} type="button" aria-pressed={k === value} onClick={() => onChange(k)}>{name}</button>)}</div>;
}

/** A word with a plain explanation that opens on tap, hover or keyboard focus. */
export function Term({ children, help }: { children: ReactNode; help: string }) {
  const [open, setOpen] = useState(false), id = useId(), box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    addEventListener("pointerdown", away); addEventListener("keydown", esc);
    return () => { removeEventListener("pointerdown", away); removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <span className="term" ref={box} onPointerEnter={(e) => { if (e.pointerType === "mouse") setOpen(true); }} onPointerLeave={(e) => { if (e.pointerType === "mouse") setOpen(false); }}>
      <button type="button" aria-describedby={open ? id : undefined} onClick={() => setOpen(true)} onFocus={(e) => { if (e.target.matches(":focus-visible")) setOpen(true); }} onBlur={() => setOpen(false)}>{children}</button>
      {open && <span className="tip" role="tooltip" id={id}>{help}</span>}
    </span>
  );
}

export function Sparkline({ points, width = 96, height = 28, up }: { points: number[]; width?: number; height?: number; up?: boolean }) {
  if (points.length < 2) return null;
  const low = Math.min(...points), high = Math.max(...points), span = high - low || 1, rising = up ?? points.at(-1)! >= points[0];
  const d = points.map((p, i) => `${i ? "L" : "M"}${((i / (points.length - 1)) * width).toFixed(1)},${(height - 2 - ((p - low) / span) * (height - 4)).toFixed(1)}`).join("");
  return <svg className={`spark ${rising ? "rise" : "fall"}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true"><path d={d} /></svg>;
}

export const Loading = ({ what = "Loading…" }: { what?: string }) => <p className="notice" role="status">{what}</p>;
export const Failed = ({ error, retry }: { error: string; retry?: () => void }) => <p className="notice" role="alert">{error} {retry && <button onClick={retry}>Try again</button>}</p>;
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><h2>{title}</h2>{children}</div>;

/** Adds to the first watchlist or takes off it, or the one given. */
export function Star({ symbol, list }: { symbol: string; list?: string }) {
  const user = useUser(), to = user.watchlists.find((w) => w.id === list) ?? user.watchlists[0], on = !!to && isWatched(user, symbol, to.id), name = to?.name ?? "Watchlist";
  const press = () => {
    if (!to) return;
    if (on) { const { alerts, undo } = unfollow(symbol, to.id); tell(removed(symbol, name, alerts), undo); }
    else { toggleWatched(symbol, to.id); tell(`${symbol} added to ${name}.`, () => { if (isWatched(getUser(), symbol, to.id)) toggleWatched(symbol, to.id); }); }
  };
  return (
    <button type="button" className="star" aria-pressed={on} aria-label={on ? `Remove ${symbol} from ${name}` : `Add ${symbol} to ${name}`} title={on ? `On ${name}` : `Add to ${name}`} onClick={(e) => { e.stopPropagation(); press(); }}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" /></svg>
    </button>
  );
}
export const removed = (symbol: string, list: string, alerts: number) => `${symbol} removed from ${list}${alerts ? `, with its ${alerts === 1 ? "price alert" : `${alerts} price alerts`}` : ""}.`;

/** Says so when the saved prices are more than a day behind, for example after a failed update. */
export function OldPrices({ day }: { day: string | undefined }) {
  const behind = day ? daysMissed(day, new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })) : 0;
  return behind < 2 ? null : <p className="old-prices small" role="status">These prices are from the close on {date(day!)}, {behind} trading days behind. The daily update is late.</p>;
}

/** Saves a table as a file that opens in Excel or Google Sheets. */
export function downloadCsv(name: string, rows: (string | number | null | undefined)[][]) {
  const safe = (v: string | number | null | undefined) => typeof v === "number" ? String(v) : `"${(/^[=+\-@\t\r]/.test(v ?? "") ? "'" : "") + (v ?? "").replaceAll('"', '""')}"`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(safe).join(",")).join("\n")], { type: "text/csv" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
