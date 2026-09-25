/**
 * Public surface of the stock bytes store. ADR-0005, ADR-0019 decision 3,
 * ADR-0020 decision 3, INV-29 S8.
 *
 * SERVER ONLY. Importing this module evaluates `./supabase`, whose guard
 * throws in a browser before anything reads the service-role key, and
 * `./reencode`, which loads the native image codec. Code that needs only the
 * shapes imports `@/lib/providers/storage/types`, and code that needs only
 * the variant paths imports `@/lib/providers/storage/paths`; both are free of
 * runtime dependencies.
 *
 * Two implementations, one boundary: `supabaseStockBytesStore` writes the
 * private `stock-photos` bucket; `fakeStockBytesStore` writes a Map, keyless,
 * for tests. There is deliberately no `fromEnv` selector that falls back to
 * the fake: a persisting caller given the fake would record library rows
 * whose bytes vanish with the process.
 */

export type * from "./types";
export { StorageError, isStorageError, type StorageErrorKind } from "./errors";
export { defaultStorageLogger, silentStorageLogger, type StorageLogger, type StorageLogEvent, type StorageLogRecord } from "./log";
export {
  STOCK_PHOTOS_BUCKET,
  STOCK_VARIANT_WIDTHS,
  STOCK_VARIANT_FORMATS,
  parseStockStoragePath,
  parseStockVariantPath,
  stockVariantPath,
  stockVariantPaths,
} from "./paths";
export {
  STOCK_MAX_INPUT_PIXELS,
  STOCK_MASTER_MAX_PX,
  STOCK_MIN_SOURCE_WIDTH,
  STOCK_W1280_WEBP_MAX_BYTES,
  readStockMetadata,
  renderStockRenditions,
  stockCreditXmp,
  type ReadBackMetadata,
} from "./reencode";
export { fakeStockBytesStore, type FakeStockBytesStore, type FakeStockBytesOptions, type StoredObject } from "./memory";
export {
  supabaseStockBytesStore,
  STORAGE_TIMEOUT_MS,
  STORAGE_MAX_ATTEMPTS,
  STOCK_OBJECT_CACHE_CONTROL,
  type SupabaseStockBytesOptions,
} from "./supabase";
