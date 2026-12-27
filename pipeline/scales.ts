// Now and then a whole report is filed a thousand times too big or too small. It shows, because each
// report repeats earlier periods that other reports give at the right size.
import type { Fact, Facts } from "./statements.ts";

const REPORT = /^(10-K|10-Q|20-F|40-F|6-K)/;

/** Puts such reports back in step with the company's other ones. Returns how many were changed. */
export function fixScales(spaces: (Facts | undefined)[]): number {
  const byReport = new Map<string, { filed: string; facts: { key: string; fact: Fact }[] }>();
  for (const [n, space] of spaces.entries()) for (const [tag, { units }] of Object.entries(space ?? {})) for (const [unit, list] of Object.entries(units)) {
    if (!/^[A-Z]{3}$/.test(unit)) continue; // money only, not shares or per-share figures
    for (const fact of list) {
      if (!fact.val || !REPORT.test(fact.form)) continue;
      let r = byReport.get(fact.accn);
      if (!r) byReport.set(fact.accn, r = { filed: fact.filed, facts: [] });
      r.facts.push({ key: `${n}|${tag}|${unit}|${fact.start ?? ""}|${fact.end}`, fact });
    }
  }
  const known = new Map<string, number>(), scale = new Map<string, number>(), count = new Map<number, number>();
  for (const [accn, r] of [...byReport].sort((a, b) => (a[1].filed < b[1].filed ? -1 : 1))) {
    let up = 0, down = 0, same = 0;
    for (const { key, fact } of r.facts) {
      const ratio = fact.val / (known.get(key) ?? NaN);
      if (Math.abs(ratio / 1000 - 1) < 0.002) up++;
      else if (Math.abs(ratio * 1000 - 1) < 0.002) down++;
      else if (Math.abs(ratio - 1) < 0.3) same++;
    }
    const by = up >= 5 && up > same + down ? 1000 : down >= 5 && down > same + up ? 0.001 : 1;
    scale.set(accn, by); count.set(by, (count.get(by) ?? 0) + 1);
    for (const { key, fact } of r.facts) known.set(key, fact.val / by);
  }
  if (count.size < 2) return 0;
  const [usual, most] = [...count].sort((a, b) => b[1] - a[1])[0];
  // Many odd ones out means it isn't clear which size is right. Leave everything as filed.
  if (scale.size - most > Math.max(1, scale.size / 4)) return 0;
  let changed = 0;
  for (const [accn, by] of scale) if (by !== usual) {
    changed++;
    for (const { fact } of byReport.get(accn)!.facts) fact.val *= usual / by;
  }
  return changed;
}
