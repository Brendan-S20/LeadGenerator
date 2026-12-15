import { describe, expect, it, vi } from "vitest";
import { LINE_LOOKUP_CACHE_MS, TWILIO_LOOKUP_BASE, twilioLineType } from "./line-type";
import type { E164 } from "./types";

/** Issue #68: the carrier lookup against a mock Twilio. Nothing here reaches Twilio. */

const ENV = { TWILIO_ACCOUNT_SID: "AC" + "a".repeat(32), TWILIO_AUTH_TOKEN: "fake-main-token-0123456789" };
const PHONE = "+15175550142" as E164;

function mockLookup(body: unknown, status = 200) {
  const urls: string[] = [];
  const fetch = async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  return { urls, fetch };
}

const yes = async () => true;
const answering = (type: unknown) => mockLookup({ line_type_intelligence: { type } });

describe("twilioLineType", () => {
  it("with live false refuses before any request", async () => {
    const t = answering("mobile");
    await expect(twilioLineType({ live: false, env: ENV, fetch: t.fetch, reserve: yes }).lookup(PHONE, "kent-plumbing")).rejects.toMatchObject({ kind: "disabled" });
    expect(t.urls).toEqual([]);
  });

  it.each([
    ["mobile", "mobile"],
    ["landline", "landline"],
    ["fixedVoip", "voip"],
    ["nonFixedVoip", "voip"],
    ["tollFree", "unknown"],
    ["constructor", "unknown"],
    [null, "unknown"],
  ])("maps %s to %s", async (answer, expected) => {
    const t = answering(answer);
    expect(await twilioLineType({ live: true, env: ENV, fetch: t.fetch, reserve: yes }).lookup(PHONE, "kent-plumbing")).toBe(expected);
    expect(t.urls).toEqual([`${TWILIO_LOOKUP_BASE}/PhoneNumbers/%2B15175550142?Fields=line_type_intelligence`]);
  });

  it("asks once a day per number, and again when there was no answer", async () => {
    let clock = 0;
    const t = answering("mobile");
    const lookup = twilioLineType({ live: true, env: ENV, fetch: t.fetch, now: () => clock, reserve: yes });
    await lookup.lookup(PHONE, "kent-plumbing");
    await lookup.lookup(PHONE, "kent-plumbing");
    expect(t.urls).toHaveLength(1);
    clock = LINE_LOOKUP_CACHE_MS;
    await lookup.lookup(PHONE, "kent-plumbing");
    expect(t.urls).toHaveLength(2);

    const silent = answering(null);
    const again = twilioLineType({ live: true, env: ENV, fetch: silent.fetch, reserve: yes });
    await again.lookup(PHONE, "kent-plumbing");
    await again.lookup(PHONE, "kent-plumbing");
    expect(silent.urls).toHaveLength(2);
  });

  it("a Twilio error throws, so the caller counts it unknown", async () => {
    const t = mockLookup({ code: 20404 }, 404);
    await expect(twilioLineType({ live: true, env: ENV, fetch: t.fetch, reserve: yes }).lookup(PHONE, "kent-plumbing")).rejects.toMatchObject({ kind: "refused" });
  });

  it("refuses a number that is not a US E.164 number without asking", async () => {
    const t = answering("mobile");
    await expect(twilioLineType({ live: true, env: ENV, fetch: t.fetch, reserve: yes }).lookup("+1../x" as E164, "kent-plumbing")).rejects.toMatchObject({ kind: "invalid_request" });
    expect(t.urls).toEqual([]);
  });

  it("takes a slot for the tenant before the request, once per request", async () => {
    const t = answering("mobile");
    const order: string[] = [];
    const reserve = vi.fn(async (slug: string) => {
      order.push(`reserve:${slug}:${t.urls.length}`);
      return true;
    });
    const lookup = twilioLineType({ live: true, env: ENV, fetch: t.fetch, reserve });
    await lookup.lookup(PHONE, "kent-plumbing");
    await lookup.lookup(PHONE, "kent-plumbing");
    expect(order).toEqual(["reserve:kent-plumbing:0"]);
    expect(t.urls).toHaveLength(1);
  });

  it("no slot, or a counter that throws: unknown and no request", async () => {
    const t = answering("mobile");
    expect(await twilioLineType({ live: true, env: ENV, fetch: t.fetch, reserve: async () => false }).lookup(PHONE, "a")).toBe("unknown");
    const boom = async (): Promise<boolean> => {
      throw new Error("counter down");
    };
    expect(await twilioLineType({ live: true, env: ENV, fetch: t.fetch, reserve: boom }).lookup(PHONE, "a")).toBe("unknown");
    expect(t.urls).toEqual([]);
  });

  it("counts a timeout, an error and a null answer, and never refunds", async () => {
    const reserve = vi.fn(async () => true);
    const failing = twilioLineType({ live: true, env: ENV, fetch: async () => { throw new Error("timeout"); }, reserve });
    await expect(failing.lookup(PHONE, "a")).rejects.toBeTruthy();
    const refused = twilioLineType({ live: true, env: ENV, fetch: mockLookup({ code: 1 }, 500).fetch, reserve });
    await expect(refused.lookup(PHONE, "a")).rejects.toBeTruthy();
    await twilioLineType({ live: true, env: ENV, fetch: answering(null).fetch, reserve }).lookup(PHONE, "a");
    expect(reserve).toHaveBeenCalledTimes(3);
  });

  it("an invalid number and a flag-off adapter take no slot", async () => {
    const reserve = vi.fn(async () => true);
    const t = answering("mobile");
    await expect(twilioLineType({ live: true, env: ENV, fetch: t.fetch, reserve }).lookup("+1../x" as E164, "a")).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(twilioLineType({ live: false, env: {}, fetch: t.fetch, reserve }).lookup(PHONE, "a")).rejects.toMatchObject({ kind: "disabled" });
    expect(reserve).not.toHaveBeenCalled();
    expect(t.urls).toEqual([]);
  });
});
