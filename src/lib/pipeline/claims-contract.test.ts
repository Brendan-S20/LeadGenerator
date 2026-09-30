import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import type { ModelProvider } from "@/lib/providers/types";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { API_CHANNEL, ClaimsContractError, generateSite } from "./run";

/**
 * ADR-0026 migration: the claims contract travels from the caller through
 * WRITE and the gate, and the API channel refuses to write contract 1.
 */
const ROOFING = join(__dirname, "__fixtures__", "vandenberg-roofing");
const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(ROOFING, "facts.json"), "utf8")));
const proof = JSON.parse(readFileSync(join(ROOFING, "proof.json"), "utf8"));

function recording(): { provider: ModelProvider; calls: Array<{ stage: string; user: string }> } {
  const inner = fakeModelProvider(ROOFING);
  const calls: Array<{ stage: string; user: string }> = [];
  return {
    calls,
    provider: {
      structured: (args) => {
        calls.push({ stage: args.stage, user: args.user });
        return inner.structured(args);
      },
    },
  };
}

function use(provider: ModelProvider): void {
  setProviders({ models: provider, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}

describe("claims contract through generateSite (ADR-0026)", () => {
  afterEach(() => use(fakeModelProvider(ROOFING)));

  it("the API channel refuses contract 1, before any model call", async () => {
    for (const claimsContract of [undefined, 1] as const) {
      const r = recording();
      use(r.provider);
      await expect(generateSite(facts, { proof, channel: API_CHANNEL, ...(claimsContract ? { claimsContract } : {}) })).rejects.toBeInstanceOf(
        ClaimsContractError,
      );
      expect(r.calls).toEqual([]);
    }
  });

  it("contract 1 is the default: the record's values reach WRITE, and the result carries no contract", async () => {
    const r = recording();
    use(r.provider);
    const result = await generateSite(facts, { proof, surface: "preview" });
    expect("claimsContract" in result).toBe(false);
    const writes = r.calls.filter((c) => c.stage === "write");
    expect(writes.length).toBeGreaterThan(0);
    for (const w of writes) {
      expect(w.user).toContain(`"yearFounded": ${facts.yearFounded}`);
      expect(w.user).not.toContain("RENDERED BY THE SITE");
    }
    expect(result.qa.passed).toBe(true);
  });

  it("contract 2 masks WRITE, gates under 2, and stamps the result; the API channel may write it", async () => {
    const r = recording();
    use(r.provider);
    const result = await generateSite(facts, { proof, surface: "preview", channel: API_CHANNEL, claimsContract: 2 });
    expect(result.claimsContract).toBe(2);
    const plan = r.calls.find((c) => c.stage === "plan")!;
    // PLAN still sees the full record: theme choice reads tenure.
    expect(plan.user).toContain(`"yearFounded": ${facts.yearFounded}`);
    for (const w of r.calls.filter((c) => c.stage === "write")) {
      expect(w.user).not.toContain(String(facts.yearFounded));
      expect(w.user).not.toContain(facts.warranty!);
      expect(w.user).toContain("RENDERED BY THE SITE, DO NOT RESTATE: founding year, warranty");
    }
    // The recorded vandenberg copy was written under contract 1 and states
    // template-owned facts, so under 2 the gate refuses it.
    expect(result.qa.passed).toBe(false);
    expect(result.qa.findings.some((f) => f.rule === "ADR-0026 template-owned-source" || f.detail.includes("(tenure)"))).toBe(true);
  });
});
