import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { anthropicModelProvider } from "@/lib/providers/models/anthropic";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { FAILING_PLAN_REPLY_V3 } from "@/lib/pipeline/plan-shape.fixtures";
import { useStoreBackend, TEST_BACKEND } from "@/app/_lib/testing/store-backend";
import { firstGenerationStatusOf } from "@/app/_lib/ops/generation-write";
import { generationBanner } from "@/app/control/ops/prospects/[slug]/generation-banners";
import { failureCauseOf } from "./failure-cause";
import { requestSite } from "./generate";
import { readFailure, saveProspect, type StoreRoots } from "./store";

/**
 * CR #66, after #222: the live PLAN reply came back in the wrong shape (the
 * reconstructed v3 reply in `plan-shape.fixtures.ts`), and every generation
 * failed `SitePlan.parse`. These run the real live provider against a fake
 * `fetchImpl` through `requestSite`, under either backend, with no network:
 * a wrong first plan is corrected by the one retry and the site is built; a
 * plan wrong twice is recorded as a generation error, not a QA gate failure;
 * and a tenant record's vertical pins the pack.
 */

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const FIXTURE_PLAN = JSON.parse(readFileSync(join(VANDENBERG, "plan.json"), "utf8")) as { pack: string; pages: Array<{ path: string }> };
const PAGES = new Map<string, unknown>();
for (const file of readdirSync(join(VANDENBERG, "pages"))) {
  if (!file.endsWith(".json") || file.includes("hallucinated")) continue;
  const raw = JSON.parse(readFileSync(join(VANDENBERG, "pages", file), "utf8")) as { path?: string };
  if (raw.path) PAGES.set(raw.path, raw);
}

type Block = Record<string, unknown>;
interface Sent {
  tools?: Array<{ name: string; input_schema: { properties: Record<string, { enum?: string[] }> } }>;
  tool_choice?: { name: string };
  messages: Array<{ role: string; content: string | Block[] }>;
}

/** Answers PLAN with each of `plans` in turn, and WRITE with the fixture's pages in plan order. */
function liveFake(plans: unknown[]) {
  const sent: Sent[] = [];
  let planCalls = 0;
  let pageCursor = 0;
  const fetchImpl = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as Sent;
    sent.push(body);
    const name = body.tool_choice?.name ?? "";
    let input: unknown;
    if (name === "submit_plan") {
      input = plans[planCalls];
      planCalls += 1;
    } else {
      input = PAGES.get(FIXTURE_PLAN.pages[pageCursor]!.path);
      pageCursor += 1;
    }
    return new Response(
      JSON.stringify({
        content: [{ type: "tool_use", id: `toolu_${sent.length}`, name, input }],
        usage: { input_tokens: 10, output_tokens: 5 },
        stop_reason: "tool_use",
      }),
      { status: 200 },
    );
  }) as typeof fetch;
  return { sent, fetchImpl, planCalls: () => planCalls };
}

let dir: string;
let roots: StoreRoots;
const backend = useStoreBackend();
const savedEnv = { plan: process.env.MODEL_PLAN, write: process.env.MODEL_WRITE };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-plan-schema-"));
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

async function seed(slug: string): Promise<void> {
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  const proof = existsSync(proofFile) ? parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile) : undefined;
  await saveProspect(proof ? { slug, facts, proof } : { slug, facts }, roots);
}

