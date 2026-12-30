import type { Etf, Value } from "../shared/types.ts";
/** data/site/etfs/SYM.json. Weights are shares of net assets: 0.05 = 5%. */
export type EtfFile = Omit<Etf, "top"> & {
  /** `id` is the security number (CUSIP or ISIN) of holdings without a US ticker, to recognise them in other funds. */
  top: (Etf["top"][number] & { id?: string })[];
  /** Net assets count every share class, such as a mutual fund version of the same portfolio. */
  wholeFund?: true;
  /** Date of the saved price, and the first day it traded. */
  priced?: string; since?: string;
  /** It used to pay, but the price source lists nothing for over a year. */
  payoutsMissing?: boolean;
  /** The month in which a payout was due that the price site doesn't list. */
  payoutLate?: string;
  /** When the holdings report was made public, its page at the SEC, and all weights added up. */
  filed?: string; source?: string; total?: number;
  /** Why there are no holdings. */
  why?: "note" | "unknown" | "pending" | "trust" | "new"; assetsDate?: string;
  /** Swaps and futures by the size of the contract, as a share of net assets. */
  contracts?: { name: string; size: number }[]; contractsTotal?: number;
  bonds?: { rate: Value; years: Value };
  /** Holdings after the first 100 that have a US ticker: [ticker, weight]. */
  more?: [string, number][];
};
