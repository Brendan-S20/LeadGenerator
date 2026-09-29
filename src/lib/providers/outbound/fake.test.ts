import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { composeOutbound, type ComposeDeps } from "./compose";
import { isOutboundError, type OutboundErrorKind } from "./errors";
import { fakeOutboundEmailProvider } from "./fake";
import { silentOutboundLogger, type OutboundLogRecord } from "./log";
import { normalizeEmail } from "./normalize";
import type { OutboundOutboxRecord } from "./outbox";
import { createOutboundEmailProvider } from "./send";
import type { OutboundTemplateInput } from "./templates";
import type { OutboundMessage, OutboundProspect, RecipientSource, SuppressionGate } from "./types";

const hmac = (email: string) => createHmac("sha256", "test-only-outbound-unsubscribe-secret").update(email).digest("base64url");
const composeDeps: ComposeDeps = {
  unsubscribeToken: hmac,
  unsubscribeOrigin: "https://app.customerready.test",
  env: { OUTBOUND_POSTAL_ADDRESS: "The North, PO Box 4417, Grand Rapids, MI 49501" },
};
const sender = { fromName: "CustomerReady", fromAddress: "hello@try-customerready.test", replyTo: "brendan@try-customerready.test" };

/** A real prospect's SG1 view: the flag present and false (O-SG1: it is a required boolean). */
const PROSPECT: OutboundProspect = { sample: false };

function invite(to: string): OutboundTemplateInput {
  return { template: "preview_invite", to, data: { previewUrl: "https://woodward.customerready.app/?t=abc123", sender } };
}

/**
 * A deliberately dumb gate: exact string membership, no normalization of its
 * own. If `send()` did not normalize before asking, the casing test below
 * would pass the address straight through.
 */
function setGate(initial: string[] = []): SuppressionGate & { list: Set<string>; asked: string[] } {
  const list = new Set(initial);
  const asked: string[] = [];
  return {
    list,
    asked,
    async isSuppressed(email) {
      asked.push(email);
      return list.has(email);
    },
  };
}

