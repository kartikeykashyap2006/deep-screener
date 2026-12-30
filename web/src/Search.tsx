import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { IndexEntry } from "../../shared/types.ts";
import { getJson } from "./data.ts";
import { match, plain, slips } from "./market/match.ts";
import { go } from "./nav.tsx";
import { useUser } from "./store.ts";
import "./market/search.css";

export { match };

type Item = { key: string; to: string; code?: string; name: string; note?: string };
type Group = { title: string; items: Item[] };
type Extras = { etfs: IndexEntry[]; screens: { id: string; name: string; line: string; to: string }[]; metrics: { id: string; name: string; short: string; help: string }[] };
const PAGES: [string, string, string][] = [
  ["/", "Home", "start overview movers"], ["/screener", "Screener", "filter find stocks"], ["/watchlist", "Watchlist", "saved my stocks portfolio"], ["/compare", "Compare companies", "versus side by side"],
  ["/heatmap", "Heat map", "market map sectors treemap"], ["/calendar", "Earnings calendar", "results dates reports"], ["/etfs", "ETFs", "funds index"], ["/investors", "Investors", "buffett berkshire 13f who owns institutions"], ["/insider-buying", "Insider buying", "insiders directors form 4 purchases"], ["/news", "News", "headlines"], ["/learn", "What the numbers mean", "help glossary guide learn how to"], ["/devices", "Your devices", "account logins log out phone laptop sessions"],
];
const company = (c: IndexEntry): Item => c.kind === "etf" ? fund(c) : { key: `s${c.symbol}`, to: `/stock/${c.symbol}`, code: c.symbol, name: c.name, note: c.sector };
const fund = (c: IndexEntry): Item => ({ key: `e${c.symbol}`, to: `/etf/${c.symbol}`, code: c.symbol, name: c.name, note: "ETF" });
const pageItem = ([to, name]: (typeof PAGES)[number]): Item => ({ key: `p${to}`, to, name });

/** Fetched when the search box is first used, so opening the app stays quick. Anything missing is simply not searched. */
let extras: Promise<Extras> | undefined;
const loadExtras = () => extras ??= Promise.all([
  getJson<[string, string][]>("/data/etfs-index.json").then((list) => list.map(([symbol, name]): IndexEntry => ({ symbol, name, aliases: [], industry: "", years: 0, kind: "etf" })), () => { setTimeout(() => { extras = undefined; }, 60_000); return []; }),
  import("./screens.ts").then((m) => m.READY_SCREENS.map((s) => ({ id: s.id, name: s.name, line: s.line, to: m.screenUrl(s) })), () => []),
  import("../../shared/metrics.ts").then((m) => m.METRICS, () => []),
]).then(([etfs, screens, metrics]) => ({ etfs, screens, metrics }));

const hits = (text: string, q: string) => { const words = plain(text).split(" "); return q.split(" ").every((p) => words.some((w) => w.startsWith(p))); };

