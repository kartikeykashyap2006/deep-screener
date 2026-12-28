/** What a price of `multiple` times this year's cash is worth per dollar of cash, when cash grows at `growth`, is sold after `years` at `exit` times, and the buyer wants `wanted` a year. */
export function worthOf(growth: number, wanted: number, exit: number, years: number): number {
  let cash = 1, sum = 0;
  for (let y = 1; y <= years; y++) { cash *= 1 + growth; sum += cash / (1 + wanted) ** y; }
  return sum + (exit * cash) / (1 + wanted) ** years;
}
/** The growth a year that makes today's price earn the wanted return. Null when it would take more than doubling, or less than halving, every year. */
export function neededGrowth(multiple: number, wanted: number, exit: number, years: number): number | null {
  let low = -0.5, high = 1;
  if (!(multiple > 0) || worthOf(low, wanted, exit, years) > multiple || worthOf(high, wanted, exit, years) < multiple) return null;
  for (let i = 0; i < 60; i++) { const mid = (low + high) / 2; if (worthOf(mid, wanted, exit, years) < multiple) low = mid; else high = mid; }
  return (low + high) / 2;
}
