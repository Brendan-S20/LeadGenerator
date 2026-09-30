import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { SitePage, SitePlan } from "@/lib/schemas/site";
import { setProviders } from "@/lib/providers";
import { generateSite } from "@/lib/pipeline/run";
import { loadFixtureProof } from "@/lib/pipeline/fixture-proof";
import { loadFixture } from "./fake";
import {
  HandoffPause,
  HandoffResponseError,
  answeredCalls,
  createHandoffCollector,
  parseResponseText,
  pendingCalls,
  slugifyPath,
  type HandoffResponseInput,
} from "./handoff";
import {
  describeModelFloor,
  emitRound,
  promptDrift,
  readManifest,
  readResponses,
  recordFixture,
  updateManifest,
} from "./handoff-files";
import { toJsonSchema } from "./json-schema";
import { claimsContractForChannel, DEMO_FIXTURE_ENV, FIXTURE_REPLAY_CHANNEL } from "@/app/_lib/sites/provider-bootstrap";
// The CLIs' own guard, imported rather than reimplemented: a test that builds
// its own scanner proves the test, not the command a human runs.
import {
  MapsContentRefusal,
  emitGuard,
  guardRound,
  type Target,
} from "../../../../scripts/handoff-common";

const ROOFING = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");

const facts = () => loadFixture(ROOFING, "facts.json") as never;

/**
 * The recorded fixture stands in for a human's answers. That is exactly what the
 * channel is: a person produces these files in a Claude session and drops them
 * next to the prompts.
 */
function recordedResponses(): HandoffResponseInput[] {
  const plan = loadFixture(ROOFING, "plan.json") as { pages: Array<{ path: string }> };
  const byPath = new Map<string, unknown>();
  for (const file of readdirSync(join(ROOFING, "pages"))) {
    if (!file.endsWith(".json")) continue;
    const raw = loadFixture(ROOFING, join("pages", file)) as { path?: string };
    if (raw.path) byPath.set(raw.path, raw);
  }
  const responses: HandoffResponseInput[] = [{ index: 1, file: "01-plan.response.json", value: plan }];
  plan.pages.forEach((spec, i) => {
    responses.push({
      index: i + 2,
      file: `${String(i + 2).padStart(2, "0")}-write-${slugifyPath(spec.path)}.response.json`,
      value: byPath.get(spec.path),
    });
  });
  return responses;
}

