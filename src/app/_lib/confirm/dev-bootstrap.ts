import { fakePlacesProvider } from "@/lib/providers/places";
import { confirmPlacesPort, setConfirmPlacesPort, wrapProvider } from "./places-port";

/**
 * Local-development and demo convenience only. Not part of the compliance
 * surface, and never touches `src/lib/providers/`.
 *
 * No app-wide provider bootstrap exists yet in this repository (nothing
 * outside a test calls `setProviders`), so without this, CONFIRM's dev
 * server renders in its fully compliant degraded mode: the form alone, no
 * suggestion panel, every field recording `no_suggestion_shown`. That mode
 * is correct and ships as-is. This module exists only so a person running
 * `next dev` locally, or this sprint's proof walkthrough, also sees the
 * suggestion panel, using the same `fakePlacesProvider` the test suite
 * already uses, clearly marked as sample data by its own attribution.
 *
 * It acts only when nothing else has configured a port (real registry or an
 * injected one) and never overrides one that has, so it is a no-op the
 * moment a real app-wide bootstrap calls `setProviders` before the request
 * is served. Wiring the real adapters is a separate, app-wide bootstrap
 * outside CONFIRM's ownership for this sprint.
 *
 * Deliberately not gated on `NODE_ENV`: `next start` (used for this sprint's
 * own build-and-curl proof, and by Vercel in every environment including
 * production) sets `NODE_ENV=production` regardless of whether a real
 * registry exists, so that check would silently disable the very thing it
 * is meant to demonstrate. The idempotency check above is the real guard;
 * this one logs loudly instead of failing silently, so a real deployment
 * missing its provider bootstrap is a visible warning in the logs rather
 * than a page that quietly renders sample data forever.
 */
export function ensureDevPlacesPortForConfirm(): void {
  if (confirmPlacesPort()) return;
  // eslint-disable-next-line no-console
  console.warn(
    "[confirm] no Places provider registry configured; falling back to fakePlacesProvider() " +
      "for local development and demos. This must not happen in a real deployment; wire " +
      "setProviders() with the real adapters before serving requests.",
  );
  setConfirmPlacesPort(wrapProvider(fakePlacesProvider()));
}
