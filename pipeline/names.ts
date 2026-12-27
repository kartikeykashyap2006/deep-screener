// SEC names are often in capitals ("NVIDIA CORP"). Make them readable.
const KEEP = new Set(["IBM", "AT&T", "CVS", "CSX", "CME", "CBRE", "CDW", "UBS", "HCA", "AES", "NRG", "PPL", "MSCI", "KKR", "EQT", "PNC", "PPG", "TJX", "MGM", "IQVIA", "NVR", "DTE", "CMS", "WEC", "RTX", "KLA", "GE", "HP", "EOG", "S&P", "US", "U.S.", "USA", "II", "III", "IDEXX", "ASML", "AMETEK", "NVIDIA", "AECOM", "CF", "BNY", "STERIS", "SBA", "SLM", "SLB", "TKO", "VICI", "EPAM", "DTE", "LPL", "LKQ", "L3HARRIS", "NXP", "ON", "TE", "LLC", "LP", "N.V.", "NV", "PLC", "FMC", "MSC"]);
const WORDS: Record<string, string> = { CORP: "Corp", CO: "Co", INC: "Inc", LTD: "Ltd", AND: "and", OF: "of", THE: "The", DE: "", JPMORGAN: "JPMorgan", MCDONALDS: "McDonald's", NEXTERA: "NextEra", UNITEDHEALTH: "UnitedHealth", PEPSICO: "PepsiCo", LOWES: "Lowe's" };

export function tidyName(name: string): string {
  const clean = name.replace(/\s*\/\s*[A-Z]{2,3}\s*\/?\s*$/i, "").replace(/\/$/, "").replace(/\s+/g, " ").trim();
  const letters = clean.replace(/[^a-z]/gi, ""), capitals = letters.replace(/[a-z]/g, "");
  if (capitals.length / letters.length < 0.6) return clean;
  return clean.split(" ").map((w) => {
    const bare = w.replace(/,$/, ""), comma = w.endsWith(",") ? "," : "";
    if (KEEP.has(bare)) return w;
    if (bare in WORDS) return WORDS[bare] + comma;
    if (bare !== bare.toUpperCase()) return w;
    if (/^[^AEIOUY]{2,4}$/.test(bare) && !/[.&]/.test(bare)) return w;
    if (/\d|&/.test(bare) && bare.length < 5) return w;
    return bare.toLowerCase().replace(/(^|[-'’.&/(])([a-z])/g, (m, p, c, at) => p === "'" || p === "’" ? (bare.length - at > 3 ? p + c.toUpperCase() : m) : p + c.toUpperCase()) + comma;
  }).filter(Boolean).join(" ");
}
