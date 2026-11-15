import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import type { ModelProvider } from "@/lib/providers/types";
import { BusinessFacts } from "@/lib/schemas/site";
import { useStoreBackend, TEST_BACKEND } from "@/app/_lib/testing/store-backend";
import { requestSite } from "./generate";
import { readFailure, saveProspect, type StoreRoots } from "./store";

/**
 * CR #66 v6 (d): a failed generation records what it spent, as a ready one
 * does: `gen_cost_usd` and `gen_ms` on the postgres row, `costUsd` and `ms`
 * on the failure record. Both failure kinds: the QA gate, and a thrown model
 * error after spend. Either backend; no network.
 */

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const BARE = join(FIXTURES, "bare-listing");
const VANDENBERG = join(FIXTURES, "vandenberg-roofing");

let dir: string;
let roots: StoreRoots;
const backend = useStoreBackend();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-failure-spend-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function seed(slug: string, fixture: string) {
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(fixture, "facts.json"), "utf8")) as unknown);
  await saveProspect({ slug, facts }, roots);
}

/** The fixture provider, charging a known amount per call. */
function charging(inner: ModelProvider, usd: number): ModelProvider {
  return {
    async structured(args) {
      const out = await inner.structured(args);
      return { ...out, costUsd: usd };
    },
  };
}

function use(models: ModelProvider) {
  setProviders({ models, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}

describe("the failure path records spend and time", () => {
  it("a QA gate failure stores the run's cost and ms", async () => {
    await seed("spend-qa", BARE);
    use(charging(fakeModelProvider(BARE), 0.01));
    const outcome = await requestSite("spend-qa", { roots });
    expect(outcome.status).toBe("failed");
    const stored = await readFailure("spend-qa", roots);
    expect(stored?.qa).toBeDefined();
    if (TEST_BACKEND === "postgres") {
      const row = await backend.fake().sites.getLatestFailure("spend-qa");
      expect(row?.status).toBe("qa_failed");
      expect(row?.costUsd).toBeGreaterThan(0);
      expect(typeof row?.ms).toBe("number");
    } else {
      expect(stored?.costUsd).toBeGreaterThan(0);
      expect(typeof stored?.ms).toBe("number");
    }
    if (outcome.status === "failed") {
      expect(outcome.failure.costUsd).toBeGreaterThan(0);
      expect(outcome.failure.ms).toBeGreaterThanOrEqual(0);
    }
  });

  it("a thrown model error after the plan stores the spend made before it, and the time", async () => {
    await seed("spend-crash", VANDENBERG);
    use({
      async structured({ stage, parse }) {
        if (stage === "plan") return { value: parse(JSON.parse(readFileSync(join(VANDENBERG, "plan.json"), "utf8"))), costUsd: 0.02, ms: 1 };
        throw new Error("simulated provider outage after plan");
      },
    });
    const outcome = await requestSite("spend-crash", { roots });
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.failure.qa).toBeUndefined();
    expect(outcome.failure.costUsd).toBeCloseTo(0.02, 6);
    expect(outcome.failure.ms).toBeGreaterThanOrEqual(0);
    if (TEST_BACKEND === "postgres") {
      const row = await backend.fake().sites.getLatestFailure("spend-crash");
      expect(row?.costUsd).toBeCloseTo(0.02, 6);
      expect(typeof row?.ms).toBe("number");
    }
  });

  it("a failure on the first model call stores the time and zero spend", async () => {
    await seed("spend-none", VANDENBERG);
    use({
      async structured() {
        throw new Error("simulated outage on the first call");
      },
    });
    const outcome = await requestSite("spend-none", { roots });
    if (outcome.status !== "failed") throw new Error("expected a failure");
    expect(outcome.failure.costUsd).toBe(0);
    expect(outcome.failure.ms).toBeGreaterThanOrEqual(0);
  });
});
