import { useEffect, useMemo } from "react";
import { stockUrl, useCatalog } from "../compare/Picker.tsx";
import { replace, useUrl } from "../nav.tsx";
import { saveUser, useUser } from "../store.ts";
import { Segments } from "../ui.tsx";
import { AlertsTab, AlertWatcher } from "./Alerts.tsx";
import { HoldingsTab } from "./Holdings.tsx";
import { ListView } from "./ListView.tsx";
import { useQuotes } from "./quotes.ts";
import { tell } from "./undo.tsx";
import "../chart/chart.css";
import "./watchlist.css";

type Tab = "lists" | "holdings" | "alerts";
export default function WatchlistPage() {
  const { query } = useUrl(), user = useUser(), catalog = useCatalog();
  const tab = (["holdings", "alerts"].includes(query.get("tab") ?? "") ? query.get("tab") : "lists") as Tab;
  // Saved data with no lists at all still needs somewhere to add to.
  useEffect(() => { if (!user.watchlists.length) saveUser(() => ({ watchlists: [{ id: "main", name: "Watchlist", symbols: [] }] })); }, [user.watchlists.length]);
  const list = user.watchlists.find((w) => w.id === query.get("list")) ?? user.watchlists[0];
  const symbols = useMemo(() => (tab === "lists" ? list?.symbols ?? [] : tab === "holdings" ? user.holdings.map((h) => h.symbol) : user.alerts.map((a) => a.symbol)), [tab, list, user.holdings, user.alerts]);
  const { quotes, error } = useQuotes(symbols);
  const names = useMemo(() => new Map(catalog.flatMap((c) => [c.symbol, ...c.aliases].map((s) => [s, c.name] as const))), [catalog]);
  const set = (part: Record<string, string | null>) => {
    const next = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(part)) if (v) next.set(k, v); else next.delete(k);
    replace(`/watchlist${next.size ? `?${next}` : ""}`);
  };
  const linkTo = (s: string) => stockUrl(catalog, s), nameOf = (s: string) => names.get(s) ?? "";
  document.title = `${tab === "holdings" ? "Holdings" : tab === "alerts" ? "Alerts" : list?.name ?? "Watchlist"} · Deep Screener`;
  return (
    <div className="wl">
      <div className="wl-top"><h1>Watchlist</h1><Segments<Tab> label="Section" value={tab} onChange={(t) => set({ tab: t === "lists" ? null : t })} options={[["lists", "Lists"], ["holdings", "Holdings"], ["alerts", `Alerts${user.alerts.length ? ` (${user.alerts.length})` : ""}`]]} /></div>
      {tab === "holdings" ? <HoldingsTab catalog={catalog} quotes={quotes} error={error} tell={tell} linkTo={linkTo} nameOf={nameOf} />
        : tab === "alerts" ? <AlertsTab quotes={quotes} linkTo={linkTo} />
        : list && <ListView list={list} catalog={catalog} quotes={quotes} error={error} view={query.get("view") ?? "prices"} onView={(v) => set({ view: v === "prices" ? null : v })} onList={(id) => set({ list: id })} tell={tell} linkTo={linkTo} nameOf={nameOf} />}
      <AlertWatcher />
    </div>
  );
}
