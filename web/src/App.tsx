import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import type { IndexEntry } from "../../shared/types.ts";
import { useJson } from "./data.ts";
import { Link, useUrl } from "./nav.tsx";
import { UndoBar } from "./watchlist/undo.tsx";
import { ready } from "./ready.tsx";
import { Search } from "./Search.tsx";
import { saveUser, useSyncStatus, useUser } from "./store.ts";
import { Failed } from "./ui.tsx";

const Home = ready(() => import("./home/HomePage.tsx"));
const Screener = ready(() => import("./screener/Screener.tsx"));
const Watchlist = ready(() => import("./watchlist/WatchlistPage.tsx"));
const Compare = ready(() => import("./compare/Compare.tsx"));
const HeatMap = ready(() => import("./market/HeatMap.tsx"));
const Calendar = ready(() => import("./market/Calendar.tsx"));
const News = ready(() => import("./market/News.tsx"));
const EtfList = ready(() => import("./etf/EtfList.tsx"));
const EtfPage = ready(() => import("./etf/EtfPage.tsx"));
const Investors = ready(() => import("./investors/Investors.tsx"));
const InsiderBuying = ready(() => import("./investors/InsiderBuying.tsx"));
const InvestorPage = ready(() => import("./investors/Investors.tsx").then((m) => ({ default: m.InvestorPage })));
const AlertWatcher = ready(() => import("./watchlist/Alerts.tsx").then((m) => ({ default: m.AlertWatcher })), null);
const Devices = ready(() => import("./account/Devices.tsx"));
const Admin = ready(() => import("./account/Admin.tsx"));
const Learn = ready(() => import("./learn/Learn.tsx"));
const Stock = ready(() => import("./Stock.tsx").then((m) => ({ default: m.Stock })));

const icon = (d: string) => <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d={d} /></svg>;
const PAGES: [string, string, ReactNode][] = [
  ["/", "Home", icon("M4 11l8-7 8 7v9h-5v-6H9v6H4z")],
  ["/screener", "Screener", icon("M4 5h16l-6 8v6l-4-2v-4z")],
  ["/watchlist", "Watchlist", icon("M12 4l2.5 5 5.5.8-4 3.9.9 5.5-4.900-2.600-4.900 2.600.9-5.500-4-3.900 5.500-.8z")],
  ["/compare", "Compare", icon("M5 20V10M12 20V4M19 20v-7")],
  ["/heatmap", "Heat map", icon("M4 4h9v9H4zM16 4h4v5h-4zM16 12h4v8h-4zM4 16h9v4H4z")],
  ["/calendar", "Calendar", icon("M4 6h16v14H4zM4 10h16M8 3v4M16 3v4")],
  ["/etfs", "ETFs", icon("M12 4a8 8 0 1 0 8 8h-8z")],
  ["/investors", "Investors", icon("M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM3 20c0-4 2.500-6 6-6s6 2 6 6M16 5a3 3 0 0 1 0 6M17.500 14.500c2.300.6 3.500 2.500 3.500 5.500")],
  ["/news", "News", icon("M4 5h12v14H4zM16 9h4v8a2 2 0 0 1-2 2M7 9h6M7 13h6")],
  ["/learn", "Guide", icon("M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM9 9h5M9 13h5")],
];

const ON_PHONE = 4; // the rest sit behind "More"

/** The pages that don't fit in the phone's bottom bar. */
function More({ children, active }: { children: ReactNode; active: boolean }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    addEventListener("pointerdown", away); addEventListener("keydown", esc);
    return () => { removeEventListener("pointerdown", away); removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="more" ref={box}>
      <button aria-expanded={open} className={active ? "on" : undefined} onClick={() => setOpen(!open)}>{icon("M5 12h.01M12 12h.01M19 12h.01")}<span>More</span></button>
      <div className={open ? "sheet open" : "sheet"} onClick={() => setOpen(false)}>{children}</div>
    </div>
  );
}

/** One page failing shouldn't take down the rest of the app. */
class Guard extends Component<{ children: ReactNode }, { broke: boolean }> {
  state = { broke: false };
  static getDerivedStateFromError() { return { broke: true }; }
  render() { return this.state.broke ? <Failed error={navigator.onLine ? "Something went wrong on this page." : "You're offline, and this page hasn't been opened yet. Try again when the connection is back."} retry={() => { if (navigator.onLine) location.reload(); }} /> : this.props.children; }
}

