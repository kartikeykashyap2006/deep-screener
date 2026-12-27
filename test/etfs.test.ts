import assert from "node:assert/strict";
import { test } from "node:test";
import { categoryOf, companyKey, issuerOf, matchKey, plainFundName, type Mix } from "../pipeline/etf-classify.ts";
import { matcher, mixOf, readPrices, rowsOf, typeOf } from "../pipeline/etf-build.ts";
import { parseReport } from "../pipeline/etf-nport.ts";
import { lookThrough, overlap } from "../web/src/etf/look.ts";
import { pick, readView, START, viewUrl } from "../web/src/etf/filter.ts";

const XML = `<edgarSubmission><headerData><seriesClassInfo><seriesId>S000000001</seriesId><classId>C000000001</classId><classId>C000000002</classId></seriesClassInfo></headerData><formData>
<genInfo><regName>A TRUST</regName><seriesName>A &amp; B Fund</seriesName><seriesId>S000000001</seriesId><repPdEnd>2026-12-31</repPdEnd><repPdDate>2026-09-30</repPdDate></genInfo>
<fundInfo><netAssets>1000.00</netAssets></fundInfo><invstOrSecs>
<invstOrSec><name>NVIDIA CORP</name><title>NVIDIA CORP</title><cusip>67066G104</cusip><identifiers><isin value="US67066G1040"/></identifiers><valUSD>600</valUSD><pctVal>60.0</pctVal><assetCat>EC</assetCat><issuerCat>CORP</issuerCat><invCountry>US</invCountry></invstOrSec>
<invstOrSec><name>United States Treasury</name><title>US TREASURY N/B</title><cusip>912810AA1</cusip><valUSD>300</valUSD><pctVal>30.0</pctVal><assetCat>DBT</assetCat><issuerCat>UST</issuerCat><invCountry>US</invCountry><debtSec><maturityDt>2036-09-30</maturityDt><couponKind>Fixed</couponKind><annualizedRt>4.25</annualizedRt></debtSec></invstOrSec>
<invstOrSec><name>Some Bank</name><cusip>000000000</cusip><valUSD>-5</valUSD><pctVal>-0.5</pctVal><assetConditional desc="swap" assetCat="DE"/><issuerCat>CORP</issuerCat><invCountry>US</invCountry><derivativeInfo><swapDeriv derivCat="SWP"><descRefInstrmnt><indexBasketInfo><indexName>NASDAQ-100 Index</indexName></indexBasketInfo></descRefInstrmnt><notionalAmt>2000</notionalAmt><curCd>USD</curCd></swapDeriv></derivativeInfo></invstOrSec>
</invstOrSecs></formData></edgarSubmission>`;

test("reads a holdings report", () => {
  const r = parseReport(XML);
  assert.deepEqual([r.series, r.fund, r.period, r.netAssets, r.classes, r.holdings.length], ["S000000001", "A & B Fund", "2026-09-30", 1000, 2, 3]);
  assert.equal(r.holdings[0].isin, "US67066G1040");
  assert.deepEqual([r.holdings[1].matures, r.holdings[1].rate], ["2036-09-30", 0.0425]);
  assert.deepEqual([r.holdings[2].kind, r.holdings[2].follows, r.holdings[2].contract, r.holdings[2].cusip], ["SWP", "NASDAQ-100 Index", 2000, undefined]);
  assert.throws(() => parseReport("<html>Not found</html>"));
  assert.equal(parseReport(XML.replaceAll("<", "<n:").replaceAll("<n:/", "</n:")).holdings.length, 3);
});

const INDEX = [{ symbol: "NVDA", name: "NVIDIA Corp", aliases: [], industry: "", years: 1 }, { symbol: "TM", name: "Toyota Motor Corp", aliases: [], industry: "", years: 1 }, { symbol: "GOOGL", name: "Alphabet Inc.", aliases: ["GOOG"], industry: "", years: 1 }, { symbol: "ORN", name: "Orion Group Holdings Inc", aliases: [], industry: "", years: 1 }];
const match = matcher(INDEX, [], [{ symbol: "SPY", name: "SPY", exchange: "" }], { "67066G104": "NVDA", "02079K107": "GOOG" }, new Set(["TM"]));
const share = (part: object) => ({ name: "X", value: 1, weight: 0.01, asset: "EC", issuer: "CORP", country: "US", ...part });

