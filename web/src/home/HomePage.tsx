// The first page: the market, your companies, and places to start. Sections with nothing to show stay out of the way.
import { useMemo, type ReactNode } from "react";
import type { EarningsEvent, EtfEntry, IndexEntry, MiniQuote, NewsItem, ScreenerData, Value } from "../../../shared/types.ts";
import { useJson } from "../data.ts";
import { date, fixed, NONE, short } from "../format.ts";
import { rows, savedPalette, SHADES } from "../market/heat.ts";
import { SectorTiles } from "../market/HeatMap.tsx";
import { usePolled, useSource } from "../market/api.ts";
import { addDays, currentWeek, dayName, habit, today } from "../market/dates.ts";
import { dayOf, clock, Stories } from "../market/News.tsx";
import { LARGE, useExpected, watchedIn } from "../market/reports.ts";
import { Link } from "../nav.tsx";
import { READY_SCREENS, runScreen, screenUrl, seriesNeeded, useHistories, type Histories } from "../screens.ts";
import { indexOf, useScreener, valueOf } from "../screenerData.ts";
import { useUser } from "../store.ts";
import { Change, OldPrices, Sparkline, Star } from "../ui.tsx";
import { useWidth } from "../useWidth.ts";
import "./home.css";

const SHOWN = ["steady-growers", "high-returns", "below-usual-price", "dividend-raisers", "cash-machines", "strong-balance-sheet"];
type MarketRow = MiniQuote & { symbol: string; name: string; kind: "price" | "percent" };

const Part = ({ title, more, note, className = "", children }: { title: string; more?: [to: string, text: string]; note?: string; className?: string; children: ReactNode }) => (
  <section className={`home-part ${className}`}>
    <div className="home-head"><h2>{title}</h2>{more && <Link to={more[0]}>{more[1]}</Link>}</div>
    {note && <p className="dim small home-note">{note}</p>}
    {children}
  </section>
);

