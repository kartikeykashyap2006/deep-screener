import { useEffect, useRef, useState, type FormEvent } from "react";
import { Failed, Loading } from "../ui.tsx";
import { isOwner } from "../who.ts";
import { ago, day, useList, type NewLink, type Person, type Waiting } from "./api.ts";
import { DeviceRow, Sure, Tabs } from "./parts.tsx";

type All = { inviteDays: number; people: Person[]; invites: Waiting[] };
type Shown = NewLink & { reset?: boolean };

/** The link just made. The server keeps only a fingerprint of it, so it can't be shown again. */
function LinkPanel({ link, onClose }: { link: Shown; onClose: () => void }) {
  const url = `${location.origin}/join/${link.token}`, field = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null), [said, setSaid] = useState("");
  useEffect(() => { box.current?.focus(); setSaid(""); }, [link.id]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setSaid("Copied."); } catch { field.current?.select(); setSaid("Couldn't copy it. The link is selected, so copy it yourself."); }
  };
  const share = () => { void navigator.share({ title: "Deep Screener", text: link.reset ? "Choose a new password for Deep Screener:" : "Your invitation to Deep Screener:", url }).catch(() => { /* closed without sending */ }); };
  return (
    <div className="ac-link card" ref={box} tabIndex={-1} role="group" aria-label={`Link for ${link.label}`}>
      <h2>{link.reset ? `New password link for ${link.label}` : `Invite link for ${link.label}`}</h2>
      <p>Send this link only to {link.label}. It works once, until {day(link.expires)}. Copy it now, because it isn't shown again.</p>
      <input ref={field} readOnly value={url} aria-label="Link" onFocus={(e) => e.target.select()} />
      <div className="ac-acts">
        <button type="button" className="primary" onClick={() => void copy()}>Copy link</button>
        {"share" in navigator && <button type="button" onClick={share}>Share</button>}
        <button type="button" onClick={onClose}>Done</button>
        <span className="dim" role="status">{said}</span>
      </div>
    </div>
  );
}

