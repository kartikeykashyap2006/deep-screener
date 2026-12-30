// Headlines, newest first and grouped by day. Every one opens at the site that wrote it.
import { useEffect, useMemo, useState } from "react";
import type { NewsItem } from "../../../shared/types.ts";
import { getJson } from "../data.ts";
import { stockUrl, useCatalog } from "../compare/Picker.tsx";
import { Link, replace, useUrl } from "../nav.tsx";
import { useUser } from "../store.ts";
import { Loading, Segments } from "../ui.tsx";
import { safeUrl, unwrap, useSource } from "./api.ts";
import { addDays, dayName, today } from "./dates.ts";
import { mentions } from "./match.ts";
import "./news.css";

export type Story = NewsItem & { symbols?: string[] };
const MOST = 12;

/** News for several companies at once. A story about two of them appears once, marked with both. */
export function joinStories(lists: { symbol: string; items: NewsItem[] }[]): Story[] {
  const seen = new Map<string, Story>();
  for (const { symbol, items } of lists) for (const n of items) {
    const key = n.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), was = seen.get(key);
    if (!was) seen.set(key, { ...n, symbols: [symbol] }); else if (!was.symbols!.includes(symbol)) was.symbols!.push(symbol);
  }
  return [...seen.values()].sort((a, b) => b.time - a.time);
}
function useWatchNews(symbols: string[]) {
  const [state, set] = useState<{ key: string; lists: { symbol: string; items: NewsItem[] }[]; failed: string[]; done: boolean }>(), [tries, setTries] = useState(0), key = symbols.join();
  useEffect(() => {
    if (!key) return;
    let live = true;
    const lists: { symbol: string; items: NewsItem[] }[] = [], failed: string[] = [], queue = key.split(",");
    set({ key, lists: [], failed: [], done: false });
    // Three at a time, showing stories as they arrive.
    const work = async () => {
      for (let symbol = queue.shift(); symbol && live; symbol = queue.shift()) {
        try { const { data } = unwrap<NewsItem[]>(await getJson(`/api/news/${encodeURIComponent(symbol)}`)); if (data) lists.push({ symbol, items: data }); else failed.push(symbol); } catch { failed.push(symbol); }
        if (live) set({ key, lists: [...lists], failed: [...failed], done: false });
      }
    };
    void Promise.all([work(), work(), work()]).then(() => { if (live) set({ key, lists, failed, done: true }); });
    return () => { live = false; };
  }, [key, tries]);
  const now = state?.key === key ? state : undefined;
  return { stories: useMemo(() => joinStories(now?.lists ?? []), [now]), failed: now?.failed ?? [], done: now?.done ?? false, retry: () => setTries((n) => n + 1) };
}

const NEW_YORK = "America/New_York";
export const dayOf = (time: number) => new Date(time).toLocaleDateString("en-CA", { timeZone: NEW_YORK });
export const clock = (time: number) => new Date(time).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: NEW_YORK });

export function Stories({ stories, start = 40, brief = false, linkTo = (s) => `/stock/${s}` }: { stories: Story[]; start?: number; brief?: boolean; linkTo?: (symbol: string) => string }) {
  const [more, setMore] = useState(start), now = today(), days = new Map<string, Story[]>();
  for (const s of stories.slice(0, more)) { const d = dayOf(s.time), list = days.get(d); if (list) list.push(s); else days.set(d, [s]); }
  return (
    <>
      {[...days].map(([day, list]) => (
        <section key={day} className="news-day">
          {!brief && <h2>{day === now ? "Today" : day === addDays(now, -1) ? "Yesterday" : dayName(day)}</h2>}
          <ul className="news-list">
            {list.map((s) => {
              const url = safeUrl(s.url);
              return (
                <li key={s.url + s.title}>
                  <p className="news-title">{url ? <a href={url} target="_blank" rel="noopener noreferrer">{s.title}</a> : s.title}</p>
                  {!brief && s.summary && <p className="news-more dim">{s.summary.replace(/^Key Takeaways:?\s*/, "")}</p>}
                  <p className="small dim">{s.source}, {brief && day !== now ? `${dayName(day, "short")}, ` : ""}{clock(s.time)}{s.symbols?.map((x) => <Link key={x} className="news-tag" to={linkTo(x)}>{x}</Link>)}</p>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {!brief && stories.length > more && <button type="button" onClick={() => setMore((n) => n + 40)}>Show more ({stories.length - more} left)</button>}
    </>
  );
}

export default function News() {
  const { query } = useUrl(), user = useUser(), mine = query.get("show") === "mine";
  const symbols = useMemo(() => [...new Set(user.watchlists.flatMap((w) => w.symbols))], [user.watchlists]);
  return (
    <div className="news">
      <div className="news-top"><h1>News</h1><p className="dim small">Headlines from other sites, which open in a new tab. Times are New York time.</p></div>
      <div className="controls"><Segments label="News about" options={[["market", "The market"], ["mine", "My watchlist"]] as const} value={mine ? "mine" : "market"} onChange={(v) => replace(v === "mine" ? "/news?show=mine" : "/news")} /></div>
      {mine ? <Mine symbols={symbols} /> : <General />}
    </div>
  );
}
function General() {
  const { data, loading, error, reason, retry } = useSource<NewsItem[]>("/api/news", 300_000);
  if (data?.length) return <Stories stories={data} />;
  if (loading) return <Loading what="Loading the news…" />;
  return <p className="notice">{reason ?? (error ? "The news isn't available right now." : "No headlines right now.")} <button type="button" onClick={retry}>Try again</button></p>;
}
function Mine({ symbols }: { symbols: string[] }) {
  const asked = symbols.slice(0, MOST), { stories: all, failed, done, retry } = useWatchNews(asked), catalog = useCatalog();
  // The feeds file many stories under companies they don't mention, so a tag stays only where the story does.
  const stories = useMemo(() => {
    const names = new Map(catalog.flatMap((c) => [c.symbol, ...c.aliases].map((s) => [s, c.name] as const)));
    return all.flatMap((s) => { const about = s.symbols!.filter((x) => mentions(s, x, names.get(x) ?? x)); return about.length ? [{ ...s, symbols: about }] : []; });
  }, [all, catalog]);
  if (!symbols.length) return <p className="notice">Your watchlist is empty. Use the star next to a company's name to add it, and its news will show up here.</p>;
  return (
    <>
      {symbols.length > MOST && <p className="dim small news-note">Showing news for the first {MOST} of your {symbols.length} companies. The rest have their own News tab.</p>}
      {done && failed.length > 0 && failed.length < asked.length && <p className="dim small news-note">No answer for {failed.join(", ")}.</p>}
      {stories.length ? <Stories stories={stories} linkTo={(s) => (catalog.length ? stockUrl(catalog, s) : `/stock/${s}`)} /> : done && failed.length === asked.length ? <p className="notice">The news isn't available right now. <button type="button" onClick={retry}>Try again</button></p>
        : done ? <p className="notice">No recent headlines about your companies.</p> : <Loading what="Loading news about your companies…" />}
    </>
  );
}
