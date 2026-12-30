import type { Value } from "../../shared/types.ts";

export const NONE = "–";
export function short(v: Value | undefined, prefix = "", digits = 2): string {
  if (v == null || !Number.isFinite(v)) return NONE;
  const a = Math.abs(v), sign = v < 0 ? "-" : "";
  const [n, unit] = a >= 1e12 ? [a / 1e12, "T"] : a >= 1e9 ? [a / 1e9, "B"] : a >= 1e6 ? [a / 1e6, "M"] : a >= 1e3 ? [a / 1e3, "K"] : [a, ""];
  return `${sign}${prefix}${n.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: unit ? digits : 0 })}${unit}`;
}
/** Rounded to nothing: "-0.00" or "+0.0%" would look like a mistake. */
const nil = (text: string) => !/[1-9]/.test(text);
export const fixed = (v: Value | undefined, digits = 2) => {
  if (v == null || !Number.isFinite(v)) return NONE;
  const text = v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return nil(text) ? text.replace("-", "") : text;
};
export const percent = (v: Value | undefined, digits = 2, plus = false) => {
  if (v == null || !Number.isFinite(v)) return NONE;
  const text = fixed(v * 100, digits);
  return `${plus && v > 0 && !nil(text) ? "+" : ""}${text}%`;
};
/** A rise or fall beside a chart: whole per cents, and decimals only for steps smaller than that. */
export const step = (v: number) => percent(v, [0, 1].find((d) => Math.abs(v * 100 - Number((v * 100).toFixed(d))) < 1e-6) ?? 2, true);
/** A share of a whole. A small one says so instead of "0.0%", which reads as none. */
export const portion = (v: Value | undefined) => (v != null && v > 0 && v < 0.0005 ? "<0.1%" : percent(v, 1));
export const date = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
export const growth = (now: Value | undefined, before: Value | undefined): Value => (now == null || before == null || before <= 0 ? null : now / before - 1);
const timeIn = (timeZone?: string) => (time: number) => new Date(time).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone });
/** When a price is from. The last close belongs to a day in New York, which may already be the next one here. */
export function priceTime(time: number, stale: boolean, zone?: string): string {
  const there = timeIn("America/New_York")(time), here = timeIn(zone)(time);
  return there === here ? `${here} New York time` : !stale ? `${here} your time` : `${there} in New York (${here.replace(/^.*, /, "")} your time)`;
}
/** A fund isn't a person, and nor is every owner of over 10%. */
export const buyers = (people: number, large: number) => [people && (people === 1 ? "1 person" : `${people} people`), large && (large === 1 ? "1 fund or large owner" : `${large} funds or large owners`)].filter(Boolean).join(" and ");