function Account({ p, busy, act, onLink }: { p: Person; busy: boolean; act: ReturnType<typeof useList<All>>["act"]; onLink: (l: Shown) => void }) {
  const at = `/api/admin/people/${p.id}`, n = p.devices.length;
  const reset = async () => { const link = await act<NewLink>("POST", at, { do: "reset" }); if (link) onLink({ ...link, reset: true }); };
  return (
    <li className="ac-person">
      <p className="ac-title"><b>{p.owner ? p.username : p.label}</b>{p.owner && <span className="ac-tag">You</span>}{p.blocked && <span className="ac-tag ac-off">Blocked</span>}</p>
      <p className="dim small">{[!p.owner && `Username ${p.username}`, !p.owner && `Joined ${day(p.created)}`, p.seen ? `Last visit ${ago(p.seen).replace(/^J/, "j")}` : "No visit yet"].filter(Boolean).join(" · ")}</p>
      {n > 0 && <details><summary>{n === 1 ? "1 device" : `${n} devices`}</summary><ul className="ac-rows">{p.devices.map((d) => <DeviceRow key={d.id} d={d} busy={busy} onLogOut={() => void act("DELETE", `/api/admin/devices/${d.id}`)} />)}</ul></details>}
      {p.allowed !== null && <label className="ac-allowed">Devices allowed at once
        <select value={p.allowed} disabled={busy} aria-label={`Devices allowed at once for ${p.label}`} onChange={(e) => void act("PATCH", at, { allowed: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((k) => <option key={k}>{k}</option>)}</select>
      </label>}
      {!p.owner && <div className="ac-acts">
        {!p.blocked && <button type="button" disabled={busy} onClick={() => void reset()}>New password link</button>}
        {p.blocked ? <button type="button" disabled={busy} onClick={() => void act("POST", at, { do: "unblock" })}>Unblock</button>
          : <Sure disabled={busy} ask={`Block ${p.label}? They're logged out everywhere and can't log in until you unblock them. Their lists are kept.`} yes="Yes, block" onYes={() => void act("POST", at, { do: "block" })}>Block</Sure>}
        <Sure disabled={busy} ask={`Remove ${p.label}? Their account, watchlists, screens, holdings and alerts are deleted for good.`} yes="Yes, delete it all" onYes={() => void act("DELETE", at)}>Remove</Sure>
      </div>}
    </li>
  );
}

function OwnName({ name, busy, act }: { name: string; busy: boolean; act: ReturnType<typeof useList<All>>["act"] }) {
  const [text, setText] = useState(name), [done, setDone] = useState(false);
  const save = async (e: FormEvent) => { e.preventDefault(); setDone((await act("PATCH", "/api/admin", { username: text })) !== undefined); };
  return (
    <section>
      <h2>Your username</h2>
      <form className="ac-line" onSubmit={save}>
        <label>Username<input value={text} required minLength={3} maxLength={20} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => { setText(e.target.value); setDone(false); }} /></label>
        <button disabled={busy || text.trim().toLowerCase() === name}>Save</button>
      </form>
      <p className="dim small" role="status">{done ? "Saved. " : ""}The name "owner" always works for you too.</p>
    </section>
  );
}

function Panel() {
  const { data, error, busy, act, load } = useList<All>("/api/admin"), [label, setLabel] = useState(""), [link, setLink] = useState<Shown | null>(null);
  if (!data) return error ? <Failed error={error} retry={() => void load()} /> : <Loading />;
  const invite = async (e: FormEvent) => { e.preventDefault(); const made = await act<NewLink>("POST", "/api/admin/invites", { label }); if (made) { setLabel(""); setLink(made); } };
  const me = data.people.find((p) => p.owner);
  return <>
    {error && <p className="down ac-error" role="alert">{error}</p>}
    <section>
      <h2>Invite someone</h2>
      <form className="ac-line" onSubmit={invite}>
        <label>Who is it for?<input value={label} required maxLength={40} placeholder="Their name" autoComplete="off" onChange={(e) => setLabel(e.target.value)} /></label>
        <button className="primary" disabled={busy}>Make invite link</button>
      </form>
      <p className="dim small">They choose their own username and password. The link works once and lasts {data.inviteDays} days.</p>
      {link && <LinkPanel link={link} onClose={() => setLink(null)} />}
    </section>
    {data.invites.length > 0 && <section>
      <h2>Links not used yet</h2>
      <ul className="ac-rows">{data.invites.map((i) => (
        <li key={i.id} className="ac-row">
          <div className="ac-what"><p className="ac-title"><b>{i.label}</b></p><p className="dim small">{i.reset ? "New password" : "Invitation"} · Made {day(i.created)} · Works until {day(i.expires)}</p></div>
          <div className="ac-acts"><button type="button" disabled={busy} aria-label={`Cancel the link for ${i.label}`} onClick={() => void act("DELETE", `/api/admin/invites/${i.id}`).then(() => setLink((l) => (l?.id === i.id ? null : l)))}>Cancel link</button></div>
        </li>))}
      </ul>
    </section>}
    <section>
      <h2>People</h2>
      <ul className="ac-rows">{data.people.map((p) => <Account key={p.id} p={p} busy={busy} act={act} onLink={(l) => { setLink(l); scrollTo(0, 0); }} />)}</ul>
      <p className="dim small">Each login works on 1 device at a time unless you allow more, so it can't be passed around. If someone changes phones, open their devices and choose Log out: that frees the place. Allowing fewer logs out the ones used longest ago.</p>
      <p className="dim small">Other people's watchlists, screens, holdings and alerts aren't shown here.</p>
    </section>
    {me && <OwnName key={me.username} name={me.username} busy={busy} act={act} />}
  </>;
}

export default function Admin() {
  useEffect(() => { document.title = "Admin · Deep Screener"; }, []);
  if (!isOwner) return <p className="notice">This page is only for the person who runs this site.</p>;
  return <div className="ac"><Tabs at="admin" /><h1>Admin</h1><p className="lead">Decide who can use your site.</p><Panel /></div>;
}
