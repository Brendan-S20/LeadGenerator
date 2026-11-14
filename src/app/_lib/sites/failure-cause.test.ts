import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { anthropicModelProvider } from "@/lib/providers/models/anthropic";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import type { ModelProvider } from "@/lib/providers/types";
import { BusinessFacts } from "@/lib/schemas/site";
import { useStoreBackend, TEST_BACKEND } from "@/app/_lib/testing/store-backend";
import { firstGenerationStatusOf } from "@/app/_lib/ops/generation-write";
import { generationBanner } from "@/app/control/ops/prospects/[slug]/generation-banners";
import { failureCauseLabel, failureCauseOf } from "./failure-cause";
import { requestSite } from "./generate";
import { readFailure, saveProspect, type StoreRoots } from "./store";

/**
 * A thrown model or provider error is recorded and shown as a generation
 * error, never as a QA gate failure. Found 2026-11-14 on cr-test-roofing: the
 * Anthropic 400 for an assistant prefill was stored as `qa_failed` and the
 * /ops banner said the generation "failed the QA gate". No migration: on
 * postgres the row stays `qa_failed` (0004's CHECK has no crash state), and the
 * cause is read from whether a QA report was recorded.
 *
 * Runs under either backend (`DATA_BACKEND=postgres npx vitest run` for the
 * fake Db). No network: the live provider gets a fake `fetchImpl`.
 */

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const VANDENBERG = join(FIXTURES, "vandenberg-roofing");
const BARE_LISTING = join(FIXTURES, "bare-listing");

const PREFILL_400 =
  '{"type":"error","error":{"type":"invalid_request_error","message":"This model does not support assistant message prefill. The conversation must end with a user message."}}';

let dir: string;
let roots: StoreRoots;
const backend = useStoreBackend();
const savedEnv = { plan: process.env.MODEL_PLAN, write: process.env.MODEL_WRITE };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-failure-cause-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  process.env.MODEL_PLAN = "test-plan-model";
  process.env.MODEL_WRITE = "test-write-model";
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const [key, value] of [
    ["MODEL_PLAN", savedEnv.plan],
    ["MODEL_WRITE", savedEnv.write],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function seed(slug: string, fixture: string): Promise<void> {
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(fixture, "facts.json"), "utf8")) as unknown);
  await saveProspect({ slug, facts }, roots);
}

function useModels(models: ModelProvider): void {
  setProviders({
    models,
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
}

describe("a thrown provider error is a generation error, not a QA failure", () => {
  it("the Anthropic 400 at PLAN is recorded without a QA report and the banner does not say QA gate", async () => {
    await seed("provider-400", VANDENBERG);
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(PREFILL_400, { status: 400 });
    }) as typeof fetch;
    useModels(anthropicModelProvider({ apiKey: "test-key", fetchImpl }));

    const outcome = await requestSite("provider-400", { roots });
    expect(calls).toBe(1);
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.failure.error).toMatch(/^Model call failed for stage plan: 400 /);
    expect(outcome.failure.qa).toBeUndefined();

    // What the store hands back, which is what /ops reads.
    const stored = await readFailure("provider-400", roots);
    expect(stored?.error).toMatch(/does not support assistant message prefill/);
    expect(stored?.qa).toBeUndefined();
    expect(failureCauseOf(stored!)).toBe("error");
    expect(failureCauseLabel(failureCauseOf(stored!))).toBe("Generation error (not a QA failure):");

    if (TEST_BACKEND === "postgres") {
      // No migration and no new status value: the row is still `qa_failed`,
      // with `last_error` set and no `qa_report`.
      const row = await backend.fake().sites.getLatestFailure("provider-400");
      expect(row?.status).toBe("qa_failed");
      expect(row?.qaReport ?? null).toBeNull();
      expect(row?.lastError).toMatch(/assistant message prefill/);
    }

    // The /ops first-generation banner.
    const status = firstGenerationStatusOf(outcome);
    expect(status).toBe("errored");
    const banner = generationBanner({ gen: `first_${status}` });
    expect(banner).toContain("It stopped with an error, not a QA gate failure");
    expect(banner).not.toContain("It failed the QA gate");
  });

  it("a real QA gate failure still reads as one", async () => {
    await seed("bare-listing", BARE_LISTING);
    useModels(fakeModelProvider(BARE_LISTING));

    const outcome = await requestSite("bare-listing", { roots });
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    const stored = await readFailure("bare-listing", roots);
    expect(stored?.qa?.findings.length).toBeGreaterThan(0);
    expect(failureCauseOf(stored!)).toBe("qa_gate");
    expect(failureCauseLabel("qa_gate")).toBe("QA gate failed:");

    const status = firstGenerationStatusOf(outcome);
    expect(status).toBe("failed");
    expect(generationBanner({ gen: `first_${status}` })).toContain("It failed the QA gate");
  });

  it("pending and not_found pass through unchanged", () => {
    expect(firstGenerationStatusOf({ status: "pending" })).toBe("pending");
    expect(firstGenerationStatusOf({ status: "not_found" })).toBe("not_found");
  });
});
