import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import type { ModelProvider } from "@/lib/providers/types";
import type { EmailMessage } from "@/lib/providers/email/templates";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { derivePresentation } from "@/lib/design/derive";
import { optionsFor, type PresentationRecord } from "@/lib/design/variation";
import { TEST_BACKEND, useStoreBackend } from "@/app/_lib/testing/store-backend";
import { buildCandidate, type Candidate, type CandidateRequest } from "./candidate";
import { requestSite } from "./generate";
import { siteRebuiltCopy } from "./rebuilt-notice";
import { regenerateSite, type RegenerateDeps, type RegenerateOutcome } from "./regenerate";
import {
  loadProspect,
  promoteServedSite,
  readFailure,
  readRegenerateDiscard,
  readServedSite,
  readStoredSite,
  recordRegenerateDiscard,
  saveProspect,
  writeStoredSite,
  type PromoteInput,
  type PromoteResult,
  type StoreRoots,
} from "./store";

/**
 * ADR-0023, the regenerate that builds a candidate and swaps only on a clean
 * gate. Either backend, per DATA_BACKEND for the run (a fresh fake Db per test
 * in postgres mode). The model is the vandenberg fixture replay behind a
 * counting wrapper that charges $0.05 a call, so "spends nothing" and "records
 * its spend" are both observable.
 *
 * Holds two of the four conditions under which `G1_NOTICE_APPROVED` may be
 * true (docs/03 INV-28, ruling 2026-09-27): (b) a claimed candidate keeps the
 * served theme id and presentation, and a claimed regenerate that cannot pin
 * refuses before spending; (d) the notice sends only on `promoted`. (a) and
 * (c) are in `rebuilt-notice.test.ts`.
 */

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const VANDENBERG = join(FIXTURES, "vandenberg-roofing");
const CALL_COST = 0.05;

let dir: string;
let roots: StoreRoots;
let modelCalls: number;
let sent: EmailMessage[];

useStoreBackend();

