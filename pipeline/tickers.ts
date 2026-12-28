// Picks the common share out of everything a company has listed: preferred shares, warrants, units and notes.
const EXTRA = /-(P[A-Z]?|W[A-Z]?|WT|U|UN|R|RT)$/;
const CLASSES = new Set(["GOOGL"]); // looks like a preferred share, is not
// Bonds and exchange-traded notes listed under a plain ticker, with no share behind them.
const NOTES = new Set("BIPH BIPI BIPJ ATHS TVE TVC NRUC TCPA GLDI ENO EAI EMP ELC IPB KTN KTH JBK GJH PYT GJO GJP GJR GJS GJT CTGG ATMP AMUB GPJA ENJ MHLA MHNC BNH BNJ".split(" "));
// Banks and subsidiaries whose every listing is such a note, found by one of them.
const ISSUERS = ["ATMP", "AMUB", "GLDI", "CTGG"];

/** The ticker to show, or null when only preferred shares or notes are listed (often a subsidiary of a listed parent). */
export function mainTicker(symbols: string[]): string | null {
  const all = new Set(symbols);
  if (ISSUERS.some((s) => all.has(s))) return null;
  // Nasdaq adds a fifth letter instead of a dash: TAVI has units TAVIU and rights TAVIR.
  const isExtra = (s: string) => /[WURPONMLZ]$/.test(s) && s.length >= 5 && !EXTRA.test(s) && !CLASSES.has(s) && all.has(s.slice(0, -1));
  const siblings = (s: string) => !CLASSES.has(s) && /^[A-Z]{4}[LMNOP]$/.test(s) && symbols.filter((o) => o.slice(0, 4) === s.slice(0, 4) && /^[A-Z]{4}[LMNOP]$/.test(o)).length > 1;
  // A dash can also be a share class, as in BRK-B.
  const common = symbols.filter((s) => !EXTRA.test(s) && !NOTES.has(s) && !isExtra(s) && !siblings(s));
  if (common.length) return common[0];
  // A new blank-check company may have only its units listed so far.
  const units = symbols.filter((s) => /(-U|-UN|U)$/.test(s) && !/-P/.test(s));
  return units[0] ?? null;
}
