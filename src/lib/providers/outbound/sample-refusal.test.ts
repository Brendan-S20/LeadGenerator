/**
 * INV-10 SG1 on the outbound send path (docs/03, ruling 2026-09-29, sprint
 * kk): "every claim, checkout, publish, photo link, transactional and
 * outbound path refuses a flagged record, by test". `send()` refuses a
 * sample first, before any check, any suppression read and any transport
 * call; a real prospect's send is unchanged.
 *
 * Every one of the six recorded samples is loaded through the pipeline's own
 * loader, so the facts under test are the facts the gallery serves.
 *
 * Mutation proof, run 2026-09-29: deleting the `refuseSample(prospect,
 * "outbound")` line in `send.ts` turns the sample cases here red (the gate is
 * asked and the transport delivers); the rest of the outbound suite stays green.
 */

import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SAMPLE_FIXTURES, loadSampleFixture } from "@/lib/pipeline/fixture-samples";
import { SampleRecordRefusal } from "@/lib/schemas/sample";
import { BusinessFacts } from "@/lib/schemas/site";
import { composeOutbound, type ComposeDeps } from "./compose";
import { isOutboundError } from "./errors";
import type { OutboundLogRecord } from "./log";
import { createOutboundEmailProvider } from "./send";
import type { OutboundMessage, OutboundProspect, OutboundSendArgs, SuppressionGate } from "./types";

const composeDeps: ComposeDeps = {
  unsubscribeToken: (email) => createHmac("sha256", "test-only-outbound-unsubscribe-secret").update(email).digest("base64url"),
  unsubscribeOrigin: "https://app.customerready.test",
  env: { OUTBOUND_POSTAL_ADDRESS: "The North, PO Box 4417, Grand Rapids, MI 49501" },
};
const sender = { fromName: "CustomerReady", fromAddress: "hello@try-customerready.test", replyTo: "brendan@try-customerready.test" };

const compose = (to: string) =>
  composeOutbound({ template: "preview_invite", to, data: { previewUrl: "https://prospect.customerready.app/?t=abc123", sender } }, composeDeps);

