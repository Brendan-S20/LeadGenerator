import { join } from "node:path";
import { providers, setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";

/**
 * Local-development and demo convenience only, the same role
 * `ensureDevPlacesPortForConfirm` plays for CONFIRM: no app-wide provider
 * bootstrap exists yet anywhere in this repository, so without this the
 * `/site` route would throw the moment it tried to generate anything.
 *
 * It acts only when nothing has configured the registry yet (`providers()`
 * throwing is exactly that signal) and never overrides a real registration,
 * so it is a no-op from the moment a real app-wide bootstrap, or a test, calls
 * `setProviders` before this runs. What it registers when it does act is the
 * channel ADR-0009 names as the one working today: fixture replay. No live key
 * has been used anywhere in this codebase, so there is no live channel to
 * default to yet. Wiring the `anthropic` provider in as the real production
 * channel is a separate, app-wide bootstrap outside this sprint's ownership
 * (`src/lib/providers/` is not this territory), and swapping it in is exactly
 * as small as the check above promises: this module stops acting the moment
 * that bootstrap runs first.
 *
 * `places`, `gbp`, `domains`, `email` and `outbound` are stubbed to `never`
 * because `generateSite` never touches them and nothing else in the `/site`
 * request path is wired to call `providers()` for them yet. A real deployment
 * replaces the whole registry at once, not one field at a time.
 */

export const DEMO_FIXTURE_ENV = "NORTHLIGHT_DEMO_FIXTURE";
export const DEFAULT_DEMO_FIXTURE = "vandenberg-roofing";
export const FIXTURE_REPLAY_CHANNEL = "fixture-replay";

let demoChannel: string | null = null;

export function ensureModelsProvider(): { channel: string } {
  try {
    providers();
    // Something else already configured the registry: a real bootstrap, or
    // (in tests) the test itself. Its channel label is whatever we recorded
    // the one time this module did the configuring, or "configured" when we
    // never did.
    return { channel: demoChannel ?? "configured" };
  } catch {
    // Not configured. Fall through and configure the Phase 1 stand-in.
  }

  const name = process.env[DEMO_FIXTURE_ENV]?.trim() || DEFAULT_DEMO_FIXTURE;
  const dir = join(process.cwd(), "src/lib/pipeline/__fixtures__", name);

  // eslint-disable-next-line no-console
  console.warn(
    `[site] no model provider configured; replaying fixture "${name}" for every generation ` +
      "(ADR-0009: fixture replay is the working channel, not a live call). This must not happen " +
      "in a real deployment; wire the live API provider and call setProviders() at startup.",
  );

  setProviders({
    models: fakeModelProvider(dir),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
  demoChannel = FIXTURE_REPLAY_CHANNEL;
  return { channel: FIXTURE_REPLAY_CHANNEL };
}
