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
 * Not gated on `NODE_ENV`: a local `next start` sets `NODE_ENV=production`
 * too, and should still show the sample panel. It is gated on `VERCEL`
 * instead, which Vercel sets in every deployed build and function (preview
 * and production) and nothing sets locally. Issue #517: deployed, the fake
 * listed invented businesses to anyone who reached the flow by a path the
 * `/confirm` redirect does not match (`/confirm.rsc`, `/./confirm`). A
 * deployment with no real registry now gets the compliant degraded mode,
 * the form alone, never sample data.
 */
export function ensureDevPlacesPortForConfirm(env: Readonly<Record<string, string | undefined>> = process.env): void {
  if (isDeployed(env)) return;
  if (confirmPlacesPort()) return;
  // eslint-disable-next-line no-console
  console.warn(
    "[confirm] no Places provider registry configured; falling back to fakePlacesProvider() " +
      "for local development and demos. This must not happen in a real deployment; wire " +
      "setProviders() with the real adapters before serving requests.",
  );
  setConfirmPlacesPort(wrapProvider(fakePlacesProvider()));
}

function isDeployed(env: Readonly<Record<string, string | undefined>>): boolean {
  return typeof env.VERCEL === "string" && env.VERCEL.trim() !== "";
}
