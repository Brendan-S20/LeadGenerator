import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { providers, setProviders } from "@/lib/providers";
import { anthropicModelProvider } from "@/lib/providers/models/anthropic";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { ClaimsContract } from "@/lib/schemas/site";

/**
 * The app-wide model bootstrap, the same role `ensureDevPlacesPortForConfirm`
 * plays for CONFIRM. Without it the `/site` route would throw the moment it
 * tried to generate anything.
 *
 * It acts only when nothing has configured the registry yet (`providers()`
 * throwing is exactly that signal) and never overrides a real registration,
 * so it is a no-op from the moment a test, or any other composition root,
 * calls `setProviders` before this runs.
 *
 * What it registers when it does act depends on the environment (sprint
 * 2026-09-24-n, ADR-0009's two channels):
 *
 *   - ANTHROPIC_API_KEY, MODEL_PLAN and MODEL_WRITE all set: the live API
 *     channel, `anthropicModelProvider()`, recorded as channel "api".
 *     MODEL_REFRESH is not required: no refresh runs in Phase 1, and the
 *     adapter refuses a refresh call on its own if the variable is absent.
 *   - Any of the three missing or blank: fixture replay, recorded as
 *     "fixture-replay", with the warning below. This is the keyless default
 *     for local development and the test suite.
 *
 * This module is where the channel label originates: `runGeneration` in
 * `generate.ts` takes `channel` from the return value here and passes it to
 * both `beginGeneration` and the stored `GenerationRecord`, so what the sites
 * store records is exactly what this function decided.
 *
 * `places`, `gbp`, `domains`, `email` and `outbound` are stubbed to `never`
 * because `generateSite` never touches them and nothing else in the `/site`
 * request path is wired to call `providers()` for them yet. A real deployment
 * replaces the whole registry at once, not one field at a time.
 */

export const DEMO_FIXTURE_ENV = "NORTHLIGHT_DEMO_FIXTURE";
export const DEFAULT_DEMO_FIXTURE = "vandenberg-roofing";
export const FIXTURE_REPLAY_CHANNEL = "fixture-replay";
export const LIVE_API_CHANNEL = "api";

/** The variables the live channel cannot run without. MODEL_REFRESH is left
 * out on purpose (see the module comment). */
export const LIVE_CHANNEL_ENV = ["ANTHROPIC_API_KEY", "MODEL_PLAN", "MODEL_WRITE"] as const;

let demoChannel: string | null = null;

function liveChannelConfigured(): boolean {
  return LIVE_CHANNEL_ENV.every((name) => Boolean(process.env[name]?.trim()));
}

export function ensureModelsProvider(): { channel: string } {
  try {
    providers();
    // Something else already configured the registry: a test, or another
    // composition root. Its channel label is whatever we recorded the one
    // time this module did the configuring, or "configured" when we never
    // did.
    return { channel: demoChannel ?? "configured" };
  } catch {
    // Not configured. Fall through and pick a channel from the environment.
  }

  if (liveChannelConfigured()) {
    // eslint-disable-next-line no-console
    console.info(
      `[site] live model channel active: generations call the API provider ` +
        `(plan model ${process.env.MODEL_PLAN!.trim()}, write model ${process.env.MODEL_WRITE!.trim()}).`,
    );
    setProviders({
      models: anthropicModelProvider(),
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });
    demoChannel = LIVE_API_CHANNEL;
    return { channel: LIVE_API_CHANNEL };
  }

  const name = demoFixtureName();
  const dir = join(FIXTURES_ROOT(), name);

  // eslint-disable-next-line no-console
  console.warn(
    `[site] no model provider configured; replaying fixture "${name}" for every generation ` +
      "(ADR-0009: fixture replay is the working channel, not a live call). This must not happen " +
      "in a real deployment; set ANTHROPIC_API_KEY, MODEL_PLAN and MODEL_WRITE to use the live channel.",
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

const FIXTURES_ROOT = () => join(process.cwd(), "src/lib/pipeline/__fixtures__");

/** The fixture the replay channel serves: `NORTHLIGHT_DEMO_FIXTURE`, else vandenberg. */
export function demoFixtureName(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return env[DEMO_FIXTURE_ENV]?.trim() || DEFAULT_DEMO_FIXTURE;
}

const HandoffContract = z.object({ claimsContract: ClaimsContract.optional() }).passthrough();

/**
 * The claims contract a recorded fixture's copy was written under: its
 * `handoff.json` `claimsContract`, absent (or no `handoff.json`, as
 * vandenberg has none) is 1 (ADR-0026 migration). A value that is not a
 * contract throws: a replay must never guess which rule its copy obeyed.
 */
export function fixtureClaimsContract(fixtureDir: string): ClaimsContract {
  const file = join(fixtureDir, "handoff.json");
  if (!existsSync(file)) return 1;
  const parsed = HandoffContract.safeParse(JSON.parse(readFileSync(file, "utf8")) as unknown);
  if (!parsed.success) throw new Error(`The claimsContract in ${file} is not 1 or 2.`);
  return parsed.data.claimsContract ?? 1;
}

/**
 * Which claims contract a generation on `channel` writes under (ADR-0026).
 * Decided here because this module is where the channel label originates.
 *
 *   - "api", the live model: 2, always. The pipeline refuses anything else
 *     on this channel (`ClaimsContractError`) before a model call.
 *   - "fixture-replay": the replayed fixture's recorded contract, 1 for
 *     vandenberg and every fixture recorded so far. Replay writes no new
 *     copy: it serves copy a model already wrote under a contract 1 prompt,
 *     and gating that copy at 2 would block it by construction (the
 *     samples forced to 2 block, which is how contract 2 was proved). So the
 *     `/site` demo and a keyless regenerate keep working, and the stored
 *     version says truthfully which rule its copy obeyed.
 *   - any other label ("configured": a test or script registered the models
 *     provider itself, which in this codebase is always a fixture replay):
 *     1, the recorded contract of every fixture. A composition root that
 *     registers a live model must label its channel "api", which this
 *     module does, so the pipeline's refusal covers it.
 */
export function claimsContractForChannel(
  channel: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  fixturesRoot: string = FIXTURES_ROOT(),
): ClaimsContract {
  if (channel === LIVE_API_CHANNEL) return 2;
  if (channel === FIXTURE_REPLAY_CHANNEL) return fixtureClaimsContract(join(fixturesRoot, demoFixtureName(env)));
  return 1;
}
