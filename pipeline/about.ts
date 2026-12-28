// What a company does, in its own words, and how many people it employs: from the opening of its yearly report.
// `node --env-file=.env pipeline/about.ts --fetch` saves that part of each report as plain text (resumable).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import type { About } from "../shared/types.ts";
import { filerOf, folderOf } from "./listed.ts";
import { companyName } from "./names.ts";

const RAW = "data/raw", DIR = `${RAW}/about`;
const gz = (file: string) => gunzipSync(readFileSync(file)).toString();
/** The parts of a report worth keeping: the opening, the business overview of a foreign report, single sentences from elsewhere that say what the company is, and those about staff. */
export type Opening = { accn: string; form: string; filed: string; text: string; people: string[]; says: string[] };

const ENTITIES: Record<string, string> = { amp: "&", nbsp: " ", quot: '"', apos: "'", lt: "<", gt: ">", rsquo: "\u2019", lsquo: "\u2018", ldquo: "\u201c", rdquo: "\u201d", mdash: "\u2014", ndash: "\u2013", reg: "\u00ae", trade: "\u2122", bull: "\u2022", sup: "" };
/** The words of a page, one paragraph a line. */
export function wordsOf(html: string): string {
  return html.replace(/<(head|style|script)\b[\s\S]*?<\/\1>/gi, " ").replace(/<\/(?:p|div|tr|li|h\d|table)>|<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "")
    .replace(/&#x([\da-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&(\w+);/g, (m, k) => ENTITIES[k] ?? m)
    .replace(/[\u00a0\u2002\u2003\u2009\u200b\t\r ]+/g, " ").replace(/ ?\n[\n ]*/g, "\n");
}

const START = /^\s*(?:part i\W+)?items?\s*(?:1\.?(?:\s*(?:and|&|,)\s*(?:item\s*)?2)?|4)\s*[.:\u2014\u2013-]*\s*(?:(?:description of (?:the )?|our |the |general )?business|(?:key )?information (?:on|about) \w+)/gim;
/** The same in reports laid out like a magazine, and the note in the accounts that says what the company does. */
const ELSE = /^\s*(?:(?:\d+|[a-z]|note \d+)[.):\u2014\u2013 -]*\s*)?(?:about (?:us|the company|[A-Z]\w+(?: [A-Z]\w+)?)|(?:our |the )?(?:business|company) (?:overview|description|profile)|overview of (?:the |our )?business|(?:organi[sz]ation(?: and| &) )?(?:description|nature) of (?:the |our )?(?:business|operations|organi[sz]ation).{0,40}|corporate information|general information|(?:the company|our business|who we are))\s*$/gim;
const NEXT = /^\s*items?\s*(?:1a|1b|1c|2|3|4a|5)\b/im;
/** Where the report itself starts to describe the business: past the table of contents, which has the same words but goes straight on to the next item. */
export function businessPart(text: string): string | null {
  const real = (at: number, skip: number) => { const near = text.slice(at + skip, at + skip + 2500); return !NEXT.test(near) && near.split("\n").filter((l) => l.length > 110 && /[a-z],? [a-z]+ [a-z]+/.test(l)).length >= 2; };
  for (const m of text.matchAll(START)) if (real(m.index, m[0].length)) return text.slice(m.index + m[0].length);
  for (const m of text.matchAll(ELSE)) if (real(m.index, m[0].length) && IS.test(text.slice(m.index + m[0].length, m.index + m[0].length + 2500))) return text.slice(m.index + m[0].length);
  return null;
}
/** "We are a…", "The Company designs…": a sentence that says what the company is or does. */
const IS = /(?:^|[.\n)\u201d"] ?)(?:We|The Company|The Group|[A-Z][\w&.,'\u2019 -]{1,60}?(?:\([^)]{3,200}\))?,?) (?:is|are|was|were|operates?|provides?|designs?|develops?|manufactures?|owns?|offers?|engages?|delivers?|sells?|makes?|produces?)\b/;

/** Sentences of a text. A dot inside "2.1 million", "U.S. market" or "Inc. is" doesn't end one. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  // Some pages break a line in the middle of a sentence.
  for (const line of text.replace(/([a-z,\u2019-])\n(?=[a-z(])/g, "$1 ").split("\n")) for (const part of line.split(/(?<=[.!?][\u201d"')]?)\s+(?=[A-Z\u201c"(])/)) {
    const last = out.at(-1);
    if (last && part !== line && !line.startsWith(part) && /(?:\b(?:Inc|Corp|Co|Ltd|No|Nos|vs|Mr|Mrs|Ms|Dr|St|Jr|Sr|approx|Bros|Cos|L\.P|N\.V|S\.A|A\.G|P\.L\.C|N\.A|U\.K|U\.S|D\.C|i\.e|e\.g)\.|\b[A-Z]\.)$/.test(last)) out[out.length - 1] = `${last} ${part}`;
    else out.push(part.trim());
  }
  return out.filter(Boolean);
}
const STAFF = /\b(?:employees|associates|team members|colleagues|people|persons|teammates|workforce|professionals|staff|individuals|headcount|partners|crew ?members)\b/i;
/** What to keep of a report's words. */
/** `offer`: a prospectus, which has pages of legal words before it comes to the business. */
export function openingOf(text: string, name: string, symbol = "", offer = false): Pick<Opening, "text" | "people" | "says"> {
  const part = businessPart(text), over = part?.slice(0, 400000).match(/\n\s*(?:item )?(?:4\.? ?)?b\W{0,3}\s*business overview\W{0,3}\n/i), all = sentences(text), self = SELF(namesOf(name, symbol, part ?? text));
  return {
    text: `${part?.slice(0, 12000) ?? ""}${over && over.index! > 6000 ? `\n${part!.slice(over.index! + over[0].length, over.index! + 6000)}` : ""}`,
    says: all.filter((s) => s.length < 600 && self.test(s) && (!offer || !LEGAL.test(s))).slice(0, offer ? 30 : 12),
    people: [...new Set(all.filter((s) => s.length < 700 && STAFF.test(s) && /\d{2}/.test(s) && /\b(?:employ|had|have|has|total|approximately|consist|compris|workforce|headcount)/i.test(s)))].slice(0, 30),
  };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Matches a name in capitals or not. Written out letter by letter, as (?i:…) at times stops ignoring case in a long run of Node 25. */
const anyCase = (s: string) => escape(s).replace(/\\?./gs, (c) => (c.length === 1 && c.toLowerCase() !== c.toUpperCase() ? `[${c.toLowerCase()}${c.toUpperCase()}]` : c));
/** "Coca-Cola" for "The Coca-Cola Company", enough to know the company by in a sentence. */
export const shortName = (name: string) => name.replace(/^the /i, "").replace(/[,.]? (?:inc|corp|corporation|company|co|ltd|limited|plc|holdings?|group|n\.?v|s\.?a|ag|se|lp|l\.p|llc|trust|bancorp|international|technologies|cl(?:ass)? [a-c])\b.*$/i, "").trim();
const DOES = "(?:is|are) (?:a|an|the|one of|among|engaged|principally|primarily|focused|in the|America|North America|Europe|Latin America)|(?:primarily |principally |currently |mainly |now )?(?:operates?|provides?|designs?|develops?|manufactures?|owns?|offers?|engages?|delivers?|sells?|makes?|produces?|builds?|invests?|creates?|connects?|helps?|enables?|empowers?|serves?|supplies|supply|markets?|distributes?|discovers?|explores?|leases?|acquires?|transports?|franchises?)|have approximately [\\d,]+ employees";
/** The names a report uses for its company: its own, its ticker, and those it introduces in brackets. */
export function namesOf(name: string, symbol = "", text = ""): string[] {
  const first = shortName(name), at = text.search(new RegExp(escape(first), "i")), near = at < 0 ? "" : text.slice(at, at + 700).match(/\(([^)]{3,250})\)/)?.[1] ?? "";
  const given = [...near.matchAll(/[\u201c"]([^\u201d"]{2,30}?),?[\u201d"]/g)].map((m) => m[1]).filter((n) => !/^(?:we|us|our|its?|the (?:company|group|registrant))$/i.test(n) && /^(?:the )?[A-Z]/.test(n));
  const word = first.split(/[ ,]/)[0];
  return [...new Set([first, ...(word.length > 3 ? [word] : []), ...(symbol.length > 1 ? [symbol] : []), ...given.map((n) => n.replace(/^the /i, ""))])];
}
const SELF = (names: string[]) => { const known = `(?:The )?(?:${names.map(anyCase).join("|")})`; return new RegExp(`^(?:At |As )?(?:${known}(?![a-z])(?:,? (?:Inc|Corp|Corporation|Company|Companies|Co|Ltd|Limited|plc|PLC|Holdings?|Group|N\\.?V|S\\.?A|AG|SE|L\\.?P|LLC|L\\.L\\.C|Trust|Bancorp|International|Incorporated|Partners|Technologies|and Company|& Co|S\\.p\\.A|ASA|A/S|AB|Oyj)\\.?){0,4}[\u00ae\u2122*\\d]?(?: and (?:its|our) (?:[a-z-]+ ){0,2}subsidiaries)?(?:, an? [^,]{3,70}(?:corporation|company)[^,]{0,40}(?=,))?|We|The (?:Company|Group|Firm|Corporation|Bank|Trust|Partnership|Fund)|Our (?:company|business)|(?:${known}[\u2019']s\\W{0,2}|Our|The (?:Company|Group)[\u2019']s) (?:principal|primary|main|core) (?:business|activity|activities|operations)),? (?:\\([^)]{2,300}\\),? )?(?:(?:together with|along with|through|and) (?:its|our) [^,]{3,60}, )?(?:${DOES})\\b`); };
const LEGAL = /incorporated (?:in|under|on)|was (?:formed|founded|established|incorporated|organized)|exempted company|registered (?:number|office|address)|telephone|principal (?:executive )?offices?|stock exchange|nasdaq|ticker|fiscal year|annual report|this (?:report|form)|forward.looking|refer(?:s|red)? to|subject to|not (?:a|an) |shell company|smaller reporting|emerging growth company|accelerated filer|internal control|risk|exposed|lawsuit|material(?:ly)? advers|dividends? (?:on|to)|estimates? (?:and|of)|consolidated financial|accounting|believes?|tax(?:ed|able)? (?:as|purposes)|elect(?:ed)? to|website|trademark|equal opportunity|compet(?:e|itive) (?:in|for)|committed to|party to|holding company (?:with no|whose)|(?<!in)dependent|independent (?:\w+ )?(?:bottl|agent|agenc|broker|distributor|contractor|dealer|retailer|physician|third|wholesaler|sales|associat|representative|registered|director|system)|profit margins|licensee|initial member|issuer|party to|hybrid work|majority.owned|culture|employees|reportable segments|reputation|\balso\b|training|personnel|benefits|associates|talent|lessee|member of the|successor|Exchange Act|ultimate parent|beneficiar|focused on (?:identifying|building|key growth)|wholly.owned subsidiary|required|seasonal|headquarters|headquartered in [^.]*\.$/i;
/** Words that name a trade. A sentence without one says little about what a company does. */
const TRADE = /\b(?:provider|manufactur\w+|retail\w*|brewer|bank\w*|bio\w+|pharma\w+|therap\w+|medicines?|drugs?|vaccines?|platforms?|software|cloud|computing|computers?|internet|online|commerce|marketplace|e-?commerce|network\w*|cyber\w*|data|analytics|technolog(?:y|ies)|solutions|services|products|insur\w+|reinsur\w+|semiconductors?|chips?|circuits?|energy|oil|gas|pipelines?|refin\w+|coal|uranium|solar|wind|power|utilit(?:y|ies)|electric\w*|water|waste|restaurants?|coffee|food|snacks?|beverages?|drinks?|beer|wine|tobacco|stores|apparel|footwear|furniture|homebuild\w*|homes|housing|REIT|real estate|propert(?:y|ies)|apartments?|offices?|warehouses?|centers|hotels?|resorts?|casinos?|gaming|games|cruises?|travel|airlines?|aircraft|aerospace|defense|space|satellites?|vehicles?|trucks?|cars?|automotive|rail\w*|freight|shipping|vessels?|logistics|transport\w*|medical|devices?|health\w*|hospitals?|diagnostics?|dental|veterinary|animal|equipment|machin\w+|tools|components|industrial|construction|engineering|building|materials|chemicals?|plastics?|packaging|paper|steel|metals?|alumin\w+|copper|gold|silver|lithium|mining|miner|mines?|explor\w+|agricultur\w+|farm\w*|seeds?|fertili[sz]\w+|media|entertainment|advertis\w+|film|television|music|publish\w+|education\w*|schools?|staffing|consult\w+|payments?|diverse|streaming|storage|identity|lending|loans?|credit|mortgages?|asset|assets|invest\w+|wealth|broker\w*|exchanges?|financ\w+|fintech|crypto\w*|bitcoin|telecom\w*|wireless|broadband|communications?|cosmetics|beauty|toys|jewel\w+|consumer|household|security|robot\w*|lasers?|sensors?|optical|imaging|batter(?:y|ies)|hydrogen|nuclear|acquisition|blank check|merger)\b/gi;
/** Leans on the sentence before it, or describes the market and not the company. */
const LEANS = /^\S+(?: \S+)? (?:these|those|such) |^We offer these|\boperates? (?:our|its) [\w ]{3,30} (?:business|segment) under\b|\boperates? in an? [^.]{0,80}\b(?:markets?|landscape|environment|industry),? (?:which is|that is|characterized)/i;
const uneven = (s: string) => s.split("(").length !== s.split(")").length || s.split("\u201c").length !== s.split("\u201d").length;
const tidy = (s: string) => s.replace(/\s*\[[A-Z\d]{1,2}\]|(?<=\w)[*†]+/g, "").replace(/(\w)\(s\)/g, "$1s").replace(/\s*\([^)]*\b(?:the (?:Company|Group|Firm|Bank|Corporation)|we|us|our)\b[^)]*\)/g, "").replace(/\s*\((?=[^)]*(?:[\u201c\u201d"]|collectively|together with|NYSE|Nasdaq|formerly|hereinafter))[^)]*\)/gi, "").replace(/, (?:an? )?[^,]{0,60}\bincorporated (?:in|under)[^,]*(?:, [A-Z]\w+)?,/, "").replace(/,? (?:together|along) with (?:its|our) (?:consolidated |wholly.owned )?subsidiaries(?: and affiliates)?(?:,|(?= (?:is|are) ))/i, "").replace(/^(?:Overview|General|Introduction|Business|Our (?:Company|Business)|Company Overview)[.:\u2014 -]+(?=[A-Z])/, "").replace(/[\u00ae\u2122]/g, "").replace(/^(?:Founded|Established|Formed|Incorporated|Headquartered|Based|Organized|Since|With|Through|As an?)\b[^.]{3,120}?, (?=(?:[A-Z][a-z]+|we|the company) (?:[A-Z][\w.]* ){0,3}(?:is|are|provides?|designs?|develops?|operates?|offers?|manufactures?)\b)/, "").replace(/^(?:we|the company)\b/, (w) => w[0].toUpperCase() + w.slice(1).replace("company", "Company")).replace(/^We believe (?:that )?(?=\S+ (?:\S+ ){0,5}(?:is|are) )/, "").replace(/, (?:which is )?(?:headquartered|based) in [A-Z][\w. ]+(?:, [A-Z][\w. ]+)?,/, "")
  .replace(/^((?:\S+ ){1,8}?)(?:was|were) (?:incorporated|founded|formed|organized|established)\b[^.]{0,140}?,? and (?:currently |today )?(?=(?:is|are|provides?|designs?|develops?|operates?|serves|offers) )/, "$1").replace(/\s+([,.;])/g, "$1").replace(/\s{2,}/g, " ").trim();

/** The sentences to show where the rules below pick a lesser one, by how they start. An empty list shows none. */
const PICK: Record<string, string[]> = {
  SPCX: ["SpaceX designs, manufactures, launches, and operates the world", "We operate the world’s largest and most advanced space-based internet broadband service.", "We operate a highly vertically integrated AI platform spanning"],
  CBRS: ["Cerebras is an artificial intelligence"], BSP: ["We own and operate a diversified portfolio of digital businesses.", "We sell term-based access"], REF: ["Reformation is a premium sustainable womenswear brand"],
  YSWY: ["Yesway is a U.S.-based convenience store operator", "We operate our portfolio primarily under two"], LIME: ["Lime is the largest global shared micromobility business.", "Lime provides convenient"], IMC: ["We are a mineral exploration and development company"], JMKE: [], BBCI: [], AVEX: [], QSPC: [], ANT: ["The Company develops and maintains advanced artificial intelligence"],
};
/** Where the money for dividends comes from, or one contract: true, but not what the company does. */
const DEPENDS = /holding company\b.{0,60}\b(?:depends?|rel(?:y|ies))\b|\bseparate and distinct\b|\bdepends? on (?:the )?(?:cash flows?|dividends)|assuming reinsurer|sole purpose of merging/i;
/** Sentences of a prospectus that are about the offer, the structure or the dangers. */
const OFFER = /history of financial losses|sole managing member|holding company|\bVIE\b|highly speculative|third-party suppliers|\bno mines\b|Series B Units|exploratory activities|step-up|operating losses/i;
/** One or two sentences of the report that say what the company does. */
export function describe(o: Pick<Opening, "text" | "says"> & { form?: string }, name: string, symbol = ""): string | null {
  const self = SELF(namesOf(name, symbol, o.text)), opening = sentences(o.text).map(tidy), offer = !!o.form && !/^(?:10-K|20-F|40-F)/.test(o.form);
  if (offer && PICK[symbol]) return PICK[symbol].flatMap((start) => [...opening, ...o.says.map(tidy)].find((s) => s.startsWith(start)) ?? []).join(" ") || null;
  // Best is a sentence near the top that says what the company is, in words that name a trade.
  const rate = (s: string, place: number) => {
    if (!self.test(s) || DEPENDS.test(s) || (offer && OFFER.test(s)) || LEANS.test(s) || LEGAL.test(s.replace(/have approximately [\d,]+ employees/, "")) || s.length < 45 || s.length > 420 || !/[.!]$/.test(s) || uneven(s)) return -9;
    const is = /^.{0,90}?\b(?:is|are) (?:a|an|the|one of|among|engaged|primarily|principally)\b/i.test(s) && !/^(?:We|The Company) (?:is|are) focused/.test(s), trade = Math.min(3, new Set((s.match(TRADE) ?? []).map((w) => w.toLowerCase())).size), top = /\b(?:leading|largest|leaders?|global)\b/i.test(s) ? 1 : 0;
    // "We offer…" is only about the whole company when it comes early.
    return !trade || (!is && place > 12) ? -9 : trade + (is ? 2.5 : 1.2) + top - place * 0.07 - Math.max(0, s.length - 260) / 60;
  };
  let place = 0;
  const ranked = [...opening.map((s, i) => [rate(s, s.length > 45 ? place++ : place), s, i] as const), ...o.says.map(tidy).map((s, i) => [rate(s, offer ? 3 + i * 0.7 : 14 + i * 3), s, -1] as const)].sort((a, b) => b[0] - a[0])[0];
  if (!ranked || ranked[0] < 1.9) return null;
  const first = ranked[1], next = ranked[2] < 0 ? undefined : opening[ranked[2] + 1];
  return next && first.length < 200 && first.length + next.length < 380 && next.length > 40 && !uneven(next) && !LEGAL.test(next) && /[.]$/.test(next) && /^(?:We|Our|It|Its|The Company|These|Through|With|In addition|[A-Z][\w-]+ (?:is|provides|offers|operates|serves|sells))\b/.test(next) && /\b(?:provide|offer|operate|serve|include|product|service|sell|own|develop|customer|segment|brand|focus)/i.test(next) ? `${first} ${next}` : first;
}

const COUNT = String.raw`(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)? million|\d{1,6})`, WHO = "(?:employees|associates|team members|colleagues|people|persons|teammates|professionals|staff|individuals|crew ?members|partners|workers|employee-partners)";
const PATTERN = new RegExp(`${COUNT}(?: (?:full|part|regular|active|permanent|total|global|worldwide|salaried|dedicated|talented|temporary|equivalent|and|or|time|our|highly|skilled|corporate|direct|persons?|non-union|contract)[- ]?(?:time)?(?:[- ]equivalent)?,?){0,6} ${WHO}\\b|(?:employed|employees (?:was|were|of|totaled|totalled)|number of employees[^.;]{0,60}? (?:was|were)|workforce (?:of|was|totaled|comprised|consisted of)|headcount(?: \\w+){0,2} (?:of|was))(?: (?:approximately|about|over|more than|nearly|some|around|a total of|roughly|totaled)){0,2} ${COUNT}`, "gi");
/** How many people the report says the company employs. `most` in dollars is what each could sensibly sell; only a plain statement such as "we had 28 employees" may go past it. */
export function employees(o: Pick<Opening, "people"> & { form?: string }, sales: number | null = null, most = 2e7): number | null {
  const number = (s: string) => (/million/.test(s) ? parseFloat(s) * 1e6 : Number(s.replaceAll(",", "")));
  const found: [score: number, value: number][] = [];
  o.people.forEach((said, i) => {
    const s = said.replaceAll("\u2011", "-").replace(/ \(20\d\d: ?[\d,]+\)/g, "").replace(/\b(\d{1,3}) (\d{3})(?= (?:full|employees|people|associates))/g, "$1,$2");
    // Someone's career elsewhere.
    if (/\b(?:prior to|previously|served as|previous companies|vice president|his|her)\b/i.test(s)) return;
    // Government job cuts that drug makers mention, a parent or part-owned business, and old figures left in a report.
    if (/\b(?:Executive Order|E\.O\.|HHS|(?:at|across) the FDA|FDA (?:staff|employees|workforce|experienc\w+|lost|laid)|Department of Government|federal (?:agencies|workforce))\b|\bis an? (?:indirect )?wholly.owned subsidiary of|\bown \d[\d.]*% of\b|EU undertakings|net turnover|Air Force|\bmilitary base|brands in \d+ countries, and it has|included [\d,]+ employees of our discontinued|connected approximately|Ares Management had/.test(s)) return;
    const years = (s.match(/\b20[0-3]\d\b/g) ?? []).map(Number);
    if (years.length && Math.max(...years) < new Date().getFullYear() - 2) return;
    // "22,234, 17,113 and 12,587 employees at the end of 2023, 2024 and 2025, respectively": the newest year's.
    const row = /respectively/i.test(s) && !/\b(?:shares|RSUs?|options|granted|units)\b/i.test(s) && s.match(new RegExp(`((?:${COUNT.replace("(", "(?:")}(?:, and |, | and )){1,3}${COUNT.replace("(", "(?:")}) (?:(?!temporary|outsourced|third-party|seafaring|contract)[a-z-]+ ){0,3}(?:employees|people|persons|associates)`, "i"));
    if (row) {
      const counts = row[1].split(/, and |, | and /).map(number);
      if (years.length === counts.length && counts.every((v) => v > 0) && !/includ|\b(?:business|segment|corporate|division) (?:had|have|employed)/i.test(s.slice(0, row.index))) { found.push([6.9 - i * 0.12, counts[years.indexOf(Math.max(...years))]]); return; }
    }
    for (const m of s.matchAll(PATTERN)) {
      const at = m.index + (m[1] ? 0 : m[0].length - m[2].length), ahead = s.slice(0, at), after = s.slice(at + (m[1] ?? m[2]).length), close = `${ahead.slice(-70)}${s.slice(at, at + m[0].length + 40)}`;
      // "65,900 and 69,700 employees, respectively": this year's comes first. "900 full-time and 100 part-time employees": both count.
      const pair = m[1] && ahead.match(new RegExp(`${COUNT} and $`)), kinds = ahead.match(new RegExp(`${COUNT} (?:regular |active |permanent )?full[- ]time(?: (?:employees|associates|team members))?,? and (?:approximately |about )?$`)) ?? null;
      // "3,600 in the United States and an additional 1,300 abroad": both count.
      const abroad = after.match(new RegExp(`^[A-Za-z\\s-]{0,60}? in the (?:United States|U\\.S\\.),? and (?:an additional |approximately |about )*${COUNT}(?: [\\w-]+){0,3}? (?:in|outside|internationally)\\b`));
      const raw = pair && /respectively/i.test(s) ? pair[1] : m[1] ?? m[2], v = number(raw) + (abroad ? number(abroad[1]) : 0) + (kinds && /^ (?:regular |seasonal and )?(?:part[- ]time|temporary)/.test(after) ? number(kinds[1]) : 0);
      if (!v || v > 2.5e6 || (v >= 1900 && v <= 2100 && !raw.includes(",")) || /[$%\u20ac\u00a3]\s?$/.test(ahead) || /^\s?%/.test(after)) continue;
      if (/\b(?:layoffs?|laid off|reductions?|reduce[sd]?|terminat\w+|hired|new hires|trained|participat\w+|surveyed|shares|options|beneficial|patients|subscribers|retirees|less than|fewer than|or fewer|threshold|at least|per \d+|customers with|companies with|undertakings?|up to|training|age|clients|users|using|recogni[sz]ed|adds?|added|subsidiaries, \d+|joint ventures)\b/i.test(close) && !/\b(?:we|company|group|corporation|inc\.?) (?:currently )?(?:had|have|has|employ(?:ed|s)?) (?:approximately |about |over |more than )?$/i.test(ahead)) continue;
      // One team, someone else's people, or a count of who did something.
      if (/\b(?:screening|development|support|R&D|research|technical|sales|design|engineering|service|marketing|content|markets) (?:team|department|staff|personnel)\b(?!.*\b(?:our|(?:we|company) (?:had|have|employ))\b)|\b(?:access to|placed|manager|advis[eo]r|oaktree)\b(?!.*\b(?:we|company) (?:had|have|employ))/i.test(ahead.slice(-80))) continue;
      if (/^[^.;]{0,45}\b(?:complet\w+|receiv\w+|volunteer\w*|attend\w+|to engage in)\b|^(?![^.;]*\bof wh)[^.;]{0,60}\bengaged primarily in (?:research|sales)|^[^.;]{0,20}\bor \d+% of (?:its|our) total/i.test(after)) continue;
      // "120,000 people" may be patients or customers.
      if (/\b(?:people|persons|individuals|partners)\b/i.test(m[0]) && !/\b(?:employ\w*|workforce(?! development)|headcount|staff|team)\b/i.test(`${ahead.slice(-90)}${after.slice(0, 40)}`)) continue;
      const score = (/\b(?:had|have|has|employed|employ|employs|total|totaled|consisted|comprised|consists|includes?|workforce|headcount|with|number of employees|our (?:more than|approximately|over|nearly))\b/i.test(ahead.slice(-90)) ? 3 : 0)
        + (/\b(?:as of|at|on|in) (?:the end|year.end|january|february|march|april|may|june|july|august|september|october|november|december|fiscal|\d)/i.test(s) ? 3 : 0) + (/\b(?:we|our|company|group|corporation|inc\.?|subsidiaries|worldwide|globally|total)\b/i.test(s) ? 1 : 0)
        - (/\b(?:in (?:the )?(?:U\.S|United States|Europe|Asia|China|India|North America)|represented|covered|union|of (?:whom|which|these)|including|women|part.time|seasonal|research|sales|segment)\b/i.test(kinds ? "" : ahead.slice(-60)) ? 3 : 0)
        - (/^[^.;,]*\b(?:covered by|represented by|members of|union)/i.test(after) ? 3 : 0) + (s.length < 45 && v >= 500 ? 3 : 0) - i * 0.12;
      if (score >= (o.form === "20-F" ? 6 : 3) && !/franchis/i.test(close) && !(sales && ((sales / v < 5000 && v > 300) || (sales / v > most && (o.form === "20-F" || !(score > 6.5 && /\b(?:we|company|inc\.?|corporation|trust)\W(?:currently )?(?:had|have|employ(?:ed|s)?|workforce \w+(?: of)?) (?:approximately |a total of |over )?$/i.test(ahead))))))) found.push([score - (years.length ? Math.max(0, new Date().getFullYear() - 1 - Math.max(...years)) * 0.8 : 0), v]);
    }
  });
  if (!found.length) {
    // Only a heading: "29,187 EMPLOYEES".
    const bare = o.people.map((p) => p.trim().match(/^(\d[\d,]{2,}) employees\.?$/i)?.[1]).find(Boolean), v = bare ? number(bare) : 0;
    return v && sales && sales / v > 20000 && sales / v < 3e6 ? v : null;
  }
  // The clearest sentence, unless another gives a far bigger number: the first was then about one part of the company.
  const best = found.reduce((a, b) => (b[0] > a[0] ? b : a)), biggest = Math.max(...found.map((f) => f[1]));
  return biggest > best[1] * 1.5 ? biggest : best[1];
}

/** Everything saved of a company's report, to see how it writes its own name. */
export function wordsIn(cik: number): string {
  const file = `${DIR}/${cik}.json.gz`;
  if (!existsSync(file)) return "";
  const o = JSON.parse(gz(file)) as Opening;
  return [o.text, ...o.says, ...o.people].join("\n");
}
/** What was saved of the company's report, picked down to what the page shows. `sales` in dollars, to leave out a head count that can't be right. */
export function aboutOf(cik: number, name: string, symbol: string, sales: number | null): About | undefined {
  const file = `${DIR}/${cik}.json.gz`;
  if (!existsSync(file)) return;
  const o = JSON.parse(gz(file)) as Opening, text = describe(o, companyName(symbol, name), symbol) ?? undefined;
  const count = employees(o, sales, o.form === "20-F" ? 4e6 : 2e7), staff = count && (sales || count < 20000) ? count : undefined;
  return text || staff ? { ...(text && { text }), ...(staff && { staff }), form: o.form, filed: o.filed, accn: o.accn } : undefined;
}

async function fetchOpenings() {
  const contact = process.env.SEC_CONTACT;
  if (!contact) throw new Error("Set SEC_CONTACT in .env (see .env.example)");
  mkdirSync(DIR, { recursive: true });
  let next = 0;
  /** Reads a page until the part wanted is complete, as many run to tens of megabytes. */
  const read = async (url: string, whole: boolean): Promise<string | null> => {
    for (let attempt = 1; ; attempt++) {
      const at = Math.max(Date.now(), next);
      next = at + Number(process.env.SEC_GAP || 160);
      await new Promise((r) => setTimeout(r, at - Date.now()));
      try {
        const res = await fetch(url, { headers: { "User-Agent": `Deep Screener ${contact}` }, signal: AbortSignal.timeout(120000) });
        if (res.status === 404) return null;
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        const decoder = new TextDecoder(), reader = res.body.getReader();
        let html = "", checked = 0;
        for (let r = await reader.read(); !r.done; r = await reader.read()) {
          html += decoder.decode(r.value, { stream: true });
          if ((whole || html.length - checked < 1.5e6) && html.length < 1.6e7) continue;
          checked = html.length;
          const part = businessPart(wordsOf(body(html)));
          if (html.length >= 1.6e7 || (part && /^\s*item\s*(?:1a|2|5)\b/im.test(part.slice(3000)))) { await reader.cancel(); break; }
        }
        html += decoder.decode();
        return html;
      } catch (e) {
        if (attempt === 4) throw new Error(`${url}: ${(e as Error).message}`);
        await new Promise((r) => setTimeout(r, attempt * 8000));
      }
    }
  };
  const body = (html: string) => html.replace(/<ix:header>[\s\S]*?<\/ix:header>/i, " ");
  const only = process.argv.slice(2).filter((a) => /^[A-Z.-]+$/.test(a));
  const queue = (JSON.parse(readFileSync(`${RAW}/universe.json`, "utf8")) as { cik: number; symbol: string; name: string }[]).filter((c) => (!only.length || only.includes(c.symbol)) && existsSync(`${RAW}/submissions/${c.cik}.json.gz`)), failed: string[] = [];
  let done = 0, none = 0;
  const work = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const r = JSON.parse(gz(`${RAW}/submissions/${c.cik}.json.gz`)).filings.recent, yearly = r.form.findIndex((f: string) => /^(10-K|20-F)$/.test(f)), i = yearly < 0 ? r.form.findIndex((f: string) => /^(424B[14]|S-1|F-1|S-4|F-4)(\/A)?$/.test(f)) : yearly, file = `${DIR}/${c.cik}.json.gz`;
      if (i < 0 || (existsSync(file) && (JSON.parse(gz(file)) as Opening).accn === r.accessionNumber[i])) continue;
      try {
        const html = await read(`${folderOf(filerOf(r, i, c.cik), r.accessionNumber[i])}/${r.primaryDocument[i]}`, r.form[i] === "20-F");
        const kept = html ? openingOf(wordsOf(body(html)), companyName(c.symbol, c.name), c.symbol, !/^(10-K|20-F)$/.test(r.form[i])) : { text: "", people: [], says: [] };
        if (!kept.text) none++;
        writeFileSync(`${file}.tmp`, gzipSync(JSON.stringify({ accn: r.accessionNumber[i], form: r.form[i], filed: r.filingDate[i], ...kept } satisfies Opening)));
        renameSync(`${file}.tmp`, file);
      } catch (e) { failed.push(`${c.symbol}: ${(e as Error).message}`); }
      if (++done % 250 === 0) console.log(`${done} read (${none} without the part), ${queue.length} to go`);
    }
  };
  await Promise.all(Array.from({ length: 5 }, work));
  console.log(`Done: ${done} read, ${none} without the part${failed.length ? `\nProblems (${failed.length}):\n${failed.join("\n")}` : ""}`);
}

if (process.argv[1]?.endsWith("pipeline/about.ts") && process.argv.includes("--fetch")) await fetchOpenings();
