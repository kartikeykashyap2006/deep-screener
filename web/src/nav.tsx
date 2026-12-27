// Moving between pages without reloading.
import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";

const listen = (f: () => void) => { addEventListener("popstate", f); return () => removeEventListener("popstate", f); };
/** Current path and query. Re-renders when either changes. */
export function useUrl() {
  const href = useSyncExternalStore(listen, () => location.pathname + location.search);
  const [path, query = ""] = href.split("?");
  return { path, query: new URLSearchParams(query) };
}
export function go(to: string) {
  history.pushState(null, "", to);
  dispatchEvent(new PopStateEvent("popstate"));
  scrollTo(0, 0);
}
/** Changes the address without adding a step to the Back button. */
export function replace(to: string) {
  history.replaceState(null, "", to);
  dispatchEvent(new PopStateEvent("popstate"));
}
export function Link({ to, children, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const click = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    go(to);
  };
  return <a href={to} onClick={click} {...rest}>{children}</a>;
}
