import assert from "node:assert/strict";
import test from "node:test";
import { filedLately, readDay, stillGood } from "../pipeline/changed.ts";

const now = Date.parse("2026-12-28T06:00:00Z"), DAY = 864e5;
const line = (cik: number, form: string, date: string) => `${cik}|Some Co|${form}|${date}|edgar/data/${cik}/x.txt`;

test("the newest report counts, insider forms don't", () => {
  const out = new Map<number, string>();
  readDay(["CIK|Company Name|Form Type|Date Filed|File Name", "-----", line(1, "10-Q", "20261105"), line(2, "4", "20261105"), line(1, "8-K", "20261103")].join("\n"), out);
  assert.deepEqual([...out], [[1, "2026-11-05"]]);
});

test("a saved copy stays until the company files again", () => {
  const saved = Date.parse("2026-12-20T12:00:00Z");
  assert.equal(stillGood(saved, undefined, now), true);
  assert.equal(stillGood(saved, "2026-12-10", now), true);
  assert.equal(stillGood(saved, "2026-12-20", now), false); // later the same day, perhaps
  assert.equal(stillGood(saved, "2026-12-22", now), false);
  assert.equal(stillGood(now - 60 * DAY, undefined, now), false); // the lists don't reach back that far
});

test("reads only the days the SEC lists, and stops when they are missing", async () => {
  const days = Array.from({ length: 30 }, (_, i) => new Date(now - (i + 1) * DAY).toISOString().slice(0, 10).replaceAll("-", ""));
  const get = (list: string[]) => async (url: string) => url.endsWith("index.json") ? JSON.stringify({ directory: { item: list.map((d) => ({ name: `master.${d}.idx` })) } }) : line(7, "10-K", /master\.(\d+)/.exec(url)![1]);
  assert.equal((await filedLately(get(days), now)).get(7), "2026-12-27");
  await assert.rejects(filedLately(get(days.slice(0, 3)), now));
});