function rejectsWith(kind: OutboundErrorKind) {
  return (err: unknown) => isOutboundError(err) && err.kind === kind;
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-outbound-outbox-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const outboxFiles = () => readdirSync(dir);

describe("normalizeEmail", () => {
  it("trims and lowercases, nothing cleverer", () => {
    expect(normalizeEmail("  User@X.com \n")).toBe("user@x.com");
    expect(normalizeEmail("first.last+tag@Gmail.com")).toBe("first.last+tag@gmail.com");
    expect(normalizeEmail("")).toBe("");
  });
});

describe("fakeOutboundEmailProvider: construction", () => {
  it("cannot be built without a suppression gate", () => {
    expect(() => fakeOutboundEmailProvider({ gate: null as never })).toThrow(/SuppressionGate/);
    expect(() => fakeOutboundEmailProvider({ gate: {} as never })).toThrow(/SuppressionGate/);
    expect(() => fakeOutboundEmailProvider(undefined as never)).toThrow(/SuppressionGate/);
    // @ts-expect-error the gate is a required option; there is no overload without it.
    expect(() => fakeOutboundEmailProvider({ outbox: { dir } })).toThrow(/SuppressionGate/);
  });
});

describe("fakeOutboundEmailProvider: send", () => {
  it("sends a clean address and writes one TEST-marked JSON file with the footer and source", async () => {
    const logs: OutboundLogRecord[] = [];
    const outbound = fakeOutboundEmailProvider({ gate: setGate(), outbox: { dir }, logger: (r) => logs.push(r) });
    const message = await composeOutbound(invite("owner@woodwardplumbing.test"), composeDeps);

    const result = await outbound.send({ message, recipientSource: "own_site_crawl", prospect: PROSPECT });

    expect(result.sent).toBe(true);
    const files = outboxFiles();
    expect(files).toHaveLength(1);
    const record = JSON.parse(readFileSync(join(dir, files[0] as string), "utf8")) as OutboundOutboxRecord;
    expect(record.marker).toBe("TEST");
    expect(record.to).toBe("owner@woodwardplumbing.test");
    expect(record.recipientSource).toBe("own_site_crawl");
    expect(record.copyStatus).toBe("placeholder_pending_growth_review");
    expect(record.footer.unsubscribeUrl).toBe(message.footer.unsubscribeUrl);
    if (result.sent) expect(record.messageId).toBe(result.messageId);

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ outcome: "sent", toDomain: "woodwardplumbing.test", recipientSource: "own_site_crawl" });
    const logged = JSON.stringify(logs);
    expect(logged).not.toContain("owner@");
    expect(logged).not.toContain(hmac("owner@woodwardplumbing.test"));
  });

  it("returns the typed refusal for a suppressed address, and nothing lands in the outbox", async () => {
    const logs: OutboundLogRecord[] = [];
    const outbound = fakeOutboundEmailProvider({ gate: setGate(["user@x.com"]), outbox: { dir }, logger: (r) => logs.push(r) });
    const message = await composeOutbound(invite("user@x.com"), composeDeps);

    const result = await outbound.send({ message, recipientSource: "owner_provided", prospect: PROSPECT });

    expect(result).toEqual({ sent: false, reason: "suppressed" });
    expect(outboxFiles()).toHaveLength(0);
    expect(logs.map((l) => l.outcome)).toEqual(["refused_suppressed"]);
    expect(JSON.stringify(logs)).not.toContain("user@x.com");
  });

  it("refuses 'User@X.com ' when 'user@x.com' is suppressed: the gate is asked the normalized address", async () => {
    const gate = setGate(["user@x.com"]);
    const outbound = fakeOutboundEmailProvider({ gate, outbox: { dir } });
    const message = await composeOutbound(invite("User@X.com "), composeDeps);

    const result = await outbound.send({ message, recipientSource: "operator_verified", prospect: PROSPECT });

    expect(result).toEqual({ sent: false, reason: "suppressed" });
    expect(gate.asked).toEqual(["user@x.com"]);
    expect(outboxFiles()).toHaveLength(0);
  });

  it("refuses a re-send after an opt-out between sends", async () => {
    const gate = setGate();
    const outbound = fakeOutboundEmailProvider({ gate, outbox: { dir } });

    const first = await outbound.send({ message: await composeOutbound(invite("owner@w.test"), composeDeps), recipientSource: "own_site_crawl", prospect: PROSPECT });
    expect(first.sent).toBe(true);

    gate.list.add("owner@w.test");

    const second = await outbound.send({ message: await composeOutbound(invite("Owner@W.test"), composeDeps), recipientSource: "own_site_crawl", prospect: PROSPECT });
    expect(second).toEqual({ sent: false, reason: "suppressed" });
    expect(outboxFiles()).toHaveLength(1);
  });

  it("fails closed when the gate throws, hangs, or answers with a non-boolean", async () => {
    const message = await composeOutbound(invite("owner@w.test"), composeDeps);
    const gates: SuppressionGate[] = [
      { isSuppressed: async () => Promise.reject(new Error("store down")) },
      { isSuppressed: () => new Promise<boolean>(() => {}) },
      { isSuppressed: async () => "no" as unknown as boolean },
      { isSuppressed: async () => undefined as unknown as boolean },
    ];
    for (const gate of gates) {
      const outbound = fakeOutboundEmailProvider({ gate, outbox: { dir }, gateTimeoutMs: 20 });
      await expect(outbound.send({ message, recipientSource: "own_site_crawl", prospect: PROSPECT })).rejects.toSatisfy(
        rejectsWith("suppression_unavailable"),
      );
    }
    expect(outboxFiles()).toHaveLength(0);
  });

  it("refuses a recipient source outside the closed enum, before asking the gate", async () => {
    const gate = setGate();
    const outbound = fakeOutboundEmailProvider({ gate, outbox: { dir } });
    const message = await composeOutbound(invite("owner@w.test"), composeDeps);

    // @ts-expect-error "unknown" is not a RecipientSource. A list row whose origin nobody can name cannot be mailed.
    const unknownSource: RecipientSource = "unknown";
    for (const recipientSource of [unknownSource, "purchased_list", undefined] as unknown as RecipientSource[]) {
      await expect(outbound.send({ message, recipientSource, prospect: PROSPECT })).rejects.toSatisfy(rejectsWith("invalid_request"));
    }
    expect(gate.asked).toHaveLength(0);
    expect(outboxFiles()).toHaveLength(0);
  });

  it("refuses any message composeOutbound did not build: a literal, a cast, or a spread copy with the footer stripped", async () => {
    const outbound = fakeOutboundEmailProvider({ gate: setGate(), outbox: { dir } });
    const real = await composeOutbound(invite("owner@w.test"), composeDeps);
    const forgeries = [
      { template: "preview_invite", to: "owner@w.test", subject: "Hi", html: "<p>hi</p>" } as unknown as OutboundMessage,
      { ...real } as OutboundMessage,
      { ...real, footer: { ...real.footer, postalAddress: "" } } as OutboundMessage,
      JSON.parse(JSON.stringify(real)) as OutboundMessage,
    ];
    for (const message of forgeries) {
      await expect(outbound.send({ message, recipientSource: "own_site_crawl", prospect: PROSPECT })).rejects.toSatisfy(rejectsWith("not_composed"));
    }
    expect(outboxFiles()).toHaveLength(0);
  });
});

describe("the shared send path", () => {
  it("a live transport refuses placeholder copy before the gate or delivery", async () => {
    const gate = setGate();
    let delivered = 0;
    const outbound = createOutboundEmailProvider({
      gate,
      transport: { name: "live-stub", live: true, deliver: async () => ({ messageId: String(++delivered) }) },
    });
    const message = await composeOutbound(invite("owner@w.test"), composeDeps);

    await expect(outbound.send({ message, recipientSource: "owner_provided", prospect: PROSPECT })).rejects.toSatisfy(rejectsWith("copy_not_approved"));
    expect(delivered).toBe(0);
    expect(gate.asked).toHaveLength(0);
  });

  it("any transport sits behind the gate: a suppressed address never reaches deliver", async () => {
    let delivered = 0;
    const outbound = createOutboundEmailProvider({
      gate: setGate(["owner@w.test"]),
      logger: silentOutboundLogger,
      transport: { name: "counting-stub", live: false, deliver: async () => ({ messageId: String(++delivered) }) },
    });
    const message = await composeOutbound(invite("owner@w.test"), composeDeps);
    expect(await outbound.send({ message, recipientSource: "owner_provided", prospect: PROSPECT })).toEqual({ sent: false, reason: "suppressed" });
    expect(delivered).toBe(0);
  });
});
