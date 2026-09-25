/**
 * The server-only guard for every stock module that can hold a provider key
 * (ADR-0005, INV-29 condition S1). Its own file so `./live` and `./pexels`
 * both run it at load without importing each other.
 */

export const STOCK_SERVER_ONLY_MESSAGE =
  "src/lib/providers/stock live adapters are server only (ADR-0005): they read PEXELS_API_KEY, which must never be " +
  'bundled for or evaluated in a browser. Import them from server code, never from a "use client" module.';

export function assertServerRuntime(scope: object = globalThis): void {
  const g = scope as Record<string, unknown>;
  if (typeof g["window"] !== "undefined" || typeof g["document"] !== "undefined" || typeof g["importScripts"] === "function") {
    throw new Error(STOCK_SERVER_ONLY_MESSAGE);
  }
}
