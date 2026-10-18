import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import type { ModelProvider } from "@/lib/providers/types";
import { ClaimsContractError } from "@/lib/pipeline/run";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { BusinessFacts } from "@/lib/schemas/site";
import { buildCandidate, type Candidate } from "./candidate";
import * as files from "./files";
import { claimsContractOf, parseStoredInputs, type StoredSiteInputs } from "./inputs";
import { inputsFromRow, planJsonOf } from "./postgres";
import { claimsContractForChannel, DEMO_FIXTURE_ENV, FIXTURE_REPLAY_CHANNEL, fixtureClaimsContract, LIVE_API_CHANNEL } from "./provider-bootstrap";
import { renderFromInputs, renderInputFor } from "./render";
import { gateServedBytes } from "./served-gate";
import type { ProspectRecord, StoredSite } from "./store";

/**
 * ADR-0026 on the stored-site side: the stored `claimsContract` (absent is
 * 1), which contract a generation writes under by channel, and the gate and
 * render re-run at the stored contract. The model is the vandenberg replay,
 * contract 1 copy, which blocks under contract 2 by construction.
 */

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "contract-roofing";
const facts = () => BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
const proof = () => parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));
const record = (): ProspectRecord => ({ slug: SLUG, facts: facts(), proof: proof() });

let writePrompts: string[];
let modelCalls: number;

function spyingProvider(): ModelProvider {
  const inner = fakeModelProvider(VANDENBERG);
  return {
    async structured(args) {
      modelCalls += 1;
      if (args.stage === "write") writePrompts.push(args.user);
      return inner.structured(args);
    },
  };
}

