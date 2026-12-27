import type { Value } from "../../shared/types.ts";

export const NONE = "–";
export function short(v: Value | undefined, prefix = "", digits = 2): string {
  if (v == null || !Number.isFinite(v)) return NONE;
  const a = Math.abs(v), sign = v < 0 ? "-" : "";
  const [n, unit] = a >= 1e12 ? [a / 1e12, "T"] : a >= 1e9 ? [a / 1e9, "B"] : a >= 1e6 ? [a / 1e6, "M"] : a >= 1e3 ? [a / 1e3, "K"] : [a, ""];
  return `${sign}${prefix}${n.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: unit ? digits : 0 })}${unit}`;
}
export const fixed = (v: Value | undefined, digits = 2) => (v == null || !Number.isFinite(v) ? NONE : v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }));
export const percent = (v: Value | undefined, digits = 2, plus = false) => (v == null || !Number.isFinite(v) ? NONE : `${plus && v > 0 ? "+" : ""}${fixed(v * 100, digits)}%`);
export const date = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
export const growth = (now: Value | undefined, before: Value | undefined): Value => (now == null || before == null || before <= 0 ? null : now / before - 1);
