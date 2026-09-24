import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The provider registry is module state with no reset hook, so every test
 * here resets the module graph and imports both the registry and the
 * bootstrap fresh: each test starts with nothing configured, which is the
 * only state in which `ensureModelsProvider` acts.
 *
 * The live adapter is wrapped, not replaced: the real `anthropicModelProvider`
 * runs, and the wrapper only records what it returned so the test can assert
 * that exact object is the one in the registry. `structured()` is never
 * called on it, and `fetch` is stubbed to fail loudly, so no test here can
 * reach the network.
 */
const anthropicCalls: unknown[] = [];

vi.mock("@/lib/providers/models/anthropic", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/providers/models/anthropic")>();
  return {
    ...actual,
    anthropicModelProvider: (...args: Parameters<typeof actual.anthropicModelProvider>) => {
      const provider = actual.anthropicModelProvider(...args);
      anthropicCalls.push(provider);
      return provider;
    },
  };
});

const fetchSpy = vi.fn(() => {
  throw new Error("no network in this test");
});

async function fresh() {
  vi.resetModules();
  const registry = await import("@/lib/providers");
  const bootstrap = await import("./provider-bootstrap");
  return { ...registry, ...bootstrap };
}

function clearLiveEnv(): void {
  vi.stubEnv("ANTHROPIC_API_KEY", undefined);
  vi.stubEnv("MODEL_PLAN", undefined);
  vi.stubEnv("MODEL_WRITE", undefined);
  vi.stubEnv("MODEL_REFRESH", undefined);
}

let warn: ReturnType<typeof vi.spyOn>;
let info: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  anthropicCalls.length = 0;
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
  clearLiveEnv();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  info = vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ensureModelsProvider, keyless (today's behavior, pinned)", () => {
  it("registers fixture replay against the default fixture and is usable", async () => {
    const { ensureModelsProvider, providers, FIXTURE_REPLAY_CHANNEL } = await fresh();
    const { channel } = ensureModelsProvider();
    expect(channel).toBe(FIXTURE_REPLAY_CHANNEL);
    expect(anthropicCalls).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("replaying fixture");

    const { models } = providers();
    const result = await models.structured({
      stage: "plan",
      system: "",
      user: "",
      parse: (raw) => raw as { pages: unknown[] },
    });
    expect(result.costUsd).toBe(0);
    expect(Array.isArray(result.value.pages)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("is idempotent: a second call reuses the same registration", async () => {
    const { ensureModelsProvider, providers, FIXTURE_REPLAY_CHANNEL } = await fresh();
    const first = ensureModelsProvider();
    const registered = providers().models;
    const second = ensureModelsProvider();
    expect(second.channel).toBe(first.channel);
    expect(first.channel).toBe(FIXTURE_REPLAY_CHANNEL);
    expect(providers().models).toBe(registered);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("ensureModelsProvider, live channel", () => {
  it("registers the live API provider when the key and both stage models are set", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("MODEL_PLAN", "test-plan-model");
    vi.stubEnv("MODEL_WRITE", "test-write-model");
    const { ensureModelsProvider, providers, LIVE_API_CHANNEL } = await fresh();

    const { channel } = ensureModelsProvider();
    expect(channel).toBe(LIVE_API_CHANNEL);
    expect(channel).toBe("api");
    expect(anthropicCalls).toHaveLength(1);
    expect(providers().models).toBe(anthropicCalls[0]);

    // Idempotent on the live channel too, and the label stays "api", which
    // is what runGeneration hands to beginGeneration and the stored record.
    expect(ensureModelsProvider().channel).toBe("api");
    expect(anthropicCalls).toHaveLength(1);

    // One line saying the live channel is active, with no key material.
    expect(warn).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
    const line = String(info.mock.calls[0]?.[0]);
    expect(line).toContain("live model channel active");
    expect(line).not.toContain("test-key");

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("stays on fixture replay and warns when the key is set but MODEL_PLAN is not", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("MODEL_WRITE", "test-write-model");
    const { ensureModelsProvider, FIXTURE_REPLAY_CHANNEL } = await fresh();

    expect(ensureModelsProvider().channel).toBe(FIXTURE_REPLAY_CHANNEL);
    expect(anthropicCalls).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(info).not.toHaveBeenCalled();
  });

  it("treats a blank variable as missing", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("MODEL_PLAN", "test-plan-model");
    vi.stubEnv("MODEL_WRITE", "   ");
    const { ensureModelsProvider, FIXTURE_REPLAY_CHANNEL } = await fresh();

    expect(ensureModelsProvider().channel).toBe(FIXTURE_REPLAY_CHANNEL);
    expect(anthropicCalls).toHaveLength(0);
  });

  it("never overrides an existing registration, even with the live vars set", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("MODEL_PLAN", "test-plan-model");
    vi.stubEnv("MODEL_WRITE", "test-write-model");
    const { ensureModelsProvider, providers, setProviders } = await fresh();

    const models = { structured: vi.fn() };
    setProviders({
      models: models as never,
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });

    expect(ensureModelsProvider().channel).toBe("configured");
    expect(providers().models).toBe(models);
    expect(anthropicCalls).toHaveLength(0);
    expect(models.structured).not.toHaveBeenCalled();
  });
});