/** For extras that should simply be missing if they fail. */
class Quiet extends Guard { render() { return this.state.broke ? null : this.props.children; } }

function ThemeButton() {
  const { theme } = useUser().settings;
  useEffect(() => {
    if (theme === "system") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme;
  }, [theme]);
  const next = theme === "system" ? "light" : theme === "light" ? "dark" : "system";
  const names = { system: "Match device", light: "Light", dark: "Dark" };
  return (
    <button className="quiet icon" aria-label={`Colours: ${names[theme]}. Switch to ${names[next]}`} title={`Colours: ${names[theme]}`} onClick={() => saveUser((d) => ({ settings: { ...d.settings, theme: next } }))}>
      {icon(theme === "light" ? "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2" : theme === "dark" ? "M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10z" : "M4 5h16v11H4zM9 20h6M12 16v4")}
    </button>
  );
}

const SYNC = { local: "Saved on this device only.", syncing: "Saving your lists…", synced: "Your lists are saved to all your devices.", offline: "Offline. Your changes will be saved to your other devices later.", failed: "Your lists are saved here, but couldn't reach your other devices." };
function Sync() {
  const { state } = useSyncStatus();
  return <span role={state === "failed" ? "status" : undefined}>{SYNC[state]}</span>;
}

export function App() {
  const { path } = useUrl();
  const { data: companies, error, retry } = useJson<IndexEntry[]>("/data/index.json");
  const [, page, symbol, tab] = path.split("/");
  const at = `/${page === "stock" ? "" : page === "etf" ? "etfs" : page === "insider-buying" ? "investors" : page}`;
  // A page with a better title, such as a company's name, sets it after this.
  const titled = useRef("");
  if (titled.current !== path) { titled.current = path; const name = PAGES.find(([to]) => to === at)?.[1]; document.title = name && page ? `${name} · Deep Screener` : "Deep Screener"; }
  const body = () => {
    switch (page) {
      case "": return <Home />;
      case "screener": return <Screener />;
      case "watchlist": return <Watchlist />;
      case "compare": return <Compare />;
      case "heatmap": return <HeatMap />;
      case "calendar": return <Calendar />;
      case "news": return <News />;
      case "learn": return <Learn />;
      case "devices": return <Devices />;
      case "admin": return <Admin />;
      case "etfs": return <EtfList />;
      case "insider-buying": return <InsiderBuying />;
      case "investors": return symbol ? <InvestorPage key={symbol} id={symbol} companies={companies} /> : <Investors />;
      case "etf": if (symbol) return <EtfPage key={symbol} symbol={symbol.toUpperCase().replace(".", "-")} />; break;
      case "stock": if (symbol) return error ? <Failed error={error} retry={retry} /> : <Stock key={symbol} symbol={symbol} tab={tab} companies={companies} />;
    }
    return <p className="notice">That page doesn't exist. <Link to="/">Go to the home page</Link></p>;
  };
  const links = (list: typeof PAGES) => list.map(([to, name, mark]) => <Link key={to} to={to} aria-current={to === at && page !== "stock" ? "page" : undefined}>{mark}<span>{name}</span></Link>);
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <Link to="/" className="brand"><img src="/icon.svg" alt="" width="28" height="28" /><span>Deep Screener</span></Link>
        <Search companies={companies ?? []} />
        <ThemeButton />
        <Link to="/devices" className="who" aria-label="Your devices" title="Your devices" aria-current={at === "/devices" || at === "/admin" ? "page" : undefined}>{icon("M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20.500c.500-4 3.500-6 8-6s7.500 2 8 6")}</Link>
        <form method="post" action="/logout"><button className="quiet">Log out</button></form>
      </header>
      <nav className="pages" aria-label="Main">{links(PAGES.slice(0, ON_PHONE))}<More active={PAGES.slice(ON_PHONE).some(([to]) => to === at)}>{links(PAGES.slice(ON_PHONE))}</More></nav>
      <Quiet><AlertWatcher /></Quiet>
      <UndoBar />
      <main id="main" tabIndex={-1}><Guard key={path}>{body()}</Guard></main>
      <footer className="foot dim small">Financials come from SEC filings; prices from Finnhub and Yahoo Finance. For research only, not investment advice. <Sync /></footer>
    </>
  );
}
