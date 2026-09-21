import { describe, expect, it } from "vitest";
import { providers } from "@/lib/providers";
import { DEFAULT_DEMO_FIXTURE, ensureModelsProvider, FIXTURE_REPLAY_CHANNEL } from "./provider-bootstrap";

/**
 * Vitest isolates modules per test file, so `src/lib/providers`'s registry
 * starts unconfigured here. This is the one place that is exercised safely:
 * `generate.test.ts` always calls `setProviders` itself before touching
 * generation, which takes the "already configured" branch below instead.
 */
describe("ensureModelsProvider, nothing configured yet", () => {
  it("registers fixture replay against the default fixture and is usable", async () => {
    const { channel } = ensureModelsProvider();
    expect(channel).toBe(FIXTURE_REPLAY_CHANNEL);

    const { models } = providers();
    const result = await models.structured({
      stage: "plan",
      system: "",
      user: "",
      parse: (raw) => raw as { pages: unknown[] },
    });
    expect(result.costUsd).toBe(0);
    expect(Array.isArray(result.value.pages)).toBe(true);
  });

  it("is idempotent: a second call reuses the same registration", () => {
    const first = ensureModelsProvider();
    const second = ensureModelsProvider();
    expect(second.channel).toBe(first.channel);
    expect(first.channel).toBe(FIXTURE_REPLAY_CHANNEL);
    void DEFAULT_DEMO_FIXTURE;
  });
});
