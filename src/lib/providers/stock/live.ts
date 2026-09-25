/**
 * The live stock adapter: a typed stub, and deliberately so.
 *
 * Sprint 2026-09-25-p. The compliance officer is ruling in docs/03 on which of
 * Unsplash, Pexels and Pixabay is usable for our shape (we place a photo on a
 * customer-owned site the customer may export and keep running) and under what
 * duties. Until that ruling names a provider and Brendan supplies the key,
 * every construction of this adapter throws `NotConfiguredError`, and there is
 * no HTTP code in this file to reach by accident.
 *
 * How the ruling lands, so wiring stays small:
 *   1. Add the ruled provider's profile to `RULED_PROFILES` below, with every
 *      value quoted from the ruling (licence name, URL and version, serve
 *      policy, attribution duty, download trigger). A provider is usable if and
 *      only if it has a profile here; that is the one flip, and it is a
 *      reviewed diff.
 *   2. Implement `search` and `fetchForStorage` with plain `fetch` (no vendor
 *      SDK, ADR-0005), following `../places/google.ts`: explicit timeout via
 *      `AbortSignal.timeout`, full-jitter retry on 429 and 5xx honoring
 *      Retry-After, `cache: "no-store"`, response bodies never read into an
 *      error or a log line, zod on every response. `fetchForStorage` calls
 *      `assertStorable` before any request and `finishForStorage` after, so the
 *      provenance gate is the same one the fake passes through.
 *   3. If the profile carries a download trigger, the adapter (the only holder
 *      of the key) fires it at the moment the pipeline commits to a photo; that
 *      needs one interface method the ruling will shape, which is why it is not
 *      guessed at here.
 *
 * Both provider shapes named in the brief are expressible without changing
 * `./types`: an Unsplash-style profile is `serve: "hotlink_required"`,
 * attribution `required`, `downloadTrigger: true`; a Pexels-style one is
 * `serve: "either"`, attribution `requested`, no trigger. Note that
 * `hotlink_required` and ADR-0019 decision 5 (a media pointer is never a
 * third-party URL) cannot both hold, so a hotlink-only provider also needs an
 * ADR amendment before any of its photos can render.
 *
 * Server only: this module reads STOCK_API_KEY. It refuses to load in a
 * browser-like runtime, and the key is never logged, never put in an error
 * message, and never read from a NEXT_PUBLIC_ name.
 */

import { NotConfiguredError } from "./errors";
import { defaultStockLogger, type StockLogger } from "./log";
import type { LiveStockProviderName, StockProvider, StockServePolicy } from "./types";

export const STOCK_PROVIDER_ENV = "STOCK_PROVIDER";
export const STOCK_API_KEY_ENV = "STOCK_API_KEY";

export const LIVE_STOCK_PROVIDERS: readonly LiveStockProviderName[] = ["unsplash", "pexels", "pixabay"];

/** Where each provider's ruled terms go. Every value comes from docs/03, never from memory. */
export interface StockProviderProfile {
  readonly provider: LiveStockProviderName;
  /** The docs/03 section or ruling date this profile quotes. */
  readonly ruling: string;
  readonly licenseName: string;
  readonly licenseUrl: string;
  readonly licenseVersion: string | null;
  readonly serve: StockServePolicy;
  readonly attribution: "required" | "requested" | "none";
  readonly downloadTrigger: boolean;
}

/**
 * Empty until the docs/03 stock ruling names a provider. A test pins this
 * empty, so filling it is a visible, reviewed change.
 */
export const RULED_PROFILES: Readonly<Partial<Record<LiveStockProviderName, StockProviderProfile>>> = {};

export type StockEnv = Readonly<Record<string, string | undefined>>;

export interface LiveStockOptions {
  env?: StockEnv;
  logger?: StockLogger;
  /** Reserved for the implementation, matching `GooglePlacesOptions`. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export const STOCK_SERVER_ONLY_MESSAGE =
  "src/lib/providers/stock/live is server only (ADR-0005): it reads STOCK_API_KEY, which must never be " +
  'bundled for or evaluated in a browser. Import it from server code, never from a "use client" module.';

export function assertServerRuntime(scope: object = globalThis): void {
  const g = scope as Record<string, unknown>;
  if (typeof g["window"] !== "undefined" || typeof g["document"] !== "undefined" || typeof g["importScripts"] === "function") {
    throw new Error(STOCK_SERVER_ONLY_MESSAGE);
  }
}

assertServerRuntime();

function isLiveName(value: string): value is LiveStockProviderName {
  return (LIVE_STOCK_PROVIDERS as readonly string[]).includes(value);
}

/**
 * Every refusal names variables and the ruling, never a value. The selector's
 * value is not echoed either: a key pasted into the wrong variable would
 * otherwise land in a log.
 */
export function readStockConfig(env: StockEnv): { provider: LiveStockProviderName; profile: StockProviderProfile; apiKey: string } {
  if (Object.keys(env).some((name) => name.startsWith("NEXT_PUBLIC_") && name.includes("STOCK"))) {
    throw new NotConfiguredError(
      "A NEXT_PUBLIC_ stock variable is set. Next.js inlines those into browser bundles; the stock key is server-only " +
        `and is read from ${STOCK_API_KEY_ENV} alone. Remove the public variable and rotate the key.`,
    );
  }
  const selected = env[STOCK_PROVIDER_ENV]?.trim() ?? "";
  if (!selected) {
    throw new NotConfiguredError(
      `${STOCK_PROVIDER_ENV} is not set. The live stock adapter waits on the docs/03 stock ruling naming a provider; ` +
        "use fakeStockProvider for dev and tests.",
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
      `${selected} is not ruled usable yet: the live stock adapter waits on the docs/03 stock ruling ` +
        "(sprint 2026-09-25-p) naming the provider and its duties, then on the API key.",
    );
  }
  const apiKey = env[STOCK_API_KEY_ENV]?.trim() ?? "";
  if (!apiKey) {
    throw new NotConfiguredError(`${STOCK_API_KEY_ENV} is not set. The key is server-only and comes from Brendan.`);
  }
  return { provider: selected, profile, apiKey };
}

export function liveStockProvider(options: LiveStockOptions = {}): StockProvider {
  const env = options.env ?? process.env;
  const log = options.logger ?? defaultStockLogger;
  const started = Date.now();
  try {
    const { provider } = readStockConfig(env);
    // Reachable only once RULED_PROFILES has an entry and the key is set.
    throw new NotConfiguredError(
      `${provider} is ruled but its HTTP implementation has not been written yet; no live stock call exists in this build.`,
    );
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
