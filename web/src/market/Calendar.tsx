// Who reports results, and when. Uses confirmed dates when there's a source for them, and says so when it has to estimate.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EarningsEvent, ScreenerData } from "../../../shared/types.ts";
import { date, fixed, NONE, short } from "../format.ts";
import { Link, replace, useUrl } from "../nav.tsx";
import { indexOf, useScreener, valueOf } from "../screenerData.ts";
import { useUser } from "../store.ts";
import { Failed, Loading, Segments, Star, Term } from "../ui.tsx";
import { useSource } from "./api.ts";
import { isTradingDay } from "../../../shared/days.ts";
import { addDays, currentWeek, dayName, habit, isDate, monday, today } from "./dates.ts";
import { inDollars, LARGE, useExpected, watchedIn } from "./reports.ts";
import "./calendar.css";

type Show = "mine" | "large" | "all";

export default function Calendar() {
  const { data, error: lost, retry } = useScreener(), { query } = useUrl(), user = useUser(), now = today(), watched = useMemo(() => watchedIn(user), [user.watchlists]), mine = useMemo(() => new Set(watched), [watched]);
  const asked = query.get("show"), show: Show = asked === "mine" || asked === "large" || asked === "all" ? asked : mine.size ? "mine" : "large";
  const wanted = query.get("week"), first = currentWeek(now), week = isDate(wanted) ? monday(wanted) : first;
  const set = (changes: Record<string, string | null>) => {
    const q = new URLSearchParams(query);
    for (const [k, v] of Object.entries(changes)) if (v === null) q.delete(k); else q.set(k, v);
    replace(`/calendar${q.size ? `?${q}` : ""}`);
  };
  const { data: events, source, loading, reason, error } = useSource<EarningsEvent[]>(`/api/calendar?from=${week}&to=${addDays(week, 6)}`, 900_000);
  const keep = useCallback((symbol: string, cap: number | null) => (show === "mine" ? mine.has(symbol) : show === "large" ? (cap ?? 0) >= LARGE : true), [show, mine]);
  return (
    <div className="cal">
      <div className="cal-top"><h1>Earnings calendar</h1><p className="dim small">When companies report their quarterly results.</p></div>
      <div className="controls">
        <Segments label="Companies to show" options={[["mine", "My watchlist"], ["large", "Large"], ["all", "All"]] as const} value={show} onChange={(v) => set({ show: v })} />
        {show === "large" && <span className="dim small">Market cap over $10 billion</span>}
      </div>
      {show === "mine" && !mine.size ? <p className="notice">Your watchlist is empty. Use the star next to a company's name to add it, or choose Large.</p>
        : events ? <Confirmed key={week} events={events} data={data} week={week} first={first} now={now} keep={keep} setWeek={(w) => set({ week: w === first ? null : w })} source={source} />
        : loading ? <Loading what="Loading the calendar…" />
        : data ? <Estimated data={data} now={now} first={first} week={week} keep={keep} setWeek={(w) => set({ week: w === first ? null : w })} why={reason ?? error} />
        : lost ? <Failed error={lost} retry={retry} /> : <Loading what="Loading companies…" />}
    </div>
  );
}

