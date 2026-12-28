// Reads the figures straight out of one SEC report (its XBRL "instance" file), in the same
// shape as the SEC's combined company file. Used when that file is missing a recent report.
import { OWN_CAPEX_TAG, OWN_DEBT_TAG } from "./ownlabels.ts";
import { CLASS_TAGS } from "./classes.ts";
import type { Fact, Facts } from "./statements.ts";

export type Report = { accn: string; form: string; filed: string };
export type ClassShares = { member: string; end: string; val: number };
export type ClassFact = Fact & { tag: string; member: string };

/** `name`: the company's name, to tell its own figures from its partnership's where one report covers both.
 *  `own`: lines it has its own names for, by the label to file their total under. */
export function parseInstance(xml: string, report: Report, name = "", own: Record<string, string[]> = {}, symbol = ""): { facts: Record<string, Facts>; classShares: ClassShares[]; classFacts: ClassFact[] } {
  const contexts = new Map<string, { start?: string; end: string; members: string[]; byEntity: boolean }>();
  for (const [, id, body] of xml.matchAll(/<(?:xbrli:)?context\s[^>]*?id="([^"]+)"[^>]*>([\s\S]*?)<\/(?:xbrli:)?context>/g)) {
    const get = (tag: string) => new RegExp(`<(?:xbrli:)?${tag}>\\s*(\\d{4}-\\d{2}-\\d{2})`).exec(body)?.[1];
    const end = get("instant") ?? get("endDate");
    // Anything with a "member" is a breakdown (a segment, a subsidiary), not the company total.
    const members = [...body.matchAll(/<xbrldi:(?:explicit|typed)Member[^>]*>([^<]*)/g)].map((m) => m[1].trim());
    if (end) contexts.set(id, { start: get("startDate"), end, members, byEntity: /dimension="[^"]*LegalEntity/.test(body) });
  }
  const units = new Map<string, string>();
  for (const [, id, body] of xml.matchAll(/<(?:xbrli:)?unit\s[^>]*?id="([^"]+)"[^>]*>([\s\S]*?)<\/(?:xbrli:)?unit>/g)) {
    const parts = [...body.matchAll(/<(?:xbrli:)?measure>\s*(?:\w+:)?([\w-]+)\s*</g)].map((m) => m[1]);
    units.set(id, parts.join("/"));
  }
  // A breakdown by legal entity (a utility group and its subsidiaries in one report) is not a share class.
  const facts: Record<string, Facts> = { "us-gaap": {}, dei: {} }, bare = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, ""), itself = [name, symbol].filter(Boolean).map((n) => `${bare(n)}member`); // Cinemark goes by "CNK"
  const classShares: ClassShares[] = [], classFacts: ClassFact[] = [];
  for (const [, space, tag, attrs, text] of xml.matchAll(/<(us-gaap|dei):(\w+)\s([^>]*?)>\s*(-?[\d.]+(?:[eE][+-]?\d+)?)\s*<\//g)) {
    const context = contexts.get(/contextRef="([^"]+)"/.exec(attrs)?.[1] ?? "");
    const unit = units.get(/unitRef="([^"]+)"/.exec(attrs)?.[1] ?? "");
    if (!context || !unit) continue;
    const { start, end, members } = context, val = Number(text);
    if (members.length && !(name && context.byEntity && members.length === 1 && itself.includes(bare(members[0].split(":").pop()!)))) {
      if (context.byEntity) continue;
      if (tag === "EntityCommonStockSharesOutstanding" && members.length === 1) classShares.push({ member: members[0], end, val });
      if (CLASS_TAGS.has(tag) && members.length === 1) classFacts.push({ tag, member: members[0], start, end, val, accn: report.accn, fy: null, fp: null, form: report.form, filed: report.filed });
      continue;
    }
    const fact: Fact = { end, val, accn: report.accn, fy: null, fp: null, form: report.form, filed: report.filed };
    if (start) fact.start = start;
    ((facts[space][tag] ??= { units: {} }).units[unit] ??= []).push(fact);
  }
  // A period counts only when every line is there: part of the total would be worse than none.
  for (const [label, names] of Object.entries(own)) {
    const periods = new Map<string, { start?: string; end: string; unit: string; parts: Map<string, number> }>();
    for (const [, tag, attrs, text] of xml.matchAll(/<\w[\w-]*:(\w+)\s([^>]*?)>\s*(-?[\d.]+(?:[eE][+-]?\d+)?)\s*<\//g)) {
      if (!names.some((n) => n.includes(tag))) continue;
      const context = contexts.get(/contextRef="([^"]+)"/.exec(attrs)?.[1] ?? ""), unit = units.get(/unitRef="([^"]+)"/.exec(attrs)?.[1] ?? "");
      // "Operating segments" only says that amounts between the parts are still in there.
      const members = (context?.members ?? []).filter((m) => m !== "us-gaap:OperatingSegmentsMember");
      // Debt is what is owed on a day; the others are counted over a period.
      if (!context || !unit || members.length > 1 || !context.start !== (label === OWN_DEBT_TAG)) continue;
      const called = members.length ? `${tag}@${members[0].split(":").pop()}` : tag, part = names.find((n) => n.split("|").includes(called));
      if (!part) continue;
      const key = `${context.start} ${context.end} ${unit}`, p = periods.get(key) ?? { start: context.start, end: context.end, unit, parts: new Map() };
      p.parts.set(part, Number(text)); periods.set(key, p);
    }
    for (const { start, end, unit, parts } of periods.values()) if (parts.size === names.length) {
      const sum = [...parts.values()].reduce((a, b) => a + b, 0), val = label === OWN_CAPEX_TAG ? Math.abs(sum) : sum; // some write money spent with a minus sign
      ((facts["us-gaap"][label] ??= { units: {} }).units[unit] ??= []).push({ ...(start && { start }), end, val, accn: report.accn, fy: null, fp: null, form: report.form, filed: report.filed });
    }
  }
  return { facts, classShares, classFacts };
}

