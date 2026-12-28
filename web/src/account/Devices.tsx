import { useEffect } from "react";
import { Failed, Loading } from "../ui.tsx";
import { isOwner } from "../who.ts";
import { useList, type Device } from "./api.ts";
import { DeviceRow, Sure, Tabs } from "./parts.tsx";

export default function Devices() {
  const { data, error, busy, act, load } = useList<{ username: string; allowed: number | null; devices: Device[] }>("/api/devices");
  useEffect(() => { document.title = "Your devices · Deep Screener"; }, []);
  if (!data) return error ? <Failed error={error} retry={() => void load()} /> : <Loading />;
  const others = data.devices.filter((d) => !d.current).length;
  return (
    <div className="ac">
      <Tabs at="devices" />
      <h1>Your devices</h1>
      <p className="lead">Every phone, tablet and computer where <b>{data.username}</b> is logged in. A login lasts 30 days.</p>
      {data.allowed !== null && <p className="ac-limit">Your account works on {data.allowed === 1 ? "1 device" : `${data.allowed} devices`} at a time. To move to another one, log out here first.</p>}
      {error && <p className="down" role="alert">{error}</p>}
      <ul className="ac-rows">
        {data.devices.map((d) => <DeviceRow key={d.id} d={d} busy={busy} onLogOut={() => void act("DELETE", `/api/devices/${d.id}`)} onName={(name) => act("PATCH", `/api/devices/${d.id}`, { name })} />)}
      </ul>
      {others > 0 ? <Sure disabled={busy} ask={`Log out ${others === 1 ? "the other device" : `all ${others} other devices`}? This one stays logged in.`} yes="Yes, log out" onYes={() => void act("DELETE", "/api/devices")}>Log out all other devices</Sure>
        : <p className="dim">You're not logged in anywhere else.</p>}
      <p className="dim small ac-note">The place is a guess from the internet connection and can be the wrong city, above all on mobile data. If you don't recognise a device, log it out and {isOwner ? "change your password too" : "ask the person who runs this site for a new password link"}: whoever knows the password can log in again.</p>
    </div>
  );
}