function countingProvider(): ModelProvider {
  const inner = fakeModelProvider(VANDENBERG);
  return {
    async structured(args) {
      modelCalls += 1;
      const out = await inner.structured(args);
      return { ...out, costUsd: CALL_COST };
    },
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-regenerate-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  modelCalls = 0;
  sent = [];
  setProviders({
    models: countingProvider(),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const baseFacts = () => BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
const proof = () => parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));

async function seed(slug: string, facts: BusinessFacts = baseFacts()): Promise<void> {
  await saveProspect({ slug, facts, proof: proof() }, roots);
}

/** Different hours on Sunday: the contact page changes, nothing the QA gate reads as a claim does. */
const hoursChanged = (): BusinessFacts => {
  const facts = baseFacts();
  return { ...facts, hours: { ...facts.hours, sun: "by appointment" } };
};

/** A served site built by the real pipeline, optionally pinned to `presentation`, stored as the served version. */
async function serve(slug: string, presentation?: PresentationRecord): Promise<void> {
  const record = await loadProspect(slug, roots);
  if (!record) throw new Error("seed first");
  const built = await buildCandidate({
    slug,
    record,
    stockPort: null,
    channel: "fixture-replay",
    startedAt: new Date(),
    ...(presentation ? { pin: presentation } : {}),
  });
  if (built.status !== "built") throw new Error("the fixture should build");
  await writeStoredSite(slug, built.site, roots);
  modelCalls = 0;
}

/** A presentation for `theme` that is not what ADR-0010 derives for `seed`, so keeping it is distinguishable from re-deriving it. */
function notDerived(theme: PresentationRecord["theme"], seedValue: string): PresentationRecord {
  const derived = derivePresentation(seedValue, theme);
  const other = (axis: "accent" | "motif" | "rhythm") => optionsFor(axis, theme).find((id) => id !== derived[axis]) ?? derived[axis];
  return { theme, accent: other("accent"), motif: other("motif"), rhythm: other("rhythm") };
}

interface Spy {
  promotes: PromoteInput[];
  results: PromoteResult[];
  firstGenerations: number;
  builds: number;
}

function deps(spy: Spy, over: Partial<RegenerateDeps> = {}): RegenerateDeps {
  return {
    prospect: (s) => loadProspect(s, roots),
    readServed: (s) => readServedSite(s, roots),
    promote: async (s, args) => {
      spy.promotes.push(args);
      const result = await promoteServedSite(s, args, roots);
      spy.results.push(result);
      return result;
    },
    recordDiscard: (s, d) => recordRegenerateDiscard(s, d, roots),
    firstGeneration: async (s) => {
      spy.firstGenerations += 1;
      return { clearedFailure: false, status: (await requestSite(s, { roots })).status };
    },
    claimed: async () => false,
    recipient: async () => "owner@vandenberg.test",
    siteLink: async (s) => `https://${s}.customerready.app/?k=v1.token`,
    email: {
      async send(message) {
        sent.push(message);
      },
    },
    replyTo: "help@customerready.test",
    // The vandenberg replay is labeled what it is: its copy is contract 1 (ADR-0026).
    channel: () => "fixture-replay",
    stockPort: null,
    build: async (req: CandidateRequest): Promise<Candidate> => {
      spy.builds += 1;
      return buildCandidate(req);
    },
    ...over,
  };
}

const newSpy = (): Spy => ({ promotes: [], results: [], firstGenerations: 0, builds: 0 });
const claimed = { claimed: async () => true } as const;

describe("nothing served: a first generation, never a candidate (decision 1)", () => {
  it("runs generate-on-request through firstGeneration and builds no candidate", async () => {
    const slug = "first-roofing";
    await seed(slug);
    const spy = newSpy();
    const outcome = await regenerateSite(slug, deps(spy, claimed));
    expect(outcome).toEqual({ kind: "first_generation", clearedFailure: false, status: "ready" });
    expect(spy.firstGenerations).toBe(1);
    expect(spy.builds).toBe(0);
    expect(spy.promotes).toHaveLength(0);
    // (d) A first generation is not a rebuild of anything a customer had: no notice.
    expect(sent).toEqual([]);
  });

  it("an unknown slug is refused and nothing runs", async () => {
    const spy = newSpy();
    expect(await regenerateSite("nobody-roofing", deps(spy))).toEqual({ kind: "refused", reason: "not_found" });
    expect(spy.firstGenerations + spy.builds).toBe(0);
    expect(modelCalls).toBe(0);
  });
});

describe("something served: build beside it, swap only on a clean gate (decisions 2 and 3)", () => {
  it("a candidate that differs and passes is swapped in; the live site served the old version throughout the build", async () => {
    const slug = "swap-roofing";
    await seed(slug);
    await serve(slug, notDerived("heritage", slug));
    const before = await readServedSite(slug, roots);
    const spy = newSpy();
    let servedDuringBuild: string | undefined;
    const outcome = await regenerateSite(
      slug,
      deps(spy, {
        build: async (req) => {
          const built = await buildCandidate(req);
          // The candidate is built and the served row has not moved.
          servedDuringBuild = (await readServedSite(slug, roots))?.ref;
          expect((await requestSite(slug, { roots })).status).toBe("ready");
          return built;
        },
      }),
    );

    expect(outcome).toMatchObject({ kind: "promoted", claimed: false, notice: { status: "not_claimed" } });
    expect(servedDuringBuild).toBe(before?.ref);
    const after = await readServedSite(slug, roots);
    expect(after?.ref).not.toBe(before?.ref);
    // The new version carries the generation's own channel and its real spend.
    expect(after?.generation.channel).toBe("fixture-replay");
    expect(after?.generation.costUsd).toBeCloseTo(modelCalls * CALL_COST, 6);
    expect(modelCalls).toBeGreaterThan(0);
    expect(after?.generation.qa.passed).toBe(true);
    // Unclaimed: the look is derived for the tenant, not pinned.
    expect(after?.inputs?.presentation).toEqual(derivePresentation(slug, after!.inputs!.plan.theme));
    expect(sent).toEqual([]);
    expect(await readFailure(slug, roots)).toBeNull();
  });

  it("SWAP ON A CLEAN GATE: a candidate the served-bytes gate refuses is discarded, and the live site is untouched", async () => {
    const slug = "gate-roofing";
    await seed(slug);
    await serve(slug, notDerived("heritage", slug));
    const before = await readServedSite(slug, roots);
    const spy = newSpy();
    // The pipeline's own gate passes; the served-bytes gate is what refuses:
    // plan fit sees a theme the trades_replacement pack does not allow.
    const outcome = await regenerateSite(
      slug,
      deps(spy, {
        build: async (req) => {
          const built = await buildCandidate(req);
          if (built.status !== "built") return built;
          const inputs = { ...built.site.inputs, plan: { ...built.site.inputs.plan, theme: "harbor" as const } };
          return { ...built, site: { ...built.site, inputs } };
        },
      }),
    );

    expect(outcome).toMatchObject({ kind: "discarded", reason: "qa_failed" });
    expect((outcome as Extract<RegenerateOutcome, { kind: "discarded" }>).blockers).toBeGreaterThan(0);
    expect(spy.promotes).toHaveLength(0);
    expect((await readServedSite(slug, roots))?.ref).toBe(before?.ref);
    // Never qa_failed: generate-on-request still serves the old version.
    expect(await readFailure(slug, roots)).toBeNull();
    const served = await requestSite(slug, { roots });
    expect(served.status).toBe("ready");
    expect(served.status === "ready" && served.pages).toEqual(before?.pages);
    // The discard is recorded with its spend.
    const discard = await readRegenerateDiscard(slug, roots);
    expect(discard).toMatchObject({ reason: "qa_failed" });
    expect(discard?.costUsd).toBeCloseTo(modelCalls * CALL_COST, 4);
    expect(discard?.detail).toContain("pack theme-mismatch");
  });

  it("a candidate the pipeline's own gate refuses is discarded the same way", async () => {
    const slug = "pipeline-gate-roofing";
    await seed(slug);
    await serve(slug);
    const before = await readServedSite(slug, roots);
    const spy = newSpy();
    const outcome = await regenerateSite(
      slug,
      deps(spy, {
        build: async (req) => {
          const built = await buildCandidate(req);
          if (built.status !== "built") return built;
          const finding = { severity: "blocker" as const, rule: "test planted", where: "/", detail: "planted" };
          return {
            status: "qa_failed",
            costUsd: built.costUsd,
            ms: built.ms,
            startedAt: built.startedAt,
            finishedAt: built.finishedAt,
            failure: { error: "QA gate failed: 1 blocker.", at: built.finishedAt },
            plan: built.site.inputs.plan,
            qa: { passed: false, metrics: built.site.generation.qa.metrics, findings: [finding] },
          };
        },
      }),
    );
    expect(outcome).toMatchObject({ kind: "discarded", reason: "qa_failed", blockers: 1 });
    expect(spy.promotes).toHaveLength(0);
    expect((await readServedSite(slug, roots))?.ref).toBe(before?.ref);
    expect(await readFailure(slug, roots)).toBeNull();
  });

  it("byte-equal on fixture replay: refused with its own reason, recorded as unchanged, nothing swapped (#114)", async () => {
    const slug = "same-roofing";
    await seed(slug);
    expect((await requestSite(slug, { roots })).status).toBe("ready");
    const before = await readServedSite(slug, roots);
    modelCalls = 0;
    const spy = newSpy();
    const outcome = await regenerateSite(slug, deps(spy));
    expect(outcome).toMatchObject({ kind: "refused", reason: "fixture_replay_unchanged", recorded: { ms: expect.any(Number) } });
    // The recorded spend rides on the refusal so the caller can audit it (ADR-0024 condition 2).
    expect(outcome.kind === "refused" ? outcome.recorded?.costUsd : undefined).toBeCloseTo(modelCalls * CALL_COST, 6);
    expect(modelCalls).toBeGreaterThan(0);
    expect(spy.promotes).toHaveLength(0);
    expect((await readServedSite(slug, roots))?.ref).toBe(before?.ref);
    const discard = await readRegenerateDiscard(slug, roots);
    expect(discard?.reason).toBe("unchanged");
    expect(discard?.detail).toContain("fixture-replay");
    expect(discard?.detail).toContain("ANTHROPIC_API_KEY");
  });

  // The live model is stood in for by the replay's bytes under the "api" label:
  // the decision under test is keyed on the channel, not on what wrote the copy.
  const asLiveChannel = (spy: Spy, build?: RegenerateDeps["build"]): RegenerateDeps =>
    deps(spy, {
      channel: () => "api",
      build: async (req) => {
        spy.builds += 1;
        return (build ?? buildCandidate)({ ...req, channel: "fixture-replay" });
      },
    });

  it("byte-equal on the live channel: still discarded as unchanged, not refused", async () => {
    const slug = "same-live-roofing";
    await seed(slug);
    expect((await requestSite(slug, { roots })).status).toBe("ready");
    const before = await readServedSite(slug, roots);
    const spy = newSpy();
    const outcome = await regenerateSite(slug, asLiveChannel(spy));
    expect(outcome).toMatchObject({ kind: "discarded", reason: "unchanged", blockers: 0 });
    expect(spy.builds).toBe(1);
    expect(spy.promotes).toHaveLength(0);
    expect((await readServedSite(slug, roots))?.ref).toBe(before?.ref);
    expect((await readRegenerateDiscard(slug, roots))?.detail).toBe("the candidate's pages are byte-equal to the served pages");
  });

  it("a candidate that differs on the live channel is swapped in as before", async () => {
    const slug = "differs-live-roofing";
    await seed(slug);
    await serve(slug, notDerived("heritage", slug));
    const before = await readServedSite(slug, roots);
    const spy = newSpy();
    const outcome = await regenerateSite(slug, asLiveChannel(spy));
    expect(outcome).toMatchObject({ kind: "promoted", claimed: false });
    expect(spy.promotes).toHaveLength(1);
    expect((await readServedSite(slug, roots))?.ref).not.toBe(before?.ref);
  });

  it("stale: another version swapped in first, so the candidate is discarded and never retried", async () => {
    const slug = "stale-roofing";
    await seed(slug);
    await serve(slug, notDerived("heritage", slug));
    const spy = newSpy();
    let other: string | undefined;
    const outcome = await regenerateSite(
      slug,
      deps(spy, {
        build: async (req) => {
          const built = await buildCandidate(req);
          // A photo promote (or another regenerate) lands while this one builds.
          const served = await readServedSite(slug, roots);
          if (!served?.inputs || built.status !== "built") throw new Error("expected a served site with inputs");
          const theirs = { ...built.site, pages: { ...built.site.pages, "/": `${built.site.pages["/"]}<!-- theirs -->` } };
          const result = await promoteServedSite(slug, { replaces: served.ref, site: theirs }, roots);
          if (result.outcome !== "promoted") throw new Error("the other promote should land");
          other = result.ref;
          return built;
        },
      }),
    );
    expect(outcome).toMatchObject({ kind: "discarded", reason: "stale" });
    expect(spy.promotes).toHaveLength(1);
    expect((await readServedSite(slug, roots))?.ref).toBe(other);
    expect((await readRegenerateDiscard(slug, roots))?.reason).toBe("stale");
  });

  it("one per slug per process: a second regenerate while one runs answers in_progress and spends nothing", async () => {
    const slug = "busy-roofing";
    await seed(slug);
    await serve(slug);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const spy = newSpy();
    const first = regenerateSite(
      slug,
      deps(spy, {
        build: async (req) => {
          await gate;
          return buildCandidate(req);
        },
      }),
    );
    const spy2 = newSpy();
    const second = await regenerateSite(slug, deps(spy2));
    expect(second).toEqual({ kind: "in_progress" });
    expect(spy2.builds).toBe(0);
    expect(modelCalls).toBe(0);
    release();
    await first;
    // Released: the next one runs.
    expect((await regenerateSite(slug, deps(newSpy()))).kind).not.toBe("in_progress");
  });

  it("served owner photos with no photo reads wired refuse variants_unreadable before any model call, claimed or not (decision 7; the carry-forward is proven in regenerate-owner-photos.test.ts)", async () => {
    const slug = "owner-photos-roofing";
    await seed(slug);
    await serve(slug);
    const served = await readServedSite(slug, roots);
    const photo = {
      mediaId: "m-1",
      slot: "hero" as const,
      variants: { avif: { "640": "/_media/m-1/640.avif" }, webp: { "640": "/_media/m-1/640.webp" } },
      width: 1600,
      height: 1200,
      alt: "The crew",
    };
    const withPhotos = async () => (served ? { ...served, inputs: { ...served.inputs!, ownerPhotos: { hero: photo } } } : null);
    for (const over of [{}, claimed]) {
      const spy = newSpy();
      expect(await regenerateSite(slug, deps(spy, { ...over, readServed: withPhotos }))).toEqual({ kind: "refused", reason: "variants_unreadable" });
      const throwing = () => {
        throw new Error("NORTHLIGHT_OWNER_BYTES is not set");
      };
      expect(await regenerateSite(slug, deps(spy, { ...over, readServed: withPhotos, ownerPhotos: throwing }))).toEqual({ kind: "refused", reason: "variants_unreadable" });
      expect(spy.builds).toBe(0);
    }
    expect(modelCalls).toBe(0);
    expect(await readRegenerateDiscard(slug, roots)).toBeNull();
  });
});

describe("G1 preflight: a claimed tenant refuses by name before any model call, and writes nothing (decision 5)", () => {
  const cases: [string, Partial<RegenerateDeps>][] = [
    ["no_email_sender", { email: null }],
    ["no_reply_to", { replyTo: null }],
    ["no_recipient", { recipient: async () => null }],
    [
      "no_site_link",
      {
        siteLink: async () => {
          throw new Error("PREVIEW_SHARE_SECRET is not set");
        },
      },
    ],
    ["no_site_link", { siteLink: async () => "https://preflight-roofing.customerready.app/u/abc" }],
    ["notice_unapproved", { noticeApproved: false }],
  ];
  for (const [reason, over] of cases) {
    it(`refuses ${reason}`, async () => {
      const slug = "preflight-roofing";
      await seed(slug);
      await serve(slug, notDerived("heritage", slug));
      const before = await readServedSite(slug, roots);
      const spy = newSpy();
      const outcome = await regenerateSite(slug, deps(spy, { ...claimed, ...over }));
      expect(outcome).toEqual({ kind: "refused", reason });
      expect(spy.builds).toBe(0);
      expect(modelCalls).toBe(0);
      expect(spy.promotes).toHaveLength(0);
      expect((await readServedSite(slug, roots))?.ref).toBe(before?.ref);
      expect(await readRegenerateDiscard(slug, roots)).toBeNull();
      expect(sent).toEqual([]);
    });
  }

  it("an unclaimed prospect regenerates freely with no sender, no reply-to and no recipient", async () => {
    const slug = "free-roofing";
    await seed(slug);
    await serve(slug, notDerived("heritage", slug));
    const outcome = await regenerateSite(slug, deps(newSpy(), { email: null, replyTo: null, recipient: async () => null, noticeApproved: false }));
    expect(outcome.kind).toBe("promoted");
  });

  it("a claimed served site without stored inputs refuses no_inputs before any model call", async () => {
    const slug = "noinputs-roofing";
    await seed(slug);
    await writeStoredSite(
      slug,
      {
        pages: { "/": "<!doctype html><title>Old</title>" },
        generation: {
          channel: "fixture-replay",
          costUsd: 0,
          ms: 1,
          startedAt: "2026-09-26T00:00:00.000Z",
          finishedAt: "2026-09-26T00:00:01.000Z",
          qa: { passed: true, metrics: { words: 1, readingGrade: 1, sections: 1 }, findings: [] },
        },
      },
      roots,
    );
    const spy = newSpy();
    expect(await regenerateSite(slug, deps(spy, claimed))).toEqual({ kind: "refused", reason: "no_inputs" });
    expect(spy.builds).toBe(0);
    expect(modelCalls).toBe(0);
  });
});

describe("(b) a claimed tenant keeps its look: the served theme id and presentation, never re-derived (decision 6, INV-20)", () => {
  it("the swapped-in version's theme and inputs.presentation equal the served version's", async () => {
    const slug = "keep-look-roofing";
    await seed(slug);
    const pinned = notDerived("heritage", slug);
    expect(pinned).not.toEqual(derivePresentation(slug, "heritage"));
    await serve(slug, pinned);
    const before = await readServedSite(slug, roots);
    expect(before?.inputs?.presentation).toEqual(pinned);
    // The facts changed (Sunday hours), so the rebuilt pages differ and swap in.
    await seed(slug, hoursChanged());

    const spy = newSpy();
    let pinSeen: PresentationRecord | undefined;
    const outcome = await regenerateSite(
      slug,
      deps(spy, {
        ...claimed,
        build: async (req) => {
          pinSeen = req.pin;
          return buildCandidate(req);
        },
      }),
    );
    expect(outcome).toMatchObject({ kind: "promoted", claimed: true });
    expect(pinSeen).toEqual(pinned);
    const after = await readServedSite(slug, roots);
    expect(after?.ref).not.toBe(before?.ref);
    expect(after?.inputs?.presentation).toEqual(before?.inputs?.presentation);
    expect(after?.inputs?.plan.theme).toBe(before?.inputs?.presentation.theme);
    expect(after?.inputs?.plan.theme).toBe("heritage");
  });

  it("a claimed regenerate the pipeline cannot pin refuses before spending", async () => {
    const slug = "badpin-roofing";
    await seed(slug);
    await serve(slug);
    const served = await readServedSite(slug, roots);
    const unknownTheme = async () =>
      served ? { ...served, inputs: { ...served.inputs!, presentation: { ...served.inputs!.presentation, theme: "neon" as never } } } : null;
    const spy = newSpy();
    const outcome = await regenerateSite(slug, deps(spy, { ...claimed, readServed: unknownTheme }));
    expect(outcome).toEqual({ kind: "refused", reason: "pin_refused" });
    expect(spy.builds).toBe(1);
    expect(modelCalls).toBe(0);
    expect(await readRegenerateDiscard(slug, roots)).toBeNull();
  });
});

describe("(d) the notice sends only on promoted (decision 5)", () => {
  it("promoted: exactly one site_rebuilt, to the account address, with the watched reply-to and the approved text", async () => {
    const slug = "notice-roofing";
    await seed(slug);
    await serve(slug, notDerived("heritage", slug));
    await seed(slug, hoursChanged());
    const spy = newSpy();
    const outcome = await regenerateSite(slug, deps(spy, claimed));
    expect(outcome).toMatchObject({ kind: "promoted", notice: { status: "sent" } });
    const promoted = spy.results[0];
    if (promoted?.outcome !== "promoted") throw new Error("expected a promote");
    const expected = siteRebuiltCopy({
      businessName: "Vandenberg Roofing",
      rebuiltAt: promoted.createdAt,
      siteUrl: `https://${slug}.customerready.app/?k=v1.token`,
    });
    expect(sent).toEqual([
      {
        to: "owner@vandenberg.test",
        replyTo: "help@customerready.test",
        template: "site_rebuilt",
        data: { businessName: "Vandenberg Roofing", siteUrl: `https://${slug}.customerready.app/?k=v1.token`, subject: expected.subject, text: expected.text },
      },
    ]);
  });

  it("a send that fails leaves the swap in place and reports the failure by class", async () => {
    const slug = "notice-fails-roofing";
    await seed(slug);
    await serve(slug, notDerived("heritage", slug));
    const before = await readServedSite(slug, roots);
    await seed(slug, hoursChanged());
    const outcome = await regenerateSite(
      slug,
      deps(newSpy(), {
        ...claimed,
        email: {
          async send() {
            throw new TypeError("smtp said owner@vandenberg.test is unknown");
          },
        },
      }),
    );
    expect(outcome).toMatchObject({ kind: "promoted", notice: { status: "failed", error: "TypeError" } });
    expect((await readServedSite(slug, roots))?.ref).not.toBe(before?.ref);
    expect(JSON.stringify(outcome)).not.toContain("owner@");
  });

  it("no notice on any discard: qa_failed, unchanged or stale", async () => {
    // unchanged: a claimed regenerate of an unchanged site pins the same look and builds the same bytes.
    const same = "claimed-same-roofing";
    await seed(same);
    await serve(same, notDerived("heritage", same));
    // On fixture replay that is refused (#114), and still tells no one.
    expect(await regenerateSite(same, deps(newSpy(), claimed))).toMatchObject({ kind: "refused", reason: "fixture_replay_unchanged", recorded: { ms: expect.any(Number) } });

    // qa_failed: the served-bytes gate refuses.
    const failing = "claimed-gate-roofing";
    await seed(failing);
    await serve(failing, notDerived("heritage", failing));
    await seed(failing, hoursChanged());
    const refusedByGate = await regenerateSite(
      failing,
      deps(newSpy(), {
        ...claimed,
        build: async (req) => {
          const built = await buildCandidate(req);
          if (built.status !== "built") return built;
          return { ...built, site: { ...built.site, inputs: { ...built.site.inputs, plan: { ...built.site.inputs.plan, theme: "harbor" as const } } } };
        },
      }),
    );
    expect(refusedByGate).toMatchObject({ kind: "discarded", reason: "qa_failed" });

    // stale: the compare and set loses.
    const stale = "claimed-stale-roofing";
    await seed(stale);
    await serve(stale, notDerived("heritage", stale));
    await seed(stale, hoursChanged());
    const lost = await regenerateSite(stale, deps(newSpy(), { ...claimed, promote: async () => ({ outcome: "stale" }) }));
    expect(lost).toMatchObject({ kind: "discarded", reason: "stale" });

    expect(sent).toEqual([]);
  });
});

describe("the discard record (decision 4)", () => {
  it(`is never a failure: ${TEST_BACKEND === "files" ? "regenerate-discard.json, never failure.json" : "the marked row, never qa_failed"}`, async () => {
    const slug = "discard-record-roofing";
    await seed(slug);
    expect((await requestSite(slug, { roots })).status).toBe("ready");
    modelCalls = 0;
    await regenerateSite(slug, deps(newSpy()));
    if (TEST_BACKEND === "files") {
      expect(existsSync(join(roots.sitesRoot, slug, "regenerate-discard.json"))).toBe(true);
      expect(existsSync(join(roots.sitesRoot, slug, "failure.json"))).toBe(false);
    }
    expect(await readFailure(slug, roots)).toBeNull();
    expect(await readStoredSite(slug, roots)).not.toBeNull();
    const view = await readRegenerateDiscard(slug, roots);
    expect(view).toMatchObject({ reason: "unchanged" });
    expect(view?.costUsd).toBeCloseTo(modelCalls * CALL_COST, 4);
  });
});
