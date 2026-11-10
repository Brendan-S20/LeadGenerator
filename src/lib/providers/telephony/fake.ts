import { TelephonyError, type AvailableNumber, type E164, type PurchasedNumber, type PurchaseRequest, type TelephonyProvider } from "./types";

/**
 * An in-memory telephony provider for tests and local runs. It buys nothing
 * and calls nobody. `available` maps an area code to the numbers a search
 * returns; every purchase is recorded in `purchases`.
 */
export function fakeTelephony(seed: { available?: Record<string, readonly E164[]>; account?: string } = {}): TelephonyProvider & {
  readonly purchases: PurchaseRequest[];
  readonly searches: string[];
} {
  const purchases: PurchaseRequest[] = [];
  const searches: string[] = [];
  const available = seed.available ?? {};
  const account = seed.account ?? `AC${"0".repeat(32)}`;
  let n = 0;
  return {
    purchases,
    searches,
    async searchLocalNumbers({ areaCode, limit = 5 }): Promise<AvailableNumber[]> {
      searches.push(areaCode);
      return (available[areaCode] ?? []).slice(0, limit).map((e164) => ({ e164 }));
    },
    async purchaseNumber(req): Promise<PurchasedNumber> {
      if (purchases.some((p) => p.e164 === req.e164)) throw new TelephonyError("refused", "telephony.purchaseNumber", 21422);
      purchases.push(req);
      n += 1;
      return { sid: `PN${n.toString(16).padStart(32, "0")}`, e164: req.e164, account: req.account ?? account };
    },
  };
}