export default function HomePage() {
  const user = useUser(), { data, error, retry } = useScreener(), watched = useMemo(() => watchedIn(user), [user.watchlists]);
  const ready = useMemo(() => { const picked = SHOWN.flatMap((id) => READY_SCREENS.find((s) => s.id === id) ?? []); return picked.length === 6 ? picked : [...picked, ...READY_SCREENS.filter((s) => !picked.includes(s))].slice(0, 6); }, []);
  const needed = useMemo(() => [...new Set([...ready, ...user.screens].flatMap((s) => seriesNeeded(s.filters)))], [ready, user.screens]);
  const { histories, failed } = useHistories(data ? needed : []);
  const isNew = !watched.length && !user.screens.length;
  return (
    <div className="home">
      <h1 className="home-title">Overview</h1>
      <MarketStrip />
      {isNew ? <Start /> : (
        <div className="home-pair">
          {watched.length > 0 ? <Watched symbols={watched} data={data} /> : <Part title="My watchlist"><p className="dim">Use the star next to a company's name and its price shows up here.</p></Part>}
          {user.screens.length > 0 && (
            <Part title="My screens" more={["/screener", "Open the screener"]}>
              <ul className="home-list">{[...user.screens].sort((a, b) => b.createdAt - a.createdAt).slice(0, 6).map((s) => <li key={s.id}><Link className="home-row" to={screenUrl(s)}><span className="home-who">{s.name}</span><Count data={data} filters={s.filters} histories={histories} failed={failed} lost={!!error} /></Link></li>)}</ul>
            </Part>
          )}
        </div>
      )}
      <Part title="Ready-made screens" more={["/screener", "See all"]} note="Starting points for research, not recommendations.">
        <div className="home-cards">
          {ready.map((s) => <Link key={s.id} className="card home-screen" to={screenUrl(s)}><b>{s.name}</b><span className="dim small">{s.line}</span><Count data={data} filters={s.filters} histories={histories} failed={failed} lost={!!error} /></Link>)}
        </div>
      </Part>
      {error && !data && <p className="notice" role="alert">The company table didn't load, so some parts of this page are missing. <button type="button" onClick={retry}>Try again</button></p>}
      <OldPrices day={data?.priceDate} />
      {data && <div className="home-pair"><Coming data={data} watched={watched} /><Sectors data={data} /></div>}
      {data && <Movers data={data} />}
      <Headlines />
    </div>
  );
}

function Count({ data, filters, histories, failed, lost }: { data?: ScreenerData; filters: Parameters<typeof runScreen>[1]; histories: Histories; failed: string[]; lost: boolean }) {
  const result = useMemo(() => (data ? runScreen(data, filters, histories) : null), [data, filters, histories]);
  if (!result && lost) return null;
  if (!result || result.waiting.length) return <span className="home-count dim">{result?.waiting.some((id) => failed.includes(id)) ? "Open to see matches" : "Counting…"}</span>;
  return <span className="home-count">{result.rows.length.toLocaleString("en-US")} {result.rows.length === 1 ? "company" : "companies"}</span>;
}

function MarketStrip() {
  const { data, failed } = usePolled<MarketRow[]>("/api/market", 60_000);
  if (!data?.length) return failed ? <p className="dim small home-strip-note">Market prices aren't available right now.</p> : <div className="home-strip" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <div key={i} className="home-tick home-wait" />)}</div>;
  const time = (data.find((r) => r.symbol === "SPY") ?? data[0]).time;
  return (
    <>
      <ul className="home-strip" aria-label="Markets" tabIndex={0}>
        {data.map((r) => {
          // A yield moving from 4.10% to 4.15% rose 0.05 points; calling that "1.2%" would mislead.
          const move = r.kind === "percent" ? r.price - r.previousClose : r.price / r.previousClose - 1;
          return (
            <li key={r.symbol} className="home-tick">
              <span className="home-name">{r.name}</span>
              <b>{r.kind === "percent" ? `${fixed(r.price)}%` : fixed(r.price, r.price >= 10_000 ? 0 : 2)}</b>
              {r.kind === "percent" ? <span className={move > 0 ? "up" : move < 0 ? "down" : "dim"}>{move > 0 ? "+" : ""}{fixed(move)} pts</span> : <Change value={move} />}
              {r.spark && <Sparkline points={r.spark} width={104} height={26} up={move >= 0} />}
            </li>
          );
        })}
      </ul>
      <p className="dim small home-strip-note">Stock indexes are shown by the price of the fund that follows each one. As of {clock(time)} New York time, {dayName(dayOf(time), "short")}. Source: Yahoo Finance.</p>
    </>
  );
}

const Start = () => (
  <section className="home-start" aria-label="Where to start">
    <Link className="card" to={screenUrl(READY_SCREENS[0])}><b>Try a ready-made screen</b><span className="dim">See which companies grew in almost every one of the last ten years.</span></Link>
    <Link className="card" to="/stock/AAPL"><b>Look up a company you know</b><span className="dim">Start with Apple, or type any name in the search box. Star it to keep it on this page.</span></Link>
    <Link className="card" to="/learn"><b>What is a screener?</b><span className="dim">A 60-second introduction, and what every number means.</span></Link>
  </section>
);

function Watched({ symbols, data }: { symbols: string[]; data?: ScreenerData }) {
  const shown = symbols.slice(0, 8), { data: quotes, failed } = usePolled<Record<string, MiniQuote>>(`/api/quotes?symbols=${shown.map(encodeURIComponent).join(",")}`, 30_000);
  const saved = (failed || quotes) && data && shown.some((s) => !quotes?.[s] && indexOf(data, s) >= 0);
  // Funds and second share classes aren't in the company table. Their names are in two other files, loaded only when needed.
  const others = !!data && shown.some((s) => indexOf(data, s) < 0), { data: funds } = useJson<EtfEntry[]>(others ? "/data/etfs.json" : null, 3600_000), { data: companies } = useJson<IndexEntry[]>(others ? "/data/index.json" : null);
  const other = (s: string) => { const c = companies?.find((c) => c.aliases.includes(s)); return c ? { name: c.name, page: "stock" } : { name: funds?.find((f) => f.symbol === s)?.name ?? "", page: "etf" }; };
  return (
    <Part title="My watchlist" more={["/watchlist", symbols.length > shown.length ? `See all ${symbols.length}` : "Open"]}>
      <ul className="home-list">
        {shown.map((s) => {
          const i = data ? indexOf(data, s) : -1, away = data && i < 0 ? other(s) : null, q = quotes?.[s], price = q?.price ?? (data && i >= 0 && (failed || quotes) ? valueOf(data, "price", i) : null);
          const change = q ? q.price / q.previousClose - 1 : data && i >= 0 && (failed || quotes) ? valueOf(data, "change1D", i) : null;
          return (
            <li key={s}><Star symbol={s} />
              <Link className="home-row home-watch" to={`/${away?.page ?? "stock"}/${s}`}><b>{s}</b><span className="home-who">{data && i >= 0 ? data.name[i] : away?.name}</span>{q?.spark && <Sparkline points={q.spark} width={72} height={24} up={(change ?? 0) >= 0} />}<span className="home-num">{price == null ? NONE : `$${fixed(price)}`}</span><span className="home-num home-move"><Change value={change} /></span></Link>
            </li>
          );
        })}
      </ul>
      {saved && <p className="dim small">Prices without a small line are from the close on {date(data.priceDate)}.</p>}
    </Part>
  );
}

function Coming({ data, watched }: { data: ScreenerData; watched: string[] }) {
  const now = today(), week = currentWeek(now), { data: events, loading, source } = useSource<EarningsEvent[]>(`/api/calendar?from=${week}&to=${addDays(week, 6)}`, 900_000);
  const expected = useExpected(data, now, !loading && !events), mine = new Set(watched);
  if (loading) return <Part title="Earnings this week"><div className="home-wait home-block" /></Part>;
  if (events) {
    const list = events.filter((e) => e.date >= now).map((e) => { const i = indexOf(data, e.symbol); return { ...e, cap: i < 0 ? null : valueOf(data, "marketCap", i), label: i < 0 ? e.name ?? "" : data.name[i], known: i >= 0, when: habit(data.results?.[i], e.date) || e.when }; })
      .filter((e) => e.known && (mine.has(e.symbol) || (e.cap ?? 0) >= LARGE)).sort((a, b) => Number(mine.has(b.symbol)) - Number(mine.has(a.symbol)) || (b.cap ?? 0) - (a.cap ?? 0)).slice(0, 8);
    return (
      <Part title="Earnings this week" more={["/calendar", "Open the calendar"]} note={source && `Dates from ${source}. Your companies first, then the largest.`}>
        {list.length ? <ul className="home-list">{list.map((e) => <li key={e.symbol}><Link className="home-row" to={`/stock/${e.symbol}`}><b>{e.symbol}</b><span className="home-who">{e.label}</span><span className="dim small">{dayName(e.date, "short")}{e.when ? `, ${e.when} ${e.when === "before" ? "open" : "close"}` : ""}</span></Link></li>)}</ul>
          : <p className="dim">No large companies, or companies you follow, report in the rest of this week.</p>}
      </Part>
    );
  }
  const own = expected.filter((e) => mine.has(e.symbol)).sort((a, b) => a.date.localeCompare(b.date)), next = expected.filter((e) => (e.cap ?? 0) >= LARGE && !mine.has(e.symbol) && e.date >= now).sort((a, b) => a.date.localeCompare(b.date) || (b.cap ?? 0) - (a.cap ?? 0));
  const list = [...own.slice(0, 5), ...next].slice(0, 7).sort((a, b) => a.date.localeCompare(b.date));
  return (
    <Part title="Next earnings, estimated" more={["/calendar", "Open the calendar"]} note="Confirmed dates aren't available here, so these are estimates from when each company reported a year ago. Most are right to within a week.">
      {list.length ? <ul className="home-list">{list.map((e) => <li key={e.symbol}><Link className="home-row" to={`/stock/${e.symbol}`}><b>{e.symbol}</b><span className="home-who">{e.name}</span><span className="dim small">around {dayName(e.date, "short").replace(/^\w+, /, "")}</span></Link></li>)}</ul>
        : <p className="dim">No large companies are expected to report soon.</p>}
    </Part>
  );
}

function Sectors({ data }: { data: ScreenerData }) {
  const [box, width] = useWidth<HTMLDivElement>(), all = useMemo(() => rows(data).slice(0, 500), [data]), day = SHADES[0];
  if (!all.length) return null;
  return (
    <Part title="Sectors" more={["/heatmap", "Open the heat map"]} note={`Change on ${date(data.priceDate)}. Bigger boxes are worth more. Largest ${all.length} companies.`}>
      <div ref={box} className={`hm ${savedPalette() === "blue" ? "hm-blue" : ""}`}>{width > 0 && <SectorTiles all={all} values={data.values[day.metric]} by={day} width={width} height={300} />}</div>
    </Part>
  );
}

function Movers({ data }: { data: ScreenerData }) {
  const lists = useMemo(() => {
    const v = (id: string, i: number) => valueOf(data, id, i);
    const big = rows(data).filter((r) => r.cap >= 1e9 && v("change1D", r.i) !== null), change = (r: { i: number }) => v("change1D", r.i)!;
    const traded = (r: { i: number }): Value => { const a = v("avgVolume", r.i), b = v("relVolume", r.i), p = v("price", r.i); return a === null || b === null || p === null ? null : a * b * p; };
    return {
      up: big.filter((r) => change(r) > 0).sort((a, b) => change(b) - change(a)).slice(0, 6), down: big.filter((r) => change(r) < 0).sort((a, b) => change(a) - change(b)).slice(0, 6),
      busy: big.map((r) => ({ ...r, money: traded(r) })).filter((r) => r.money !== null).sort((a, b) => b.money! - a.money!).slice(0, 6),
    };
  }, [data]);
  if (!lists.up.length && !lists.down.length) return null;
  const column = (title: string, list: { i: number; symbol: string; name: string; money?: Value }[]) => (
    <div>
      <h3>{title}</h3>
      <ul className="home-list">{list.map((r) => <li key={r.symbol}><Link className="home-row" to={`/stock/${r.symbol}`}><b>{r.symbol}</b><span className="home-who">{r.name}</span>{r.money !== undefined && <span className="dim small">{short(r.money, "$")}</span>}<span className="home-num"><Change value={valueOf(data, "change1D", r.i)} /></span></Link></li>)}</ul>
    </div>
  );
  return (
    <Part title="Biggest moves" note={`At the close on ${date(data.priceDate)}, among companies worth over $1 billion.`}>
      <div className="home-three">{lists.up.length > 0 && column("Rose most", lists.up)}{lists.down.length > 0 && column("Fell most", lists.down)}{lists.busy.length > 0 && column("Most traded, by value", lists.busy)}</div>
    </Part>
  );
}

function Headlines() {
  const { data } = useSource<NewsItem[]>("/api/news", 300_000);
  if (!data?.length) return null;
  return <Part title="News" more={["/news", "More news"]} className="home-news"><Stories stories={data.slice(0, 6)} brief /></Part>;
}
