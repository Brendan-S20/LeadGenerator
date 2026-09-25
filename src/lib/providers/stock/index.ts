/**
 * Public surface of the stock adapter. INV-14, INV-29, ADR-0020.
 *
 * Server only: this module reaches `./live` and `./pexels`, which read
 * PEXELS_API_KEY and refuse to load in a browser-like runtime.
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
  PEXELS_API_KEY_ENV,
  STOCK_PROVIDER_ENV,
  type LiveStockOptions,
  type StockEnv,
  type StockProviderProfile,
} from "./live";
export {
  pexelsCredit,
  PEXELS_LICENSE_NAME,
  PEXELS_PROVIDER_LINK,
  PEXELS_RATE_LIMIT_WARN_BELOW,
  PEXELS_TERMS_READ_ON,
  PEXELS_TERMS_URL,
  PEXELS_TERMS_VERSION,
} from "./pexels";
export {
  isStockProvenance,
  provenanceFor,
  parseStockCandidate,
  sniffImageType,
  MAX_STOCK_BYTES,
  MAX_STOCK_PER_PAGE,
  type StockFetchFacts,
} from "./provenance";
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
 * STOCK_PROVIDER unset, blank or `fake`: the keyless fake, whatever keys the
 * environment carries. `pexels` with PEXELS_API_KEY set: the live Pexels
 * adapter. Any other value, or `pexels` without its key: `NotConfiguredError`.
 * The fake's records name provider `fake`, so a persisting caller must refuse
 * them outside tests and scratch databases.
 */
export function stockProviderFromEnv(env: StockEnv = process.env): StockProvider {
  const selected = env[STOCK_PROVIDER_ENV]?.trim() ?? "";
  if (selected === "" || selected === "fake") return fakeStockProvider();
  return liveStockProvider({ env });
}