type Listed = EarningsEvent & { cap: number | null; label: string; known: boolean };
function Confirmed({ events, data, week, first, now, keep, setWeek, source }: { events: EarningsEvent[]; data?: ScreenerData; week: string; first: string; now: string; keep: (s: string, cap: number | null) => boolean; setWeek: (w: string) => void; source?: string }) {
  const [picked, setPicked] = useState<string | null>(null);
  const byDay = useMemo(() => {
    const days = new Map<string, Listed[]>();
    for (const e of events) {
      const i = data ? indexOf(data, e.symbol) : -1, cap = data && i >= 0 ? valueOf(data, "marketCap", i) : null;
      if (e.date < week || e.date > addDays(week, 6) || !keep(e.symbol, cap)) continue;
      const list = days.get(e.date) ?? [];
      list.push({ ...inDollars(e, data && i >= 0 ? valueOf(data, "revenue", i) : null), when: habit(data?.results?.[i], e.date) || e.when, cap, known: !data || i >= 0, label: (data && i >= 0 ? data.name[i] : e.name) ?? "" });
      days.set(e.date, list);
    }
    for (const list of days.values()) list.sort((a, b) => (b.cap ?? -1) - (a.cap ?? -1) || a.symbol.localeCompare(b.symbol));
    return days;
  }, [events, data, week, keep]);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i)).filter((d, i) => i < 5 || byDay.has(d));
  const shown = picked && days.includes(picked) ? [picked] : days.filter((d) => byDay.has(d));
  return (
    <>
      <WeekButtons week={week} first={first} setWeek={setWeek} />
      <div className="cal-strip" role="group" aria-label="Days">
        {days.map((d) => <button key={d} type="button" aria-pressed={picked === d} className={d === now ? "cal-now" : ""} onClick={() => setPicked(picked === d ? null : d)}><span>{dayName(d, "short")}</span><b>{byDay.get(d)?.length ?? 0}</b><small>{!isTradingDay(d) ? "closed" : d === now ? "today" : byDay.get(d)?.length === 1 ? "report" : "reports"}</small></button>)}
      </div>
      {!shown.some((d) => byDay.has(d)) && <p className="notice">{picked ? "No reports on this day" : "No reports this week"} for the companies you're showing.</p>}
      {shown.filter((d) => byDay.has(d)).map((d) => <Day key={d} day={d} list={byDay.get(d)!} />)}
      <p className="dim small">{source && `Dates and estimates from ${source}. `}Estimates are analysts' averages, not ours. Companies can move their dates.</p>
    </>
  );
}

function WeekButtons({ week, first, setWeek }: { week: string; first: string; setWeek: (w: string) => void }) {
  return (
    <div className="cal-week">
      <button type="button" aria-label="Week before" onClick={() => setWeek(addDays(week, -7))}>‹</button>
      <h2>Week of {date(week)}</h2>
      <button type="button" aria-label="Week after" onClick={() => setWeek(addDays(week, 7))}>›</button>
      {week !== first && <button type="button" onClick={() => setWeek(first)}>This week</button>}
    </div>
  );
}

