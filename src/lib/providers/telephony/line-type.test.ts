import { describe, expect, it } from "vitest";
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

const answering = (type: unknown) => mockLookup({ line_type_intelligence: { type } });

describe("twilioLineType", () => {
  it("with live false refuses before any request", async () => {
    const t = answering("mobile");
    await expect(twilioLineType({ live: false, env: ENV, fetch: t.fetch }).lookup(PHONE)).rejects.toMatchObject({ kind: "disabled" });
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
    expect(await twilioLineType({ live: true, env: ENV, fetch: t.fetch }).lookup(PHONE)).toBe(expected);
    expect(t.urls).toEqual([`${TWILIO_LOOKUP_BASE}/PhoneNumbers/%2B15175550142?Fields=line_type_intelligence`]);
  });

  it("asks once a day per number, and again when there was no answer", async () => {
    let clock = 0;
    const t = answering("mobile");
    const lookup = twilioLineType({ live: true, env: ENV, fetch: t.fetch, now: () => clock });
    await lookup.lookup(PHONE);
    await lookup.lookup(PHONE);
    expect(t.urls).toHaveLength(1);
    clock = LINE_LOOKUP_CACHE_MS;
    await lookup.lookup(PHONE);
    expect(t.urls).toHaveLength(2);

    const silent = answering(null);
    const again = twilioLineType({ live: true, env: ENV, fetch: silent.fetch });
    await again.lookup(PHONE);
    await again.lookup(PHONE);
    expect(silent.urls).toHaveLength(2);
  });

  it("a Twilio error throws, so the caller counts it unknown", async () => {
    const t = mockLookup({ code: 20404 }, 404);
    await expect(twilioLineType({ live: true, env: ENV, fetch: t.fetch }).lookup(PHONE)).rejects.toMatchObject({ kind: "refused" });
  });

  it("refuses a number that is not a US E.164 number without asking", async () => {
    const t = answering("mobile");
    await expect(twilioLineType({ live: true, env: ENV, fetch: t.fetch }).lookup("+1../x" as E164)).rejects.toMatchObject({ kind: "invalid_request" });
    expect(t.urls).toEqual([]);
  });
});