/** True when the latest report splits its share count by class, which the SEC's combined file leaves out. */
export function needsClassShares(facts: Record<string, Facts>): boolean {
  const ends = (list: Fact[] | undefined) => (list ?? []).map((f) => f.end).sort().at(-1) ?? "";
  const cover = ends(facts.dei?.EntityCommonStockSharesOutstanding?.units.shares), latest = ends(facts["us-gaap"]?.Assets?.units.USD);
  return !!latest && (!cover || Date.parse(latest) - Date.parse(cover) > 45 * 86400e3);
}

// One share of the class we price can be worth a different number of another class's shares.
const WORTH: Record<string, Record<string, number>> = { "BRK-B": { ClassA: 1500, ClassB: 1 }, "BH-A": { ClassA: 1, ClassB: 0.2 }, AENT: { ClassA: 1 }, DKNG: { ClassA: 1 }, XXI: { ClassA: 1 } }; // DraftKings' and Twenty One's class B only vote. Alliance's class E is held back until price targets are met
/** Every class added up, in shares of the class we price. */
export function sumClasses(symbol: string, list: ClassShares[]): number | null {
  // Zai Lab also counts its US receipts, but those stand for ordinary shares that are in the count already.
  const receipt = (c: ClassShares) => /adrmember|depositaryshare|depositaryreceipt/i.test(c.member);
  if (list.some((c) => !receipt(c))) list = list.filter((c) => !receipt(c));
  const newest = list.map((c) => c.end).sort().at(-1), seen = new Map<string, number>();
  for (const c of list) if (c.end === newest && c.val > 0 && !/preferred|warrant|unit|note|debt|subsidiar|generalpartner|parentcompany/i.test(c.member)) seen.set(c.member, c.val);
  const worth = (member: string) => (WORTH[symbol] ? Object.entries(WORTH[symbol]).find(([k]) => member.includes(k))?.[1] ?? 0 : 1);
  // Some list the total beside its parts. Then the total is the answer, not one more class.
  const all = [...new Map(list.filter((c) => c.end === newest && c.val > 0).map((c) => [c.member, c.val])).values()], sum = all.reduce((a, b) => a + b, 0), whole = all.find((n) => Math.abs(2 * n / sum - 1) < 0.001);
  if (all.length > 2 && whole !== undefined && !WORTH[symbol]) return whole;
  const total = [...seen].reduce((s, [member, n]) => s + n * worth(member), 0);
  return total > 0 ? total : null;
}

export function mergeFacts(into: Record<string, Facts>, more: Record<string, Facts>) {
  for (const [space, tags] of Object.entries(more)) {
    const target = (into[space] ??= {});
    for (const [tag, { units }] of Object.entries(tags)) {
      const t = (target[tag] ??= { units: {} });
      for (const [unit, list] of Object.entries(units)) t.units[unit] = [...(t.units[unit] ?? []), ...list];
    }
  }
}
