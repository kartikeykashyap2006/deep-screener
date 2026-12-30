import type { Company, NewsItem } from "../../../shared/types.ts";
import { useState } from "react";
import { useJson } from "../data.ts";
import { mentions } from "../market/match.ts";
import { Empty, Failed, Loading } from "../ui.tsx";
import { safeUrl } from "./live.tsx";

const dayOf = (t: number) => new Date(t).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
export default function StockNews({ company }: { company: Company; price?: number }) {
  const { data, error, retry } = useJson<NewsItem[]>(`/api/news/${company.symbol}`);
  const [all, setAll] = useState(false);
  if (error) return <Failed error={error} retry={retry} />;
  if (!data) return <Loading what="Loading news…" />;
  if (!data.length) return <Empty title="No recent news"><p className="dim">There are no recent headlines about {company.name}.</p></Empty>;
  // The feeds also file stories here that never mention the company.
  const about = data.filter((n) => mentions(n, company.symbol, company.name)), others = data.length - about.length, shown = all || !about.length ? data : about;
  const byDay = new Map<string, NewsItem[]>();
  for (const n of shown) byDay.set(dayOf(n.time), [...(byDay.get(dayOf(n.time)) ?? []), n]);
  const days = [...byDay], today = dayOf(Date.now()), yesterday = dayOf(Date.now() - 864e5);
  return (
    <div className="lv">
      <section>
        <h2>News</h2>
        <p className="dim">{shown === about ? `Headlines that mention ${company.name.replace(/\.$/, "")}.` : `Headlines filed under ${company.symbol}, also ones that don't mention the company.`} They open on the publisher's site, and some may ask you to pay.</p>
        {days.map(([day, items]) => (
          <div key={day}>
            <h3 className="lv-day">{day === today ? "Today" : day === yesterday ? "Yesterday" : day}</h3>
            <ul className="lv-list">{items.map((n) => (
              <li key={n.url}><a href={safeUrl(n.url)} target="_blank" rel="noopener noreferrer">
                <b>{n.title}</b>
                {n.summary && <p className="dim small">{n.summary}</p>}
                <p className="dim small">{n.source} · {new Date(n.time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZoneName: "short" })}</p>
              </a></li>
            ))}</ul>
          </div>
        ))}
        {others > 0 && about.length > 0 && <button type="button" onClick={() => setAll(!all)}>{all ? "Only show stories that mention the company" : `Show ${others} more that may not be about it`}</button>}
        <p className="dim small lv-more">Source: Yahoo Finance and Finnhub headlines. Times are in your time zone.</p>
      </section>
    </div>
  );
}
