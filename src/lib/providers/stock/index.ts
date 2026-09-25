/**
 * Public surface of the stock adapter. INV-14, docs/09-imagery.md.
 *
 * Server only: this module reaches `./live`, which reads STOCK_API_KEY and
 * refuses to load in a browser-like runtime.
 */

import { fakeStockProvider } from "./fake";
import { liveStockProvider, STOCK_PROVIDER_ENV, type StockEnv } from "./live";
import type { StockProvider } from "./types";

export { fakeStockProvider, FAKE_STOCK_LICENSE, FAKE_STOCK_RETRIEVED_AT, type FakeStockOptions } from "./fake";
export {
  liveStockProvider,
  readStockConfig,
  RULED_PROFILES,
  LIVE_STOCK_PROVIDERS,
  STOCK_API_KEY_ENV,
  STOCK_PROVIDER_ENV,
  type LiveStockOptions,
  type StockEnv,
  type StockProviderProfile,
} from "./live";
export { isStockProvenance, provenanceFor, parseStockCandidate, sniffImageType, MAX_STOCK_BYTES } from "./provenance";
export {
  StockError,
  NotConfiguredError,
  isStockError,
  isRetryable,
  type StockErrorKind,
  type StockErrorOptions,
} from "./errors";
export { defaultStockLogger, silentStockLogger, type StockLogger, type StockLogEvent, type StockLogRecord } from "./log";
export type * from "./types";

/**
 * STOCK_PROVIDER unset, blank or `fake`: the keyless fake. Any other value:
 * the live adapter, which refuses with `NotConfiguredError` until the docs/03
 * ruling lands and the key is set. The fake's records name provider `fake`, so
 * a persisting caller must refuse them outside tests and scratch databases.
 */
export function stockProviderFromEnv(env: StockEnv = process.env): StockProvider {
  const selected = env[STOCK_PROVIDER_ENV]?.trim() ?? "";
  if (selected === "" || selected === "fake") return fakeStockProvider();
  return liveStockProvider({ env });
}
