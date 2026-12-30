import { useMemo } from "react";
import type { Company, Maybe } from "../../../shared/types.ts";
import type { FilingRow } from "../../../worker/sec.ts";
import { useJson } from "../data.ts";
import { date } from "../format.ts";
import { useKept } from "../nav.tsx";
import { Empty, Failed, Loading } from "../ui.tsx";
import { More, safeUrl, Unavailable } from "./live.tsx";
import { useParam } from "./shared.tsx";

const base = (form: string) => form.replace(/\/A$/, "");
const GROUPS: [string, string, (f: string) => boolean][] = [
  ["annual", "Annual reports", (f) => /^(10-KT?|20-F|40-F)$/.test(f)],
  ["quarterly", "Quarterly reports", (f) => f === "10-Q" || f === "10-QT"],
  ["news", "Company news", (f) => f === "8-K" || f === "6-K"],
  ["proxy", "Votes and pay", (f) => /14[AC]$/.test(f)],
  ["insider", "Insiders", (f) => ["3", "4", "5", "144"].includes(f)],
];
const groupOf = (form: string) => GROUPS.find(([, , is]) => is(base(form)))?.[0] ?? "other";
const ABOUT: Record<string, string> = {
  "10-K": "The full yearly report: the business, its risks and audited accounts", "10-Q": "Accounts for one quarter, not audited", "20-F": "The full yearly report of a foreign company", "40-F": "The full yearly report of a Canadian company",
  "8-K": "News the company must share soon after it happens", "6-K": "News from a foreign company", "DEF 14A": "What shareholders vote on, and what leaders are paid",
  "4": "Shares bought, sold or received by a leader or large owner", "144": "Says a sale may follow. It isn't a sale by itself", "3": "What a new leader or large owner already holds",
};

export default function Filings({ company }: { company: Company; price?: number }) {
  const { data, error, retry } = useJson<FilingRow[] | Maybe<never>>(`/api/filings/${company.symbol}?cik=${company.cik}`);
  const [group, setGroup] = useParam<string>("kind", ["main", "annual", "quarterly", "news", "proxy", "insider", "other", "all"], "main"), [max, setMax] = useKept("shown", 50);
  const rows = useMemo(() => (Array.isArray(data) ? data.map((f) => ({ ...f, group: groupOf(f.form) })) : []), [data]);
  if (error) return <Failed error={error} retry={retry} />;
  if (!data) return <Loading what="Loading filings from the SEC…" />;
  if (!Array.isArray(data)) return <Unavailable reason={data.available ? "" : data.reason} />;
  if (!rows.length) return <Empty title="No filings found"><p className="dim">The SEC lists no recent filings for {company.name}.</p></Empty>;

  const main = (g: string) => g !== "insider" && g !== "other", pick = (g: string) => rows.filter((r) => g === "all" || (g === "main" ? main(r.group) : r.group === g));
  const chips = ([["main", "Main reports"], ...GROUPS.map(([k, n]) => [k, n]), ["other", "Other"], ["all", "All"]] as [string, string][]).map(([k, n]) => [k, n, pick(k).length] as const).filter(([, , n]) => n);
  const list = pick(group), first = rows.at(-1)!.date, short = Date.parse(first) - Date.parse(company.annual.ends[0] ?? first) > 2 * 365 * 864e5; // it has figures from well before the list begins
  const older = (form: string) => `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${company.cik}&type=${form}&count=40`;
  return (
    <div className="lv">
      <section>
        <h2>Filings</h2>
        <p className="dim">Official documents {company.name} has sent to the US regulator (SEC). Each opens on sec.gov.</p>
        {short && <p className="dim small">{company.name} files so many documents that the SEC's list for us only goes back to {date(first)}. Older reports are on sec.gov: <a href={older(company.form ?? "10-K")} target="_blank" rel="noopener noreferrer">yearly reports</a>{(company.form ?? "10-K") === "10-K" && <>, <a href={older("10-Q")} target="_blank" rel="noopener noreferrer">quarterly reports</a></>}.</p>}
        <div className="lv-chips" role="group" aria-label="Kind of filing">{chips.map(([k, n, count]) => <button key={k} type="button" aria-pressed={k === group} onClick={() => { setGroup(k); setMax(50); }}>{n} <span className="dim">{count}</span></button>)}</div>
        <ul className="lv-list">
          {list.slice(0, max).map((f) => (
            <li key={f.url}><a href={safeUrl(f.url)} target="_blank" rel="noopener noreferrer" className="lv-row">
              <span className="dim">{date(f.date)}</span>
              <span><b>{f.title}</b>{ABOUT[base(f.form)] && <span className="dim small"><br />{ABOUT[base(f.form)]}{f.period && ["annual", "quarterly"].includes(f.group) && `. Period ending ${date(f.period)}`}</span>}</span>
              <span className="dim">{f.form}</span>
            </a></li>
          ))}
        </ul>
        {!list.length && <p className="notice">No filings of this kind.</p>}
        <More left={list.length - max} onClick={() => setMax(max + 50)} />
        <p className="dim small lv-more">Source: SEC EDGAR, back to {date(rows.at(-1)!.date)}. <a href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${company.cik}`} target="_blank" rel="noopener noreferrer">See all on sec.gov</a></p>
      </section>
    </div>
  );
}