const PARTS = [["before", "Before the market opens"], ["after", "After the market closes"], ["", "Time not given"]] as const;
function Day({ day, list }: { day: string; list: Listed[] }) {
  const [more, setMore] = useState(60);
  let left = more;
  return (
    <section className="cal-day">
      <h2>{dayName(day)}{!isTradingDay(day) && <span className="dim"> · US market closed</span>}</h2>
      {PARTS.map(([when, title]) => {
        const all = list.filter((e) => (e.when ?? "") === when), part = all.slice(0, Math.max(0, left));
        left -= part.length;
        return part.length > 0 && (
          <div key={when}>
            <h3>{title} <span className="dim">{all.length}</span></h3>
            <ul className="cal-list">
              {part.map((e) => (
                <li key={e.symbol}>
                  <Star symbol={e.symbol} />
                  <Company symbol={e.symbol} name={e.label} linked={e.known} />
                  <span className="cal-cap">{short(e.cap, "$")}</span>
                  <span className="cal-num"><small><Term help="Profit per share: what analysts expected, and what the company reported once it's out.">EPS</Term></small>{e.epsActual != null ? <b>{fixed(e.epsActual)}</b> : null} <span className="dim">{e.epsEstimate == null ? (e.epsActual == null ? NONE : "") : `est. ${fixed(e.epsEstimate)}`}</span></span>
                  <span className="cal-num wide"><small>Revenue</small>{e.revenueActual != null ? <b>{short(e.revenueActual, "$")}</b> : null} <span className="dim">{e.revenueEstimate == null ? (e.revenueActual == null ? NONE : "") : `est. ${short(e.revenueEstimate, "$")}`}</span></span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {list.length > more && <button type="button" onClick={() => setMore((n) => n + 60)}>Show more ({list.length - more} left)</button>}
    </section>
  );
}
const Company = ({ symbol, name, linked }: { symbol: string; name: string; linked: boolean }) => linked
  ? <Link className="cal-who" to={`/stock/${symbol}`}><b>{symbol}</b><span>{name}</span></Link>
  : <span className="cal-who"><b>{symbol}</b><span className="dim">{name || "Not in our list yet"}</span></span>;

function Estimated({ data, now, first, week, keep, setWeek, why }: { data: ScreenerData; now: string; first: string; week: string; keep: (s: string, cap: number | null) => boolean; setWeek: (w: string) => void; why?: string }) {
  const expected = useExpected(data, now), [more, setMore] = useState(60);
  const shown = expected.filter((e) => keep(e.symbol, e.cap));
  const weeks = Array.from({ length: 10 }, (_, i) => addDays(first, i * 7)), count = new Map<string, number>();
  for (const e of shown) { const w = e.date < first ? first : monday(e.date); count.set(w, (count.get(w) ?? 0) + 1); }
  // Open on the first week that has something in it, unless the person picked one.
  const { query } = useUrl(), at = query.has("week") && weeks.includes(week) ? week : weeks.find((w) => count.has(w)) ?? first;
  // On a phone the strip scrolls sideways, so bring the open week into view without moving the page.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => { const on = strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]'); if (on) strip.current!.scrollLeft = on.offsetLeft - strip.current!.offsetLeft - 90; }, [at]);
  const list = shown.filter((e) => (e.date < first ? first : monday(e.date)) === at).sort((a, b) => Number(!!b.past) - Number(!!a.past) || (a.past ? a.date.localeCompare(b.date) : 0) || (b.cap ?? 0) - (a.cap ?? 0)), top = list.slice(0, more);
  const groups = [...new Set(top.map((e) => (e.past ? e.date : "")))].map((day) => ({ title: day ? `About ${dayName(day)}` : "Some time around this week", part: top.filter((e) => (e.past ? e.date : "") === day) }));
  return (
    <>
      <div className="cal-note"><b>Estimated dates, not confirmed ones.</b> About half are right to the day and most to within a week.{why ? " Confirmed dates aren't available here." : ""}
        <details><summary>How these are worked out</summary>Most companies report on the same weekday of the same week each year, so we add 52 weeks to the day each one announced the same quarter a year ago. Tried on 4,770 announcements in 2026, that gave the right day for 53% and was at most a week off for 96%. Where no earlier date is known, mostly for foreign companies, we take the end of the next quarter and add the month or so that companies usually need. Those can be weeks off.</details>
      </div>
      <div className="cal-strip cal-weeks" role="group" aria-label="Weeks" ref={strip}>
        {weeks.map((w) => <button key={w} type="button" aria-pressed={w === at} onClick={() => setWeek(w)}><span>{dayName(w, "short").replace(/^\w+, /, "")}</span><b>{count.get(w) ?? 0}</b><small>{w === first ? "this week" : "estimated"}</small></button>)}
      </div>
      {!list.length ? <p className="notice">No results expected around the week of {date(at)} for the companies you're showing.</p> : (
        <section className="cal-day">
          <h2>Week of {date(at)} <span className="dim">estimated</span></h2>
          {groups.map(({ title, part }) => (
            <div key={title}>
              <h3>{title}</h3>
              <ul className="cal-list">{part.map((e) => <li key={e.symbol}><Star symbol={e.symbol} /><Company symbol={e.symbol} name={e.name} linked /><span className="cal-num dim">{e.when === "before" ? "before open" : e.when === "after" ? "after close" : ""}</span><span className="cal-cap">{short(e.cap, "$")}</span></li>)}</ul>
            </div>
          ))}
          {list.length > more && <button type="button" onClick={() => setMore((n) => n + 60)}>Show more ({list.length - more} left)</button>}
        </section>
      )}
    </>
  );
}