test("links holdings to tickers only when certain", () => {
  assert.equal(match.find(share({ cusip: "67066G104" })), "NVDA");
  assert.equal(match.find(share({ cusip: "02079K107" })), "GOOG");
  assert.equal(match.main("GOOG"), "GOOGL");
  assert.equal(match.find(share({ name: "Toyota Motor Corp.", country: "JP" })), "TM");
  assert.equal(match.find(share({ name: "Orion Group", country: "FI" })), undefined); // a foreign namesake
  assert.equal(match.find(share({ name: "Santander", ticker: "TM", country: "ES" })), undefined); // a ticker from another exchange
  assert.equal(match.find(share({ name: "NVIDIA CORP", asset: "DBT" })), undefined); // a bond is not the share
});

test("joins, names and types holdings", () => {
  const r = parseReport(XML), rows = rowsOf({ ...r, holdings: [...r.holdings, { ...r.holdings[0], value: 100 }] }, match.find, (s) => match.nameOf.get(s));
  assert.equal(rows[0].symbol, "NVDA");
  assert.ok(Math.abs(rows[0].weight - 0.7) < 1e-9);
  assert.equal(rows[1].type, "US Treasuries");
  assert.match(rows[1].name, /^US Treasury 4\.25%, Sep 2036$/);
  assert.deepEqual([rows[2].name, rows[2].contract], ["Nasdaq-100 Index swap", 2]);
  assert.equal(typeOf({ asset: "EC", issuer: "RF" }), "Other funds");
  assert.equal(typeOf({ asset: "DBT", issuer: "MUN" }), "Municipal bonds");
  const none = new Set<string>(), mix = mixOf(rows, { large: new Set(["NVDA"]), mid: none, small: none });
  assert.ok(Math.abs(mix.large - 0.7) < 1e-9 && Math.abs(mix.treasuries - 0.3) < 1e-9);
});

test("sorts funds into kinds", () => {
  const stocks = (part: Partial<Mix> = {}): Mix => ({ stocks: 0.99, bonds: 0, funds: 0, abroad: 0, large: 0, mid: 0, small: 0, treasuries: 0, municipal: 0, mortgages: 0, corporate: 0, foreignBonds: 0, ...part });
  const cases: [string, Mix | null, string][] = [
    ["Vanguard S&P 500 ETF", stocks({ large: 0.99 }), "US large blend"], ["Vanguard Morningstar Growth ETF", stocks({ large: 0.95 }), "US large growth"], ["Invesco QQQ Trust, Series 1", null, "US large growth"],
    ["iShares Core S&P Small-Cap ETF", null, "US small cap"], ["Schwab US Dividend Equity ETF", stocks(), "Dividend"], ["ProShares UltraPro QQQ", stocks({ stocks: 0.7 }), "Leveraged & inverse"], ["ProShares UltraShort Lehman 20 Year Treasury", null, "Leveraged & inverse"],
    ["State Street SPDR S&P Leveraged Loan ETF", null, "High-yield bonds"], ["iShares 20+ Year Treasury Bond ETF", null, "Treasury bonds"], ["JPMorgan Equity Premium Income ETF", stocks(), "Options income"], ["iShares Bitcoin Trust ETF", null, "Crypto"], ["SPDR Gold Shares", null, "Commodity"],
    ["VanEck Gold Miners ETF", stocks({ abroad: 0.8 }), "Materials & mining"], ["iShares MSCI Japan Index Fund", stocks({ abroad: 0.99 }), "Single country"], ["Global X U.S. 500 ETF", null, "US large blend"], ["FT Vest U.S. Equity Buffer ETF - June", null, "Buffered"], ["iShares 0-3 Month Treasury Bond ETF", null, "Cash & ultra-short bonds"],
    ["VanEck Mortgage REIT Income ETF", stocks(), "Real estate"], ["Vanguard Tax-Exempt Bond ETF", null, "Municipal bonds"], ["Some Fund", stocks({ abroad: 0.95 }), "International"],
  ];
  for (const [name, mix, kind] of cases) assert.equal(categoryOf(name, mix), kind, name);
  assert.equal(issuerOf("FT Vest U.S. Equity Buffer ETF", () => 0), "First Trust");
  assert.equal(issuerOf("Oddball ETF", () => 1), undefined);
  assert.equal(plainFundName("Common Units of Beneficial Interest of Morgan Stanley Bitcoin Trust"), "Morgan Stanley Bitcoin Trust");
  assert.equal(matchKey("Invesco BulletShares® 2032 Bond ETF"), matchKey("INVESCO BULLETSHARES 2032 BOND"));
  assert.equal(companyKey("NVIDIA CORP"), companyKey("NVIDIA Corporation"));
});