function useLive(fetchImpl: typeof fetch): void {
  setProviders({
    models: anthropicModelProvider({ apiKey: "test-key", fetchImpl }),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
}

const lastRole = (s: Sent) => s.messages.at(-1)?.role;

describe("the live PLAN reply in the production shape", () => {
  it("is corrected by the one retry, with the zod issues fed back, and the site is built", async () => {
    await seed("plan-retry");
    const live = liveFake([FAILING_PLAN_REPLY_V3, FIXTURE_PLAN]);
    useLive(live.fetchImpl);

    const outcome = await requestSite("plan-retry", { roots });
    expect(outcome.status).toBe("ready");
    expect(live.planCalls()).toBe(2);

    // Every request ends on a user message; the retry carries the issues.
    expect(live.sent.every((s) => lastRole(s) === "user")).toBe(true);
    const retry = live.sent[1]!.messages;
    const fed = String(((retry[2]!.content as Block[])[0] as { content: unknown }).content);
    for (const path of ["tone", "theme", "pack", "pages.0.path", "pages.0.navLabel"]) expect(fed).toContain(`${path}: Required`);
    // Normalizing repaired the section objects before parse, so they are not among the issues.
    expect(fed).not.toContain("pages.0.sections");

    // WRITE gets the page schema as a forced tool too.
    const write = live.sent[2]!;
    expect(write.tool_choice?.name).toBe("submit_write");
    expect(write.tools?.[0]?.input_schema.properties.sections).toBeDefined();
  });

  it("wrong twice: recorded as a generation error with the issues and the reply's start, never as a QA gate failure", async () => {
    await seed("plan-wrong-twice");
    const live = liveFake([FAILING_PLAN_REPLY_V3, FAILING_PLAN_REPLY_V3, FIXTURE_PLAN]);
    useLive(live.fetchImpl);

    const outcome = await requestSite("plan-wrong-twice", { roots });
    expect(live.planCalls()).toBe(2);
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.failure.qa).toBeUndefined();

    const stored = await readFailure("plan-wrong-twice", roots);
    expect(stored?.error).toMatch(/^Stage plan reply failed the response schema after one retry\./);
    expect(stored?.error).toContain("tone: Required");
    expect(stored?.error).toContain('Reply began: {"pages":[{"title":"Example Roofing Co"');
    expect(failureCauseOf(stored!)).toBe("error");

    if (TEST_BACKEND === "postgres") {
      const row = await backend.fake().sites.getLatestFailure("plan-wrong-twice");
      expect(row?.status).toBe("qa_failed");
      expect(row?.qaReport ?? null).toBeNull();
    }

    const status = firstGenerationStatusOf(outcome);
    expect(status).toBe("errored");
    expect(generationBanner({ gen: `first_${status}` })).toContain("not a QA gate failure");
  });
});

describe.runIf(TEST_BACKEND === "postgres")("the pack comes from tenants.vertical", () => {
  it("PLAN is told the vertical, and its tool schema allows only that pack", async () => {
    await seed("vertical-pinned");
    await backend.fake().tenants.updatePreview("vertical-pinned", { vertical: "trades_replacement" });
    const live = liveFake([FIXTURE_PLAN]);
    useLive(live.fetchImpl);

    expect((await requestSite("vertical-pinned", { roots })).status).toBe("ready");
    const plan = live.sent[0]!;
    expect(plan.tools?.[0]?.input_schema.properties.pack?.enum).toEqual(["trades_replacement"]);
    expect(String(plan.messages[0]!.content)).toContain('Set "pack" to exactly "trades_replacement"');
  });

  it("a plan naming another pack is refused and retried, never kept", async () => {
    await seed("vertical-mismatch");
    await backend.fake().tenants.updatePreview("vertical-mismatch", { vertical: "trades_replacement" });
    const live = liveFake([{ ...FIXTURE_PLAN, pack: "medical_dental" }, FIXTURE_PLAN]);
    useLive(live.fetchImpl);

    expect((await requestSite("vertical-mismatch", { roots })).status).toBe("ready");
    expect(live.planCalls()).toBe(2);
    const fed = String(((live.sent[1]!.messages[2]!.content as Block[])[0] as { content: unknown }).content);
    expect(fed).toContain("pack: Invalid enum value");
  });

  it("a tenant with no vertical leaves the pack to the model, as before", async () => {
    await seed("no-vertical");
    const live = liveFake([FIXTURE_PLAN]);
    useLive(live.fetchImpl);
    expect((await requestSite("no-vertical", { roots })).status).toBe("ready");
    expect((live.sent[0]!.tools?.[0]?.input_schema.properties.pack?.enum ?? []).length).toBeGreaterThan(1);
  });
});
