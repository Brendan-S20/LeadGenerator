/**
 * Public surface of the storage provider: the stock bytes store (ADR-0020
 * decision 3, INV-29 S8) and the owner photo store (ADR-0019 decisions 3
 * and 7). ADR-0005.
 *
 * SERVER ONLY. Importing this module evaluates `./supabase`, whose guard
 * throws in a browser before anything reads the service-role key, and
 * `./reencode`, which loads the native image codec. Code that needs only the
 * shapes imports `@/lib/providers/storage/types`, and code that needs only
 * the variant paths imports `@/lib/providers/storage/paths`; both are free of
 * runtime dependencies.
 *
 * Two implementations per store, one boundary each: `supabaseStockBytesStore`
 * writes the private `stock-photos` bucket and `fakeStockBytesStore` a Map;
 * `supabaseOwnerBytesStore` writes the private `owner-photos` bucket and
 * `fakeOwnerBytesStore` a Map. The fakes are keyless and for tests. There is
 * deliberately no `fromEnv` selector that falls back to a fake: a persisting
 * caller given one would record rows whose bytes vanish with the process.
 */

export type * from "./types";
export { StorageError, isStorageError, type StorageErrorKind, type StorageScope, type RefusedImageFormat } from "./errors";
export { defaultStorageLogger, silentStorageLogger, type StorageLogger, type StorageLogEvent, type StorageLogRecord } from "./log";
export {
  STOCK_PHOTOS_BUCKET,
  STOCK_VARIANT_WIDTHS,
  STOCK_VARIANT_FORMATS,
  parseStockStoragePath,
  parseStockVariantPath,
  stockVariantPath,
  stockVariantPaths,
  OWNER_PHOTOS_BUCKET,
  OWNER_MASTER_PATH_PATTERN,
  ownerMasterPath,
  ownerVariantPath,
  ownerVariantPaths,
  ownerVariantWidths,
  ownerObjectPaths,
  parseOwnerMasterPath,
  parseOwnerVariantPath,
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
export { STOCK_SWEEP_MIN_AGE_MS, STOCK_SWEEP_MAX_DIRS } from "./stock-hygiene";
export {
  supabaseStockBytesStore,
  STORAGE_TIMEOUT_MS,
  STORAGE_MAX_ATTEMPTS,
  STOCK_OBJECT_CACHE_CONTROL,
  type SupabaseStockBytesOptions,
} from "./supabase";
export {
  OWNER_MAX_INPUT_BYTES,
  OWNER_MAX_INPUT_PIXELS,
  OWNER_MASTER_MAX_PX,
  OWNER_MIN_SHORT_EDGE,
  OWNER_THUMBNAIL_MAX_PX,
  sniffOwnerImage,
} from "./owner-reencode";
export { fakeOwnerBytesStore, type FakeOwnerBytesStore, type StoredOwnerObject } from "./owner-memory";
export { supabaseOwnerBytesStore, OWNER_OBJECT_CACHE_CONTROL, type SupabaseOwnerBytesOptions } from "./owner-supabase";