test("works out returns and yield from weekly prices", () => {
  const day = 86400, now = Date.UTC(2026, 11, 24, 18) / 1000, monday = Date.UTC(2026, 11, 21) / 1000, weeks = Array.from({ length: 270 }, (_, i) => monday - (269 - i) * 7 * day);
  const dividends = Object.fromEntries([98, 189, 280, 371, 462].map((d) => [d, { amount: 0.25, date: now - d * day }])); // the newest one isn't listed yet
  const raw = { chart: { result: [{ meta: { regularMarketPrice: 100, regularMarketTime: now, currency: "USD", firstTradeDate: 1e9 }, timestamp: weeks, events: { dividends }, indicators: { adjclose: [{ adjclose: weeks.map((_, i) => 100 * 1.1 ** ((i - 269) / 52.18)) }] } }] } };
  const p = readPrices(raw, now);
  assert.ok(Math.abs(p.return1Y! - 0.1) < 0.002 && Math.abs(p.return5Y! - 0.1) < 0.002);
  assert.equal(p.dividendYield, 0.01);
  const young = structuredClone(raw); young.chart.result[0].meta.firstTradeDate = now - 200 * day;
  assert.deepEqual([readPrices(young, now).return1Y, readPrices(young, now).dividendYield], [null, null]);
  assert.equal(readPrices(null, now).price, null);
});

const fund = (top: [string | undefined, string, number][], more?: [string, number][]) => ({ top: top.map(([symbol, name, weight]) => ({ symbol, name, weight, type: "Stocks" })), more }) as never;
test("adds up overlap and look-through figures", () => {
  const both = overlap(fund([["A", "A", 0.5], [undefined, "Samsung", 0.2]], [["C", 0.1]]), fund([["A", "A", 0.3], ["C", "C", 0.2], [undefined, "SAMSUNG", 0.4]]));
  assert.equal(both.shared.length, 3);
  assert.ok(Math.abs(both.total - 0.6) < 1e-9);
  const data = { symbol: ["A", "B", "L"], values: { pe: [10, 40, null], pb: [2, 4, 1], earningsYield: [0.1, 0.025, -0.1], revenueCagr10: [0.1, 0.2, null] } } as never;
  const l = lookThrough([["A", 0.5], ["B", 0.3], ["L", 0.1], ["Z", 0.1]], data, (s) => s);
  assert.ok(Math.abs(l.pe.value! - 0.8 / (0.05 + 0.0075)) < 1e-9 && Math.abs(l.pe.covered - 0.8) < 1e-9);
  assert.ok(Math.abs(l.growth.value! - 0.11 / 0.8) < 1e-9);
  assert.ok(Math.abs(l.roe.value! - (0.05 + 0.0075 - 0.01) / (0.25 + 0.075 + 0.1)) < 1e-9);
  assert.equal(lookThrough([["A", 0.05]], data, (s) => s).pe.value, null);
});

test("filters, sorts and keeps the choice in the address", () => {
  const e = (symbol: string, category: string, assets: number | null, return1Y: number | null) => ({ symbol, name: `${symbol} fund`, exchange: "", category, assets, holdings: 1, price: 1, return1Y, return5Y: null, dividendYield: null });
  const list = [e("AAA", "Technology", 5, 0.2), e("BBB", "Treasury bonds", null, -0.1), e("CCC", "Energy", 9, null)];
  const ids = (part: object) => pick(list, { ...START, ...part }).map((x) => x.symbol).join();
  assert.equal(ids({}), "CCC,AAA,BBB");
  assert.equal(ids({ kind: "Sectors and themes" }), "CCC,AAA");
  assert.equal(ids({ sort: "return1Y", desc: false }), "BBB,AAA,CCC"); // blanks stay last
  assert.equal(ids({ ret: "1y0.1" }), "AAA");
  assert.equal(ids({ q: "bbb" }), "BBB");
  const view = { ...START, q: "gold & oil", kind: "Bonds, other", sort: "symbol" as const, desc: false };
  assert.deepEqual(readView(new URLSearchParams(viewUrl(view).split("?")[1])), view);
  assert.equal(viewUrl(START), "/etfs");
});
