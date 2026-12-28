import assert from "node:assert/strict";
import { test } from "node:test";
import { countsFrom, issuedSince, settle } from "../pipeline/counts.ts";

const today = "2026-12-24", none = { splits: [], today };
test("the exchange's list gives a count per share, without bonds and preferred shares", () => {
  assert.deepEqual(countsFrom([{ symbol: "BRK/B", name: "Berkshire Hathaway Inc.", lastsale: "$500.00", marketCap: "1000000.00" }, { symbol: "X", name: "X 5% Notes due 2066", lastsale: "$25", marketCap: "100" }, { symbol: "Y", lastsale: "$0", marketCap: "9" }]), { "BRK-B": 2000 });
});
test("shares issued since the last report are noticed", () => {
  const f = (rows: [string, string, string?][]) => ({ form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), items: rows.map((r) => r[2] ?? "") });
  assert.equal(issuedSince(f([["8-K", "2026-12-01", "1.01,2.01,3.02"], ["10-Q", "2026-11-03"]])), "merger");
  assert.equal(issuedSince(f([["10-Q", "2026-11-05"], ["8-K", "2026-11-02", "2.01"]])), "merger");
  assert.equal(issuedSince(f([["424B5", "2026-11-23"], ["10-Q", "2026-10-29"]])), "offering");
  assert.equal(issuedSince(f([["8-K", "2026-12-01", "7.01"], ["10-Q", "2026-11-03"], ["8-K", "2026-06-01", "2.01"]])), null);
});
test("our own count stays without a known reason to change it", () => {
  assert.equal(settle({ shares: 1250 }, 2540, none).shares, 1250);
  assert.equal(settle({ shares: 1250 }, 2540, { ...none, issued: "offering" }).shares, 1250);
  assert.equal(settle({ shares: 1000, ratio: null }, 2540, none).shares, 1000);
  assert.equal(settle({ shares: 990 }, 662, { ...none, issued: "merger" }).shares, 990);
  assert.equal(settle({ shares: 297, ratio: 1 }, 603, none).shares, 297);
});
test("a merger or an offering takes the exchange's count", () => {
  assert.deepEqual(settle({ shares: 332 }, 614, { ...none, issued: "merger" }), { shares: 614, reason: "merger" });
  assert.deepEqual(settle({ shares: 85 }, 99, { ...none, issued: "offering" }), { shares: 99, reason: "offering" });
  assert.equal(settle({ shares: 198, ratio: 1 }, 262, { ...none, oneClass: true }).shares, 262);
});
test("a changed depositary ratio: missed, counted twice, or an older story", () => {
  // Novonix went from 4 to 40 shares each in August 2026.
  assert.deepEqual(settle({ shares: 840, ratio: 4 }, 24.9, { splits: [{ date: "2026-08-27", ratio: 0.1 }], today }), { shares: 840, ratio: 40, reason: "ratio" });
  // Sabesp split its ordinary shares and its receipts five for one on the same day.
  assert.equal(settle({ shares: 3418, ratio: 0.2 }, 3524, { splits: [{ date: "2026-05-07", ratio: 5 }], cover: 700, today }).ratio, 1);
  // Here the consolidation is in our count already, and the exchange is late.
  assert.equal(settle({ shares: 7.8, ratio: 1 }, 158, { splits: [{ date: "2026-05-07", ratio: 0.05 }], cover: 157, today }).ratio, 1);
  assert.equal(settle({ shares: 840, ratio: 4 }, 24.9, { splits: [{ date: "2022-08-27", ratio: 0.1 }], today }).ratio, 4);
  // EHang's cover lists the receipts next to the shares they stand for.
  assert.deepEqual(settle({ shares: 300.5, ratio: 2 }, 75.8, { ...none, cover: 150.2 }), { shares: 150.2, ratio: 2, reason: "cover" });
});