beforeEach(() => {
  writePrompts = [];
  modelCalls = 0;
  setProviders({
    models: spyingProvider(),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
});

const build = (channel: string, extra: { claimsContract?: 1 | 2 } = {}): Promise<Candidate> =>
  buildCandidate({ slug: SLUG, record: record(), stockPort: null, channel, startedAt: new Date(), ...extra });

async function builtReplay(): Promise<StoredSite & { inputs: StoredSiteInputs }> {
  const c = await build(FIXTURE_REPLAY_CHANNEL);
  if (c.status !== "built") throw new Error("the vandenberg replay should build at contract 1");
  return c.site;
}

describe("the stored field: absent is 1, and only 2 is ever written", () => {
  it("inputs stored before the contract existed parse and read as contract 1", async () => {
    const { inputs } = await builtReplay();
    expect("claimsContract" in inputs).toBe(false);
    const reparsed = parseStoredInputs(JSON.parse(JSON.stringify(inputs)) as unknown);
    expect(reparsed).not.toBeNull();
    expect(claimsContractOf(reparsed!)).toBe(1);
  });

  it("2 parses and round-trips through both stores; anything else is refused", async () => {
    const { inputs } = await builtReplay();
    const two = { ...inputs, claimsContract: 2 as const };
    expect(claimsContractOf(parseStoredInputs(two)!)).toBe(2);
    expect(parseStoredInputs({ ...inputs, claimsContract: 3 })).toBeNull();
    expect(parseStoredInputs({ ...inputs, claimsContract: "2" })).toBeNull();

    // postgres: plan_json and site_pages.sections, back through inputsFromRow.
    const row = { planJson: planJsonOf(two), pages: two.pages.map((p) => ({ path: p.path, sections: p })) } as never;
    expect(inputsFromRow(row)?.claimsContract).toBe(2);

    // files: inputs.json beside the served pages.
    const dir = mkdtempSync(join(tmpdir(), "northlight-contract-"));
    try {
      const roots = { prospectsRoot: join(dir, "p"), sitesRoot: join(dir, "s") };
      const site = await builtReplay();
      files.writeStoredSite(SLUG, { ...site, inputs: two }, roots);
      expect(files.readServedSite(SLUG, roots)?.inputs?.claimsContract).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("which contract a generation writes under, by channel", () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "northlight-contract-fixtures-"));
    mkdirSync(join(root, "recorded-two"), { recursive: true });
    writeFileSync(join(root, "recorded-two", "handoff.json"), JSON.stringify({ channel: "handoff", claimsContract: 2 }));
    mkdirSync(join(root, "recorded-bad"), { recursive: true });
    writeFileSync(join(root, "recorded-bad", "handoff.json"), JSON.stringify({ claimsContract: 3 }));
    mkdirSync(join(root, "recorded-one"), { recursive: true });
    writeFileSync(join(root, "recorded-one", "handoff.json"), JSON.stringify({ channel: "handoff" }));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("the live API channel writes 2", () => {
    expect(claimsContractForChannel(LIVE_API_CHANNEL)).toBe(2);
  });

  it("fixture replay writes the replayed fixture's recorded contract: vandenberg (no handoff.json) is 1", () => {
    expect(claimsContractForChannel(FIXTURE_REPLAY_CHANNEL, {})).toBe(1);
    expect(fixtureClaimsContract(VANDENBERG)).toBe(1);
    expect(claimsContractForChannel(FIXTURE_REPLAY_CHANNEL, { [DEMO_FIXTURE_ENV]: "recorded-one" }, root)).toBe(1);
    expect(claimsContractForChannel(FIXTURE_REPLAY_CHANNEL, { [DEMO_FIXTURE_ENV]: "recorded-two" }, root)).toBe(2);
    expect(() => claimsContractForChannel(FIXTURE_REPLAY_CHANNEL, { [DEMO_FIXTURE_ENV]: "recorded-bad" }, root)).toThrow(/not 1 or 2/);
  });

  it("a registry this module did not set up (tests, scripts) replays recorded copy: 1", () => {
    expect(claimsContractForChannel("configured")).toBe(1);
  });

  it("fixture replay builds at contract 1: the /site demo keeps working, and the inputs carry no field", async () => {
    const c = await build(FIXTURE_REPLAY_CHANNEL);
    expect(c.status).toBe("built");
    expect(writePrompts.length).toBeGreaterThan(0);
    for (const p of writePrompts) expect(p).not.toContain("RENDERED BY THE SITE");
  });

  it("the api channel writes under contract 2: WRITE sees the mask, and contract 1 replay copy blocks", async () => {
    const c = await build(LIVE_API_CHANNEL);
    expect(writePrompts.length).toBeGreaterThan(0);
    for (const p of writePrompts) expect(p).toContain("RENDERED BY THE SITE");
    // The vandenberg copy states template-owned facts, so contract 2 refuses it.
    expect(c.status).toBe("qa_failed");
  });

  it("the api channel with contract 1 forced is refused before any model call", async () => {
    await expect(build(LIVE_API_CHANNEL, { claimsContract: 1 })).rejects.toBeInstanceOf(ClaimsContractError);
    expect(modelCalls).toBe(0);
  });
});

describe("the served-bytes gate and the render run at the stored contract", () => {
  it("the same stored bytes pass at their recorded contract 1 and fail when the inputs say 2", async () => {
    const site = await builtReplay();
    const r = record();
    const at = (inputs: StoredSiteInputs) => gateServedBytes({ inputs, pages: site.pages, facts: r.facts, ...(r.proof ? { proof: r.proof } : {}) });
    expect(at(site.inputs).passed).toBe(true);
    const two = at({ ...site.inputs, claimsContract: 2 });
    expect(two.passed).toBe(false);
    expect(two.qa.findings.some((f) => f.severity === "blocker")).toBe(true);
  });

  it("a contract 1 version's render input carries no contract field, so it renders byte for byte as before", async () => {
    const { inputs } = await builtReplay();
    const r = record();
    const ctx = { facts: r.facts, ...(r.proof ? { proof: r.proof } : {}) };
    expect("claimsContract" in renderInputFor(inputs, ctx, "/")).toBe(false);
    expect(renderInputFor({ ...inputs, claimsContract: 2 }, ctx, "/").claimsContract).toBe(2);
    expect(renderFromInputs(inputs, ctx)).toEqual(renderFromInputs(parseStoredInputs(JSON.parse(JSON.stringify(inputs)) as unknown)!, ctx));
  });
});

describe("the samples build reads each fixture's recorded contract", () => {
  it("every served sample is a contract 2 recording (issue #43) and builds at 2", async () => {
    const { sampleRegistry } = await import("@/app/control/samples/_lib/registry");
    const { buildSample } = await import("@/app/control/samples/_lib/build");
    const entries = sampleRegistry();
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(e.claimsContract, e.slug).toBe(2);
      expect(buildSample(e).status, e.slug).toBe("ready");
    }
  });

  it("the build honors the entry's contract: contract 1 copy forced to 2 is gated at 2 and refused", async () => {
    const { buildSample } = await import("@/app/control/samples/_lib/build");
    const { loadSampleFixture } = await import("@/lib/pipeline/fixture-samples");
    // A test sample's contract 1 copy, under a slug the build does not refuse
    // by name, with the tenure facts a served sample may not carry removed.
    // Its copy states a founding year, which contract 2 bars.
    const f = loadSampleFixture("wendlecote-plumbing");
    const { yearFounded: _y, jobsCompleted: _j, ...facts } = f.facts;
    const entry = { slug: "forced-contract", trade: f.trade, facts, plan: f.plan, pages: f.pages, ...(f.proof ? { proof: f.proof } : {}) };
    const forced = buildSample({ ...entry, claimsContract: 2 });
    expect(forced.status).toBe("refused");
    if (forced.status === "refused") expect(forced.reasons.join("\n")).toMatch(/ADR-0026|INV-9/);
  });
});
