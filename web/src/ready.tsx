// Pages come in separate files, so that the first one opens quickly. The others follow quietly once it's there.
import { useEffect, useState, type ComponentProps, type ComponentType, type ReactNode } from "react";
import { preload } from "./data.ts";
import { keepCopy } from "./kept.ts";
import { Loading } from "./ui.tsx";

const files: (() => Promise<unknown>)[] = [];
/** A part of the app in a file of its own. React's `lazy` would do, but it keeps "Loading…" up for 0.3 seconds even if the file is there. */
export function ready<C extends ComponentType<any>>(load: () => Promise<{ default: C }>, waiting: ReactNode = <Loading />) {
  let here: ComponentType<any> | undefined;
  const get = () => load().then((m) => { here = m.default; });
  files.push(get);
  return function Part(props: ComponentProps<C>): ReactNode {
    const [Page, set] = useState(() => here);
    useEffect(() => {
      if (Page) return;
      let live = true;
      get().then(() => { if (live) set(() => here); }, (e) => { if (live) set(() => { throw e; }); });
      return () => { live = false; };
    }, [Page]);
    return Page ? <Page {...props} /> : waiting;
  };
}

/** Everything a first visit to another page would otherwise wait for. */
async function loadRest() {
  // Someone who asked their phone to save data gets each page when they open it.
  if (!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData) {
    // A page's file can bring more, such as the tabs of a company.
    for (let n = 0; n < files.length;) { const next = files.slice(n); n = files.length; await Promise.allSettled(next.map((get) => get())); }
    await Promise.allSettled(["/data/etfs.json", "/data/investors.json"].map(preload));
  }
  await keepCopy();
}
export const loadRestSoon = () => { const go = () => setTimeout(() => void loadRest(), 1200); if (document.readyState === "complete") go(); else addEventListener("load", go, { once: true }); };
