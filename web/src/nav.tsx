// Moving between pages without reloading.
import { useState, useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { newVersion } from "./kept.ts";

const listen = (f: () => void) => { addEventListener("popstate", f); return () => removeEventListener("popstate", f); };
/** Current path and query. Re-renders when either changes. */
export function useUrl() {
  const href = useSyncExternalStore(listen, () => location.pathname + location.search);
  const [path, query = ""] = href.split("?");
  return { path, query: new URLSearchParams(query) };
}
export function go(to: string) {
  keepPlace();
  if (newVersion) { location.assign(to); return; }
  history.pushState(null, "", to);
  dispatchEvent(new PopStateEvent("popstate"));
  scrollTo(0, 0);
}
/** Changes the address without adding a step to the Back button. */
export function replace(to: string) {
  history.replaceState(history.state, "", to);
  dispatchEvent(new PopStateEvent("popstate"));
}

// ---- Back, forward and refresh return to the same place on the page
// The browser manages this only when a page is ready at once, and most of these load a file first.
let seeking = 0, noting = 0;
/** Notes how far down the page is, with this step of the browser's history. */
export function keepPlace() {
  clearTimeout(noting);
  if (!seeking) history.replaceState({ ...history.state, y: Math.round(scrollY) }, "");
}
function stop() { clearTimeout(seeking); seeking = 0; }
function returnToPlace() {
  clearTimeout(noting); stop();
  const to: number = history.state?.y ?? 0, end = Date.now() + 3000;
  if (!to) { if (!location.hash) scrollTo(0, 0); return; }
  let tall = 0, still = 0;
  // Parts of the page arrive one after another, so keep at it until nothing grows any more.
  const step = () => {
    const height = document.documentElement.scrollHeight, there = Math.abs(scrollY - to) < 2;
    still = there && height === tall ? still + 1 : 0; tall = height;
    if (!there) scrollTo(0, to);
    seeking = still < 12 && Date.now() < end ? window.setTimeout(step, 50) : 0;
  };
  step();
}
history.scrollRestoration = "manual";
addEventListener("scroll", () => { clearTimeout(noting); noting = window.setTimeout(keepPlace, 250); }, { passive: true });
addEventListener("pagehide", keepPlace);
// Only the browser's own buttons count here, not the event sent above.
addEventListener("popstate", (e) => { if (e.isTrusted) returnToPlace(); });
for (const act of ["wheel", "touchstart", "pointerdown", "keydown"]) addEventListener(act, stop, { passive: true, capture: true });
returnToPlace();

/** A number such as "how many rows are shown", which Back and refresh bring back. */
export function useKept(name: string, start: number) {
  const [n, set] = useState<number>(() => history.state?.[name] ?? start);
  return [n, (next: number) => { history.replaceState({ ...history.state, [name]: next }, ""); set(next); }] as const;
}

export function Link({ to, children, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const click = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    go(to);
  };
  return <a href={to} onClick={click} {...rest}>{children}</a>;
}
