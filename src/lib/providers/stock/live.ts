/**
 * The live stock adapter's configuration and dispatch. INV-29, ADR-0020.
 *
 * INV-29 (docs/03, 2026-09-25) rules Pexels the only usable provider for v1:
 * self-hosted, credited, reviewed, never representational. Unsplash is
 * refused and Pixabay deferred; both stay names this seam knows and refuses,
 * and no Unsplash or Pixabay key is read anywhere (condition S1).
 *
 * A provider is usable if and only if `RULED_PROFILES` carries its profile.
 * A test pins the keys to exactly `["pexels"]`, so adding one is a visible,
 * reviewed change that needs a compliance ruling first.
 *
 * Selection is explicit: STOCK_PROVIDER=pexels plus PEXELS_API_KEY. The key
 * being present in the environment is not enough, so a container that carries
 * it still runs dev and tests on the keyless fake.
 *
 * Server only: this module reads PEXELS_API_KEY. It refuses to load in a
 * browser-like runtime, and the key is never logged, never put in an error
 * message, and never read from a NEXT_PUBLIC_ name.
 */

import { NotConfiguredError } from "./errors";
import { assertServerRuntime } from "./guard";
import { defaultStockLogger, type StockLogger } from "./log";
import { PEXELS_API_KEY_ENV, PEXELS_PROFILE, pexelsStockProvider } from "./pexels";
import type { LiveStockProviderName, StockProvider, StockProviderProfile } from "./types";

export { assertServerRuntime, STOCK_SERVER_ONLY_MESSAGE } from "./guard";
export type { StockProviderProfile } from "./types";

export const STOCK_PROVIDER_ENV = "STOCK_PROVIDER";
export { PEXELS_API_KEY_ENV };

/**
 * The shipped name before INV-29 S1 named the key. Never read; named only so
 * the refusal can say it was renamed instead of leaving a stale key looking
 * live.
 */
export const RETIRED_STOCK_API_KEY_ENV = "STOCK_API_KEY";

export const LIVE_STOCK_PROVIDERS: readonly LiveStockProviderName[] = ["unsplash", "pexels", "pixabay"];

/**
 * INV-29: Pexels only. Unsplash (refused) and Pixabay (deferred) have no
 * profile, so selecting either refuses with `NotConfiguredError` before any
 * key is read.
 */
export const RULED_PROFILES: Readonly<Partial<Record<LiveStockProviderName, StockProviderProfile>>> = Object.freeze({
  pexels: PEXELS_PROFILE,
});

export type StockEnv = Readonly<Record<string, string | undefined>>;

export interface LiveStockOptions {
  env?: StockEnv;
  logger?: StockLogger;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  downloadTimeoutMs?: number;
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => Date;
}

assertServerRuntime();

function isLiveName(value: string): value is LiveStockProviderName {
  return (LIVE_STOCK_PROVIDERS as readonly string[]).includes(value);
}

const PUBLIC_STOCK_NAME = /^NEXT_PUBLIC_\w*(STOCK|PEXELS|UNSPLASH|PIXABAY)/;

/**
 * Every refusal names variables and the ruling, never a value. The selector's
 * value is not echoed either: a key pasted into the wrong variable would
 * otherwise land in a log.
 */
export function readStockConfig(env: StockEnv): { provider: LiveStockProviderName; profile: StockProviderProfile; apiKey: string } {
  if (Object.keys(env).some((name) => PUBLIC_STOCK_NAME.test(name))) {
    throw new NotConfiguredError(
      "A NEXT_PUBLIC_ stock variable is set. Next.js inlines those into browser bundles; the stock key is server-only " +
        `and is read from ${PEXELS_API_KEY_ENV} alone (INV-29 S1). Remove the public variable and rotate the key.`,
    );
  }
  const selected = env[STOCK_PROVIDER_ENV]?.trim() ?? "";
  if (!selected) {
    throw new NotConfiguredError(
      `${STOCK_PROVIDER_ENV} is not set. The live stock adapter runs only when it names a provider the docs/03 ` +
        "ruling approved (INV-29: pexels); use fakeStockProvider for dev and tests.",
    );
  }
  if (!isLiveName(selected)) {
    throw new NotConfiguredError(
      `${STOCK_PROVIDER_ENV} names no known stock provider (expected one of ${LIVE_STOCK_PROVIDERS.join(", ")}, or fake).`,
    );
  }
  const profile = RULED_PROFILES[selected];
  if (!profile) {
    throw new NotConfiguredError(
      `${selected} is not ruled usable: docs/03 INV-29 approves Pexels only for v1 (Unsplash refused, Pixabay ` +
        "deferred), and no key for it is wired.",
    );
  }
  const apiKey = env[profile.apiKeyEnv]?.trim() ?? "";
  if (!apiKey) {
    const retired = (env[RETIRED_STOCK_API_KEY_ENV]?.trim() ?? "") !== "";
    throw new NotConfiguredError(
      `${profile.apiKeyEnv} is not set. The key is server-only and comes from Brendan.` +
        (retired ? ` ${RETIRED_STOCK_API_KEY_ENV} is set but no longer read: INV-29 S1 names the key ${profile.apiKeyEnv}.` : ""),
    );
  }
  return { provider: selected, profile, apiKey };
}

export function liveStockProvider(options: LiveStockOptions = {}): StockProvider {
  const env = options.env ?? process.env;
  const log = options.logger ?? defaultStockLogger;
  const started = Date.now();
  try {
    const { provider, apiKey } = readStockConfig(env);
    if (provider === "pexels") {
      return pexelsStockProvider({
        apiKey,
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        logger: log,
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        ...(options.downloadTimeoutMs !== undefined ? { downloadTimeoutMs: options.downloadTimeoutMs } : {}),
        ...(options.maxAttempts !== undefined ? { maxAttempts: options.maxAttempts } : {}),
        ...(options.sleep ? { sleep: options.sleep } : {}),
        ...(options.random ? { random: options.random } : {}),
        ...(options.now ? { now: options.now } : {}),
      });
    }
    // Reachable only if a profile is added without an implementation.
    throw new NotConfiguredError(`${provider} has a ruled profile but no HTTP implementation in this build.`);
  } catch (error) {
    const selected = env[STOCK_PROVIDER_ENV]?.trim() ?? "";
    log({
      event: "stock.refused",
      op: "configure",
      provider: isLiveName(selected) ? selected : "unset",
      attempt: 1,
      ms: Date.now() - started,
      errorKind: "not_configured",
    });
    throw error;
  }
}
