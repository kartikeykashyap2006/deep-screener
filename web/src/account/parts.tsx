import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "../nav.tsx";
import { isOwner } from "../who.ts";
import { ago, day, type Device } from "./api.ts";
import "./account.css";

/** Only the owner has a second page here. */
export const Tabs = ({ at }: { at: "devices" | "admin" }) => isOwner ? (
  <nav className="tabs" aria-label="Account">
    <Link to="/devices" aria-current={at === "devices" ? "page" : undefined}>Devices</Link>
    <Link to="/admin" aria-current={at === "admin" ? "page" : undefined}>Admin</Link>
  </nav>
) : null;

/** A button that asks once more before doing something that can't be taken back. */
export function Sure({ children, ask, yes, onYes, disabled }: { children: ReactNode; ask: string; yes: string; onYes: () => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false), first = useRef<HTMLButtonElement>(null), was = useRef(false);
  // Where the keyboard is follows the buttons as they change places.
  useEffect(() => { if (was.current && !open) first.current?.focus(); was.current = open; }, [open]);
  if (!open) return <button ref={first} type="button" disabled={disabled} onClick={() => setOpen(true)}>{children}</button>;
  return (
    <div className="ac-sure" role="group" aria-label={ask} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <p>{ask}</p>
      <button type="button" className="ac-danger" disabled={disabled} onClick={() => { setOpen(false); onYes(); }}>{yes}</button>
      <button type="button" autoFocus onClick={() => setOpen(false)}>Cancel</button>
    </div>
  );
}

export function DeviceRow({ d, busy, onLogOut, onName }: { d: Device; busy: boolean; onLogOut?: () => void; onName?: (name: string) => Promise<unknown> }) {
  const [editing, setEditing] = useState(false), [name, setName] = useState(d.name), title = d.name || d.device;
  const save = async (e: FormEvent) => { e.preventDefault(); if ((await onName!(name.trim())) !== undefined) setEditing(false); };
  return (
    <li className="ac-row">
      <div className="ac-what">
        {editing ? (
          <form className="ac-line" onSubmit={save}>
            <label>Name for this device<input value={name} maxLength={40} autoFocus placeholder="My phone" autoComplete="off" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setEditing(false); }} /></label>
            <button className="primary" disabled={busy}>Save</button>
            <button type="button" onClick={() => setEditing(false)}>Cancel</button>
          </form>
        ) : <p className="ac-title"><b>{title}</b>{d.current && <span className="ac-tag">This device</span>}</p>}
        <p className="dim small">{[d.name && d.device, d.place || "Place unknown"].filter(Boolean).join(" · ")}</p>
        <p className="dim small">Logged in {day(d.created)} · Last used {d.current ? "now" : ago(d.used).replace(/^J/, "j")}</p>
      </div>
      {!editing && <div className="ac-acts">
        {onName && <button type="button" aria-label={`Rename ${title}`} onClick={() => { setName(d.name); setEditing(true); }}>Rename</button>}
        {onLogOut && !d.current && <button type="button" disabled={busy} aria-label={`Log out ${title}`} onClick={onLogOut}>Log out</button>}
        {onName && d.current && <form method="post" action="/logout"><button>Log out</button></form>}
      </div>}
    </li>
  );
}