export function Search({ companies }: { companies: IndexEntry[] }) {
  const [text, setText] = useState(""), [open, setOpen] = useState(false), [at, setAt] = useState(0), [more, setMore] = useState<Extras>();
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), id = useId(), user = useUser(), q = plain(text);
  const groups = useMemo((): Group[] => {
    if (!open) return [];
    if (!q) {
      const recent = user.recent.flatMap((s) => { const c = companies.find((x) => x.symbol === s); return c ? [company(c)] : []; }).slice(0, 6);
      return [{ title: "Recent", items: recent }, { title: "Go to", items: PAGES.filter(([to]) => to !== "/").slice(0, recent.length ? 4 : 8).map(pageItem) }].filter((g) => g.items.length);
    }
    const etfs = more?.etfs ?? [], stocks = companies.filter((c) => c.kind !== "etf"), funds = etfs.length ? etfs : companies.filter((c) => c.kind === "etf");
    let found = match(stocks, text, false), found2 = match(funds, text, false);
    const screens = [...(more?.screens ?? []), ...user.screens.map((s) => ({ id: s.id, name: s.name, line: "Saved screen", to: `/screener?screen=${encodeURIComponent(s.id)}` }))].filter((s) => q.length > 1 && hits(`${s.name} ${s.line}`, q)).slice(0, 3);
    const pages = PAGES.filter(([, name, also]) => q.length > 1 && hits(`${name} ${also}`, q)).slice(0, 2);
    const metrics = (more?.metrics ?? []).filter((m) => q.length > 1 && (hits(m.name, q) || plain(m.short) === q)).slice(0, 2);
    // Only guess at a typing mistake when nothing fits as typed.
    if (!found.length && !found2.length && !screens.length && !pages.length && !metrics.length) { found = match(stocks, text); if (!found.length) found2 = match(funds, text); }
    // "aple" is a small company's ticker, but most people who type it mean Apple.
    else if (found.length < 4 && !found.some((c) => plain(c.name).startsWith(q))) found = [...new Set([...found.slice(0, 1), ...slips(stocks, text).slice(0, 2), ...found])];
    const ticker = text.trim().toUpperCase().replace(/[./]/g, "-"), exact = found2[0]?.symbol === ticker && found[0]?.symbol !== ticker;
    const companyGroup = { title: "Companies", items: found.slice(0, 7).map(company) }, fundGroup = { title: "ETFs", items: found2.slice(0, 4).map(fund) };
    // "heat" means the heat map more than a company with heat in its name.
    const first = pages.filter(([, name]) => q.length > 2 && plain(name).startsWith(q)), others = pages.filter((p) => !first.includes(p)), mine = found[0]?.symbol === ticker;
    return [
      ...(mine ? [] : [{ title: "Pages", items: first.map(pageItem) }]),
      // Typing a fund's exact ticker means that fund, even if companies start with the same letters.
      ...(exact ? [fundGroup, companyGroup] : [companyGroup, fundGroup]),
      { title: "Screens", items: screens.map((s) => ({ key: `r${s.id}`, to: s.to, name: s.name, note: s.line })) },
      { title: "What it means", items: metrics.map((m) => ({ key: `m${m.id}`, to: `/learn?q=${encodeURIComponent(m.name)}`, name: m.name, note: m.help })) },
      { title: mine || !first.length ? "Pages" : "Other pages", items: (mine ? pages : others).map(pageItem) },
    ].filter((g) => g.items.length);
  }, [companies, text, q, open, more, user.recent, user.screens]);
  const items = groups.flatMap((g) => g.items), chosen = items[at];

  useEffect(() => {
    const shortcut = (e: globalThis.KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.("input,select,textarea,[contenteditable]");
      if ((e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) || (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey)) { e.preventDefault(); input.current?.focus(); input.current?.select(); }
    };
    addEventListener("keydown", shortcut);
    return () => removeEventListener("keydown", shortcut);
  }, []);
  useEffect(() => { let live = true; if (open) void loadExtras().then((x) => { if (live) setMore(x); }); return () => { live = false; }; }, [open]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [at]);

  const start = () => { setOpen(true); setAt(0); };
  const pick = (item?: Item) => {
    if (!item) return;
    setText(""); setOpen(false); input.current?.blur();
    go(item.to);
    // The next Tab then starts at the new page instead of nowhere.
    document.getElementById("main")?.focus({ preventScroll: true });
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!open) start(); else setAt((n) => (n + (e.key === "ArrowDown" ? 1 : -1) + items.length) % (items.length || 1)); }
    else if (e.key === "Enter") { if (open) pick(chosen); }
    else if (e.key === "Escape") { if (open && text) setText(""); else { setOpen(false); input.current?.blur(); } }
  };
  const show = open && (groups.length > 0 || q !== "");
  let n = -1;
  return (
    <div className="search">
      <input ref={input} type="search" role="combobox" aria-label="Search companies, ETFs, screens and pages" aria-autocomplete="list" aria-expanded={show} aria-controls={id} aria-activedescendant={show && chosen ? `${id}-${at}` : undefined}
        placeholder="Search company or ticker" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="go" value={text} onKeyDown={key}
        onChange={(e) => { setText(e.target.value); setOpen(true); setAt(0); }} onFocus={start} onClick={() => setOpen(true)} onBlur={() => setOpen(false)} />
      {!open && !text && <kbd className="search-key" aria-hidden="true">/</kbd>}
      {show && (
        // Pressing inside the list mustn't take focus from the box, which would close it before the click lands.
        <div className="search-list" id={id} role="listbox" aria-label="Search results" ref={list} onMouseDown={(e) => e.preventDefault()}>
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title}>
              <p className="search-title" aria-hidden="true">{g.title}</p>
              {g.items.map((item) => {
                const i = ++n;
                return (
                  <div key={item.key} id={`${id}-${i}`} role="option" className="search-item" aria-selected={i === at} onClick={() => pick(item)}>
                    {item.code && <b>{item.code}</b>}<span className="search-name">{item.name}</span>{item.note && <span className="search-note">{item.note}</span>}
                  </div>
                );
              })}
            </div>
          ))}
          {!items.length && <p className="search-none">Nothing found for "{text.trim()}". Try a ticker such as AAPL, or part of the company's name.</p>}
        </div>
      )}
    </div>
  );
}