const REAL = BusinessFacts.parse(
  JSON.parse(readFileSync(join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing/facts.json"), "utf8")),
);

/**
 * The loaded facts, typed as the prospect they are. `BusinessFacts.sample` is
 * optional in the schema, so the type alone cannot say a loaded sample carries
 * it; this asserts it at runtime instead of casting past it.
 */
function flagged<T extends { readonly sample?: boolean }>(facts: T): T & OutboundProspect {
  if (typeof facts.sample !== "boolean") throw new Error("test setup: these facts carry no boolean sample flag");
  return facts as T & OutboundProspect;
}

/** Counts every suppression read and every delivery, so "before" is measured, not assumed. */
function rig(options: { live?: boolean; suppressed?: string[] } = {}) {
  const asked: string[] = [];
  const delivered: OutboundMessage[] = [];
  const logs: OutboundLogRecord[] = [];
  const gate: SuppressionGate = {
    async isSuppressed(email) {
      asked.push(email);
      return (options.suppressed ?? []).includes(email);
    },
  };
  const provider = createOutboundEmailProvider({
    gate,
    logger: (r) => logs.push(r),
    transport: {
      name: "counting-stub",
      live: options.live ?? false,
      async deliver(message) {
        delivered.push(message);
        return { messageId: `m${delivered.length}` };
      },
    },
  });
  return { provider, asked, delivered, logs };
}

describe("INV-10 SG1: outbound send() refuses a sample before anything else", () => {
  it("the six gallery samples are all flagged, so the flag is the whole test", () => {
    for (const { slug } of SAMPLE_FIXTURES) expect(loadSampleFixture(slug).facts.sample, slug).toBe(true);
  });

  for (const { slug } of SAMPLE_FIXTURES) {
    for (const live of [false, true]) {
      it(`${slug} (${live ? "live" : "fake"} transport): SampleRecordRefusal("outbound"), no suppression read, no delivery`, async () => {
        const { facts } = loadSampleFixture(slug);
        const { provider, asked, delivered, logs } = rig({ live });
        const message = await compose(facts.email ?? "office@example.com");

        const thrown = await provider.send({ message, recipientSource: "owner_provided", prospect: flagged(facts) }).then(
          () => null,
          (err: unknown) => err,
        );

        expect(thrown).toBeInstanceOf(SampleRecordRefusal);
        expect((thrown as SampleRecordRefusal).path).toBe("outbound");
        expect(asked).toEqual([]);
        expect(delivered).toEqual([]);
        expect(logs.map((l) => l.outcome)).toEqual(["refused_sample"]);
      });
    }
  }

  it("is first: a sample is refused even when every later check would also refuse", async () => {
    const { provider, asked, delivered } = rig({ live: true });
    const args = { message: {} as OutboundMessage, recipientSource: "scraped" as never, prospect: { sample: true } };
    await expect(provider.send(args)).rejects.toBeInstanceOf(SampleRecordRefusal);
    expect(asked).toEqual([]);
    expect(delivered).toEqual([]);
  });

  it("is also first against an address the suppression list holds", async () => {
    const { provider, asked, logs } = rig({ suppressed: ["owner@w.test"] });
    const message = await compose("owner@w.test");
    await expect(provider.send({ message, recipientSource: "owner_provided", prospect: { sample: true } })).rejects.toBeInstanceOf(SampleRecordRefusal);
    expect(asked).toEqual([]);
    expect(logs.map((l) => l.outcome)).toEqual(["refused_sample"]);
  });
});

describe("a real prospect's send is unchanged", () => {
  const prospects: Array<[string, OutboundProspect]> = [
    ["sample: false", { sample: false }],
    ["a real fixture's full facts carrying sample: false", { ...REAL, sample: false }],
  ];

  for (const [label, prospect] of prospects) {
    it(`${label}: the gate is asked once, then the transport delivers`, async () => {
      const { provider, asked, delivered, logs } = rig();
      const result = await provider.send({ message: await compose(" Owner@W.test "), recipientSource: "own_site_crawl", prospect });
      expect(result).toEqual({ sent: true, messageId: "m1" });
      expect(asked).toEqual(["owner@w.test"]);
      expect(delivered).toHaveLength(1);
      expect(logs.map((l) => l.outcome)).toEqual(["sent"]);
    });

    it(`${label}: a suppressed address still resolves to the typed refusal, nothing delivered`, async () => {
      const { provider, asked, delivered } = rig({ suppressed: ["owner@w.test"] });
      const result = await provider.send({ message: await compose("owner@w.test"), recipientSource: "own_site_crawl", prospect });
      expect(result).toEqual({ sent: false, reason: "suppressed" });
      expect(asked).toEqual(["owner@w.test"]);
      expect(delivered).toEqual([]);
    });

    it(`${label}, live transport: the flag check passes, so the next step (placeholder copy) is what refuses`, async () => {
      const { provider, asked, delivered } = rig({ live: true });
      const err = await provider.send({ message: await compose("owner@w.test"), recipientSource: "own_site_crawl", prospect }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(isOutboundError(err) && err.kind).toBe("copy_not_approved");
      expect(asked).toEqual([]);
      expect(delivered).toEqual([]);
    });
  }
});

describe("O-SG1: the sample flag is a required boolean", () => {
  it("`prospect: {}` does not compile (tsc proves these lines, not vitest)", () => {
    const args: OutboundSendArgs = {
      message: {} as OutboundMessage,
      recipientSource: "owner_provided",
      // @ts-expect-error O-SG1: a prospect without a boolean `sample` is not an OutboundProspect.
      prospect: {},
    };
    // Nor does a flagless record, which is what a real record's stored facts are today.
    // @ts-expect-error O-SG1: `BusinessFacts.sample` is optional, so the parsed facts alone are not a prospect.
    const fromFacts: OutboundProspect = REAL;
    expect([args.prospect, fromFacts]).toHaveLength(2);
  });

  /**
   * Under a live transport, anything without a boolean flag is refused
   * invalid_request after the compose, source and address checks and before
   * the copy check, the gate and delivery (the INV-25 order). "An empty
   * record" sat on the sending side before O-SG1; it is here now.
   */
  const refused: Array<[string, unknown]> = [
    ["an empty record", {}],
    ["a real fixture's full facts (no flag)", REAL],
    ["sample: undefined", { sample: undefined }],
    ["sample: null", { sample: null }],
    ['sample: "false"', { sample: "false" }],
    ["sample: 0", { sample: 0 }],
    ["null", null],
    ["a bare slug string", "vandenberg-roofing"],
  ];

  for (const [label, prospect] of refused) {
    it(`live transport: ${label} fails invalid_request, no suppression read, no delivery`, async () => {
      const { provider, asked, delivered, logs } = rig({ live: true });
      const args = { message: await compose("owner@w.test"), recipientSource: "owner_provided", prospect } as unknown as OutboundSendArgs;
      const err = await provider.send(args).then(
        () => null,
        (e: unknown) => e,
      );
      expect(isOutboundError(err) && err.kind).toBe("invalid_request");
      expect(asked).toEqual([]);
      expect(delivered).toEqual([]);
      expect(logs.map((l) => [l.outcome, l.errorKind])).toEqual([["failed", "invalid_request"]]);
    });
  }

  it("the flag check sits after the compose check: an uncomposed message with an empty record fails not_composed", async () => {
    const { provider, asked } = rig({ live: true });
    const args = { message: {} as OutboundMessage, recipientSource: "owner_provided", prospect: {} } as unknown as OutboundSendArgs;
    const err = await provider.send(args).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isOutboundError(err) && err.kind).toBe("not_composed");
    expect(asked).toEqual([]);
  });

  it("the fake reaches no inbox, so an empty record (by cast) still sends there, behind the gate", async () => {
    const { provider, asked, delivered } = rig();
    const args = { message: await compose("owner@w.test"), recipientSource: "owner_provided", prospect: {} } as unknown as OutboundSendArgs;
    expect(await provider.send(args)).toEqual({ sent: true, messageId: "m1" });
    expect(asked).toEqual(["owner@w.test"]);
    expect(delivered).toHaveLength(1);
  });
});

describe("a live transport will not carry a send that names no prospect", () => {
  it("a cast that drops the prospect fails invalid_request before the gate or delivery", async () => {
    const { provider, asked, delivered, logs } = rig({ live: true });
    const args = { message: await compose("owner@w.test"), recipientSource: "owner_provided" } as unknown as OutboundSendArgs;
    const err = await provider.send(args).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isOutboundError(err) && err.kind).toBe("invalid_request");
    expect(asked).toEqual([]);
    expect(delivered).toEqual([]);
    expect(logs.map((l) => [l.outcome, l.errorKind])).toEqual([["failed", "invalid_request"]]);
  });

  it("the fake reaches no inbox, so a cast without one still sends there, behind the gate", async () => {
    const { provider, asked, delivered } = rig();
    const args = { message: await compose("owner@w.test"), recipientSource: "owner_provided" } as unknown as OutboundSendArgs;
    expect(await provider.send(args)).toEqual({ sent: true, messageId: "m1" });
    expect(asked).toEqual(["owner@w.test"]);
    expect(delivered).toHaveLength(1);
  });
});