async function run(responses: HandoffResponseInput[]) {
  const collector = createHandoffCollector({ responses });
  setProviders({
    models: collector.provider,
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
  let paused = false;
  let result: Awaited<ReturnType<typeof generateSite>> | null = null;
  try {
    // The roofing fixture renders a reviews section, so the gate needs the
    // fixture's proof feed to check it. Ruling 2026-09-21b, 10l.
    result = await generateSite(facts(), { proof: loadFixtureProof(ROOFING), surface: "preview" });
  } catch (err) {
    if (!(err instanceof HandoffPause)) throw err;
    paused = true;
  }
  return { collector, paused, result };
}

describe("the collecting provider, round by round", () => {
  it("round one stops at the planning call, because every write prompt depends on it", async () => {
    const { collector, paused } = await run([]);
    expect(paused).toBe(true);
    expect(collector.calls).toHaveLength(1);
    const call = collector.calls[0];
    expect(call?.stage).toBe("plan");
    expect(call?.id).toBe("01-plan");
    expect(call?.answered).toBe(false);
    expect(call?.dependsOnSubstitute).toBe(false);
  });

  it("captures the prompt the live provider would have sent, not a paraphrase", async () => {
    const { collector } = await run([]);
    const call = collector.calls[0];
    expect(call?.system).toContain("You plan the structure of a small local business website");
    expect(call?.user).toContain("CONFIRMED FACTS");
    expect(call?.user).toContain("Vandenberg");
    expect(call?.promptHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("emits a response schema that agrees with the pipeline's own parse", async () => {
    const { collector } = await run([]);
    const call = collector.calls[0];
    expect(call?.schemaVerified).toBe(true);
    const schema = call?.schema as { required?: string[]; properties?: Record<string, unknown> };
    expect(schema.required).toContain("theme");
    expect(schema.required).toContain("pages");
  });

  it("round two unlocks the first write call and stops there", async () => {
    const [plan] = recordedResponses();
    const { collector, paused } = await run(plan ? [plan] : []);
    expect(paused).toBe(true);
    expect(answeredCalls(collector)).toHaveLength(1);
    const pending = pendingCalls(collector);
    expect(pending).toHaveLength(1);
    expect(pending[0]?.id).toBe("02-write-home");
    expect(pending[0]?.user).toContain("PAGE: /");
  });

  it("round three emits every remaining write prompt in one go", async () => {
    const { collector, paused } = await run(recordedResponses().slice(0, 2));
    expect(paused).toBe(false);
    const pending = pendingCalls(collector);
    expect(pending.map((c) => c.id)).toEqual([
      "03-write-roof-replacement",
      "04-write-roof-repair",
      "05-write-gutters-and-siding",
      "06-write-about",
      "07-write-contact",
    ]);
    // The first of them is asked for with real predecessors. The rest are only
    // reachable because the answered page stood in, and they are marked as such.
    expect(pending.map((c) => c.dependsOnSubstitute)).toEqual([false, true, true, true, true]);
  });

  it("a prompt emitted behind a stand-in is the same prompt once the real answers land", async () => {
    const partial = await run(recordedResponses().slice(0, 2));
    const full = await run(recordedResponses());
    expect(full.collector.calls.map((c) => c.promptHash)).toEqual(
      partial.collector.calls.map((c) => c.promptHash),
    );
    expect(promptDrift(full.collector.calls, {
      slug: "x",
      factsPath: "x",
      fixtureDir: "x",
      round: 1,
      updatedAt: "now",
      complete: false,
      calls: partial.collector.calls.map((c) => ({
        index: c.index,
        id: c.id,
        stage: c.stage,
        promptHash: c.promptHash,
        promptFile: "",
        systemFile: "",
        userFile: "",
        schemaFile: "",
        responseFile: "",
        schemaVerified: c.schemaVerified,
        dependsOnSubstitute: c.dependsOnSubstitute,
        answered: c.answered,
      })),
    })).toEqual([]);
  });

  it("the full set of responses completes the run and passes the QA gate", async () => {
    const { collector, result } = await run(recordedResponses());
    expect(pendingCalls(collector)).toHaveLength(0);
    expect(result?.pages).toHaveLength(6);
    expect(result?.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    expect(result?.costUsd).toBe(0);
  });

  it("stops rather than looping if the pipeline asks for more calls than the channel expects", async () => {
    const collector = createHandoffCollector({ responses: [], maxCalls: 0 });
    await expect(
      collector.provider.structured({
        stage: "plan",
        system: "s",
        user: "u",
        parse: (raw) => raw,
      }),
    ).rejects.toThrow(/stopped after 0 calls/);
  });
});

describe("ingest validation", () => {
  it("rejects an invalid response by file name and names the failing field path", async () => {
    const responses = recordedResponses();
    const bad = { ...(responses[1]?.value as Record<string, unknown>) };
    delete bad.metaDescription;
    responses[1] = { index: 2, file: "02-write-home.response.json", value: bad };

    let caught: HandoffResponseError | null = null;
    try {
      await run(responses);
    } catch (err) {
      caught = err as HandoffResponseError;
    }

    expect(caught).toBeInstanceOf(HandoffResponseError);
    expect(caught?.file).toBe("02-write-home.response.json");
    expect(caught?.callId).toBe("02-write-home");
    expect(caught?.issues.map((i) => i.path)).toContain("metaDescription");
    const printed = caught?.format() ?? "";
    expect(printed).toContain("02-write-home.response.json");
    expect(printed).toContain("at metaDescription");
    expect(printed).toContain("Nothing was recorded");
  });

  it("names a nested path, so a bad section inside a good page is findable", async () => {
    const responses = recordedResponses();
    const page = JSON.parse(JSON.stringify(responses[1]?.value)) as {
      sections: Array<{ kind: string }>;
    };
    page.sections[0] = { ...page.sections[0], kind: "not_a_section" } as { kind: string };
    responses[1] = { index: 2, file: "02-write-home.response.json", value: page };

    const caught = await run(responses).catch((err: unknown) => err as HandoffResponseError);
    expect(caught).toBeInstanceOf(HandoffResponseError);
    expect((caught as HandoffResponseError).issues.map((i) => i.path)).toContain("sections.0.kind");
  });

  it("a valid response is accepted and recorded in call order", async () => {
    const { collector } = await run(recordedResponses().slice(0, 2));
    const answered = answeredCalls(collector);
    expect(answered.map((c) => c.id)).toEqual(["01-plan", "02-write-home"]);
    expect(SitePlan.safeParse(collector.values.get(1)).success).toBe(true);
    expect(SitePage.safeParse(collector.values.get(2)).success).toBe(true);
  });

  it("tolerates a fenced block, because that is what a chat session prints", () => {
    const value = parseResponseText('```json\n{"a":1}\n```', "x.response.json", "01-plan");
    expect(value).toEqual({ a: 1 });
  });

  it("refuses an empty or non-JSON file with the file named", () => {
    expect(() => parseResponseText("   ", "01-plan.response.json", "01-plan")).toThrow(
      HandoffResponseError,
    );
    try {
      parseResponseText("Sure, here is the plan.", "01-plan.response.json", "01-plan");
    } catch (err) {
      expect((err as HandoffResponseError).format()).toContain("01-plan.response.json");
      expect((err as HandoffResponseError).format()).toContain("not JSON");
    }
  });
});

describe("the round on disk", () => {
  const tmp = () => mkdtempSync(join(tmpdir(), "northlight-handoff-"));

  it("writes one prompt and one request per pending call, plus a manifest", async () => {
    const dir = join(tmp(), "vandenberg-roofing");
    const { collector } = await run([]);
    const emitted = emitRound({
      dir,
      slug: "vandenberg-roofing",
      factsPath: join(ROOFING, "facts.json"),
      fixtureDir: ROOFING,
      calls: collector.calls,
      complete: false,
      guard: emitGuard(dir),
    });

    expect(emitted.written).toContain("01-plan.prompt.md");
    expect(emitted.written).toContain("01-plan.system.txt");
    expect(emitted.written).toContain("01-plan.user.txt");
    expect(emitted.manifest.round).toBe(1);

    const prompt = readFileSync(join(dir, "01-plan.prompt.md"), "utf8");
    expect(prompt).toContain("## System prompt");
    expect(prompt).toContain("## Response schema");
    expect(prompt).toContain("You plan the structure of a small local business website");
    expect(prompt).not.toContain("Warning: the schema");

    // The CLI files are the prompt strings themselves, byte for byte, so the
    // session receives what the API path would have sent.
    expect(readFileSync(join(dir, "01-plan.system.txt"), "utf8")).toBe(collector.calls[0]?.system);
    expect(readFileSync(join(dir, "01-plan.user.txt"), "utf8")).toBe(collector.calls[0]?.user);
    const script = readFileSync(join(dir, "answer.sh"), "utf8");
    expect(script).toContain("claude -p --system-prompt");
    expect(script).toContain("01-plan.response.json");
  });

  it("reads back a dropped response and reports files that match no prompt", async () => {
    const dir = join(tmp(), "vandenberg-roofing");
    const { collector } = await run([]);
    emitRound({
      dir,
      slug: "vandenberg-roofing",
      factsPath: join(ROOFING, "facts.json"),
      fixtureDir: ROOFING,
      calls: collector.calls,
      complete: false,
      guard: emitGuard(dir),
    });

    writeFileSync(
      join(dir, "01-plan.response.json"),
      readFileSync(join(ROOFING, "plan.json"), "utf8"),
      "utf8",
    );
    writeFileSync(join(dir, "typo-name.response.json"), "{}", "utf8");

    const manifest = readManifest(dir);
    const { responses, unknownFiles } = readResponses(dir, manifest);
    expect(responses).toHaveLength(1);
    expect(responses[0]?.index).toBe(1);
    expect(unknownFiles).toEqual(["typo-name.response.json"]);

    updateManifest(dir, [{ ...collector.calls[0]!, answered: true }], false);
    expect(readManifest(dir)?.calls[0]?.answered).toBe(true);
  });

  it("records the completed round as a fixture, at zero cost and marked as the handoff channel", async () => {
    const dir = join(tmp(), "recorded");
    const { collector, result } = await run(recordedResponses());
    const recorded = recordFixture({
      fixtureDir: dir,
      slug: "recorded",
      factsPath: join(ROOFING, "facts.json"),
      plan: result!.plan,
      pages: result!.pages,
      calls: collector.calls,
      qa: { passed: true, blockers: 0 },
    });

    expect(recorded.files.some((f) => f.endsWith("plan.json"))).toBe(true);
    expect(recorded.files.some((f) => f.endsWith(join("pages", "home.json")))).toBe(true);
    expect(recorded.files.some((f) => f.endsWith(join("pages", "roof-repair.json")))).toBe(true);

    const record = JSON.parse(readFileSync(join(dir, "handoff.json"), "utf8")) as {
      channel: string;
      costUsd: number;
      qaPassed: boolean;
      modelExpectation: { floor: string; freshContext: boolean };
      calls: unknown[];
    };
    expect(record.channel).toBe("handoff");
    expect(record.costUsd).toBe(0);
    expect(record.qaPassed).toBe(true);
    expect(record.modelExpectation.freshContext).toBe(true);
    expect(record.modelExpectation.floor).toContain("MODEL_WRITE");
    expect(record.calls).toHaveLength(7);

    expect(() =>
      recordFixture({
        fixtureDir: dir,
        slug: "recorded",
        factsPath: join(ROOFING, "facts.json"),
        plan: result!.plan,
        pages: result!.pages,
        calls: collector.calls,
        qa: { passed: true, blockers: 0 },
      }),
    ).toThrow(/never overwrites a recorded fixture/);
  });

  it("records claimsContract 2 when given, and the replay reader reads the fixture back as 2 (ADR-0026)", async () => {
    const root = tmp();
    const { collector, result } = await run(recordedResponses());
    recordFixture({
      fixtureDir: join(root, "contract-two"),
      slug: "contract-two",
      factsPath: join(ROOFING, "facts.json"),
      plan: result!.plan,
      pages: result!.pages,
      calls: collector.calls,
      qa: { passed: true, blockers: 0 },
      claimsContract: 2,
    });
    const record = JSON.parse(readFileSync(join(root, "contract-two", "handoff.json"), "utf8")) as Record<string, unknown>;
    expect(record.claimsContract).toBe(2);
    expect(claimsContractForChannel(FIXTURE_REPLAY_CHANNEL, { [DEMO_FIXTURE_ENV]: "contract-two" }, root)).toBe(2);
  });

  it("without claimsContract, handoff.json is byte for byte what it was and replays as 1", async () => {
    const { collector, result } = await run(recordedResponses());
    const record = (root: string, extra: { claimsContract?: 2 }) =>
      recordFixture({
        fixtureDir: join(root, "same-slug"),
        slug: "same-slug",
        factsPath: join(ROOFING, "facts.json"),
        plan: result!.plan,
        pages: result!.pages,
        calls: collector.calls,
        qa: { passed: true, blockers: 0 },
        ...extra,
      });
    const [without, withTwo] = [tmp(), tmp()];
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-09-30T12:00:00.000Z"));
      record(without, {});
      record(withTwo, { claimsContract: 2 });
    } finally {
      vi.useRealTimers();
    }
    const plain = readFileSync(join(without, "same-slug", "handoff.json"), "utf8");
    const two = readFileSync(join(withTwo, "same-slug", "handoff.json"), "utf8");
    // The pre-ADR-0026 key set, in its order: nothing added, nothing moved.
    expect(Object.keys(JSON.parse(plain) as object)).toEqual([
      "channel", "costUsd", "ms", "note", "slug", "recordedAt", "factsSource", "qaPassed", "modelExpectation", "calls",
    ]);
    expect(plain).not.toContain("claimsContract");
    // The only difference the field makes is its own line.
    expect(two.replace('  "claimsContract": 2,\n', "")).toBe(plain);
    expect(claimsContractForChannel(FIXTURE_REPLAY_CHANNEL, { [DEMO_FIXTURE_ENV]: "same-slug" }, without)).toBe(1);
  });

  it("records nothing when the QA gate failed, and offers no way around it", async () => {
    const dir = join(tmp(), "blocked");
    const { collector, result } = await run(recordedResponses());
    expect(() =>
      recordFixture({
        fixtureDir: dir,
        slug: "blocked",
        factsPath: join(ROOFING, "facts.json"),
        plan: result!.plan,
        pages: result!.pages,
        calls: collector.calls,
        qa: { passed: false, blockers: 2 },
      }),
    ).toThrow(/QA gate failed with 2 blocker\(s\). Nothing was recorded/);
    expect(existsSync(join(dir, "plan.json"))).toBe(false);
    expect(existsSync(join(dir, "handoff.json"))).toBe(false);
  });
});

/**
 * INV-21 and INV-22 at the write, not at the next test run.
 *
 * The fixture and handoff scan is a build gate over `__fixtures__/` and
 * `out/handoff/`, which means it fires after the prompt files exist and possibly
 * after a human has pasted one into a Claude session. That session is the
 * transmission the Maps terms name, so the window between the write and the test
 * is the whole problem. These pin the guard shut at both ends of the channel:
 * the emit that writes the prompts, and the read of the responses that come back.
 *
 * Nothing here carries a real marker. The positive cases are synthetic strings
 * in a temp directory outside the repository.
 */
describe("the emit refuses Google Maps content before it writes", () => {
  const tmp = () => mkdtempSync(join(tmpdir(), "northlight-handoff-scan-"));
  const MARKER = "https://maps.google.com/?cid=00000000000000000";

  it("lets a clean round through, prompts and all", async () => {
    const dir = join(tmp(), "clean");
    const { collector } = await run(recordedResponses().slice(0, 2));
    const emitted = emitRound({
      dir,
      slug: "clean",
      factsPath: join(ROOFING, "facts.json"),
      fixtureDir: ROOFING,
      calls: collector.calls,
      complete: false,
      guard: emitGuard(dir),
    });
    expect(emitted.written).toContain("03-write-roof-replacement.prompt.md");
    expect(emitted.written).toContain("answer.sh");
  });

  it("refuses the whole round when one prompt body carries a marker", async () => {
    const dir = join(tmp(), "refused");
    const { collector } = await run(recordedResponses().slice(0, 2));
    // A Places derived fact reaches the prompt through the user message. One
    // poisoned call out of five, to prove the refusal is not per file.
    const calls = collector.calls.map((c, i) =>
      i === 3 ? { ...c, user: `${c.user}\nprofileUrl: ${MARKER}` } : c,
    );

    expect(() =>
      emitRound({
        dir,
        slug: "refused",
        factsPath: join(ROOFING, "facts.json"),
        fixtureDir: ROOFING,
        calls,
        complete: false,
        guard: emitGuard(dir),
      }),
    ).toThrow(MapsContentRefusal);

    // Not one file, and not the directory either.
    expect(existsSync(dir)).toBe(false);
  });

  it("names the file, the class and both invariants, and says nothing was written", async () => {
    const dir = join(tmp(), "message");
    const { collector } = await run([]);
    const calls = collector.calls.map((c) => ({ ...c, user: `${c.user}\nprofileUrl: ${MARKER}` }));
    let caught: MapsContentRefusal | null = null;
    try {
      emitRound({
        dir,
        slug: "message",
        factsPath: join(ROOFING, "facts.json"),
        fixtureDir: ROOFING,
        calls,
        complete: false,
        guard: emitGuard(dir),
      });
    } catch (err) {
      caught = err as MapsContentRefusal;
    }

    expect(caught).toBeInstanceOf(MapsContentRefusal);
    const printed = caught?.format() ?? "";
    // The marker rides into three of the emitted files: the prompt a human
    // pastes, the user turn the CLI sends, and nothing else.
    expect(caught?.hits.map((h) => h.markerClass)).toContain("maps_uri");
    expect(printed).toContain("01-plan.prompt.md");
    expect(printed).toContain("01-plan.user.txt");
    expect(printed).toContain("[maps_uri]");
    expect(printed).toContain("INV-21");
    expect(printed).toContain("INV-22");
    expect(printed).toContain("Nothing was written and nothing was recorded");
    expect(printed).toContain("no flag that turns this scan");
  });

  it("refuses a response pasted back from a session with a marker in it", () => {
    const dir = join(tmp(), "response");
    mkdirSync(dir, { recursive: true });
    const target: Target = {
      slug: "response",
      factsPath: join(ROOFING, "facts.json"),
      fixtureDir: ROOFING,
      dir,
    };
    writeFileSync(join(dir, "01-plan.response.json"), `{ "theme": "ironwood" }\n`, "utf8");
    expect(() => guardRound(target)).not.toThrow();

    writeFileSync(
      join(dir, "02-write-home.response.json"),
      `{ "sections": [{ "kind": "map", "href": "${MARKER}" }] }\n`,
      "utf8",
    );
    const caught = (() => {
      try {
        guardRound(target);
        return null;
      } catch (err) {
        return err as MapsContentRefusal;
      }
    })();
    expect(caught).toBeInstanceOf(MapsContentRefusal);
    expect(caught?.format()).toContain("02-write-home.response.json");
    expect(caught?.format()).toContain("[maps_uri]");
  });

  it("refuses the round when the confirmed facts themselves carry a marker", () => {
    const dir = tmp();
    const factsPath = join(dir, "facts.json");
    writeFileSync(factsPath, `{ "placeReference": "ChIJN1t_tDeuEmsRUsoyG83frY4" }\n`, "utf8");
    expect(() =>
      guardRound({ slug: "seeded", factsPath, fixtureDir: dir, dir: join(dir, "round") }),
    ).toThrow(MapsContentRefusal);
  });
});

describe("the quality floor the prompt states", () => {
  it("names the configured write tier when there is one", () => {
    expect(describeModelFloor({ MODEL_WRITE: "claude-sonnet-5" })).toBe(
      "at least as capable as claude-sonnet-5, the configured MODEL_WRITE tier",
    );
  });

  it("still states a floor when the environment does not configure one", () => {
    const text = describeModelFloor({});
    expect(text).toContain("MODEL_WRITE");
    expect(text).toContain("never a small or fast one");
  });

  it("puts the model tier and the fresh context rule where the human reads them", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "northlight-handoff-")), "floor");
    const { collector } = await run([]);
    emitRound({
      dir,
      slug: "floor",
      factsPath: join(ROOFING, "facts.json"),
      fixtureDir: ROOFING,
      calls: collector.calls,
      complete: false,
      guard: emitGuard(dir),
    });

    const prompt = readFileSync(join(dir, "01-plan.prompt.md"), "utf8");
    expect(prompt).toContain("## Before you answer");
    expect(prompt).toContain("Use a strong model");
    expect(prompt).toContain("MODEL_WRITE");
    expect(prompt).toContain("Start a fresh session");
    expect(prompt).toContain("records nothing at all if either one fails");
    expect(readFileSync(join(dir, "answer.sh"), "utf8")).toContain("fresh context");
    expect(readFileSync(join(dir, "README.md"), "utf8")).toContain("no flag that changes");
  });
});

describe("the emitted schema", () => {
  it("carries the constraints a human answering the prompt has to respect", () => {
    const schema = toJsonSchema(SitePage) as {
      required: string[];
      properties: Record<string, { type?: string; minLength?: number; maxLength?: number }>;
    };
    expect(schema.required).toEqual(["path", "title", "metaDescription", "sections"]);
    expect(schema.properties.metaDescription?.minLength).toBe(50);
    expect(schema.properties.metaDescription?.maxLength).toBe(160);
  });

  it("treats optional and defaulted fields as absent-legal and keeps the default visible", () => {
    const schema = toJsonSchema(
      z.object({ a: z.string().optional(), b: z.array(z.string()).default([]), c: z.number().int() }),
    ) as { required: string[]; properties: Record<string, { default?: unknown; type?: string }> };
    expect(schema.required).toEqual(["c"]);
    expect(schema.properties.b?.default).toEqual([]);
    expect(schema.properties.c?.type).toBe("integer");
  });

  it("throws on a construct it does not know rather than printing a schema that is wrong", () => {
    expect(() => toJsonSchema(z.map(z.string(), z.string()))).toThrow(/does not handle ZodMap/);
  });
});
