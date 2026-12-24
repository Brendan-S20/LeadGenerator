import { describe, expect, it } from "vitest";
import { filesMagicLinkUseStore } from "@/app/_lib/accounts/magic-link-use";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { takeSlots } from "@/app/_lib/accounts/throttle";
import { optedIn, smsWorld } from "@/app/_lib/growth-sms/testing";
import { LEAD_FIELD_SPECS } from "@/lib/schemas/lead";
import { LEAD_HONEYPOT_FIELD, LEAD_TOKEN_FIELD } from "./contract";
import { defaultLeadPostDeps, handleLeadPost, LEAD_MAX_BODY_BYTES, type LeadPostDeps } from "./handler";
import type { LeadFormState } from "./eligibility";
import { inMemoryLeadStore, type LeadDeliveryStore, type LeadOwnerStore, type LeadStore } from "./store";
import { LEAD_TEXT_CONSENT_FIELD, LEAD_TEXT_CONSENT_VALUE } from "./text-consent";
import { issueLeadToken } from "./token";
import { readFileSync } from "node:fs";
import { LEAD_COPY, NOT_SENT_FIELD_COPY, NOT_SENT_MARKER, SENT_MARKER } from "./copy";

/**
 * `POST /_lead`, ADR-0028 decision 3, in the order the ADR fixes:
 * 404 before the body unless live; same Origin; urlencoded; 16 KB; honeypot;
 * time trap; throttles; zod. LL2-H1 (compliance ll2): "sent" renders only
 * after a row is stored; every path that stores nothing, bot traps included,
 * answers the not-sent page with the phone on record.
 */

const SECRET = "k".repeat(40);
const SLUG = "vandenberg-roofing";
const T0 = new Date("2026-10-01T12:00:00Z");
const LATER = new Date(T0.getTime() + 60_000);

function live(store: LeadStore & LeadDeliveryStore & LeadOwnerStore): LeadFormState {
  return {
    live: true,
    slug: SLUG,
    pack: "trades_replacement",
    fields: ["name", "phone", "email", "message", "town_or_zip"],
    secret: SECRET,
    store,
  };
}

function harness(opts: { state?: (store: LeadStore & LeadDeliveryStore & LeadOwnerStore) => LeadFormState; now?: Date } = {}) {
  const store = inMemoryLeadStore();
  const scheduled: Array<() => Promise<void>> = [];
  const delivered: Array<[string, string]> = [];
  const throttle = filesMagicLinkUseStore(mkdtempSync(join(tmpdir(), "nl-lead-throttle-")));
  let stateReads = 0;
  const deps: LeadPostDeps = {
    state: async () => {
      stateReads += 1;
      return (opts.state ?? live)(store);
    },
    now: () => opts.now ?? LATER,
    throttle: (rules) => takeSlots(rules, { now: opts.now ?? LATER, store: throttle }),
    business: async () => ({ name: "Vandenberg Roofing", phone: "(616) 555-0100" }),
    log: () => undefined,
    noticeVersion: () => "n".repeat(64),
    schedule: (task) => {
      scheduled.push(task);
    },
    deliver: async (slug, id) => {
      delivered.push([slug, id]);
    },
  };
  return { store, deps, reads: () => stateReads, scheduled, delivered };
}

function post(fields: Record<string, string>, headers: Record<string, string> = {}): Request {
  return new Request("http://vandenberg-roofing.customerready.app/_lead", {
    method: "POST",
    body: new URLSearchParams(fields).toString(),
    headers: {
      host: "vandenberg-roofing.customerready.app",
      origin: "http://vandenberg-roofing.customerready.app",
      "content-type": "application/x-www-form-urlencoded",
      "x-northlight-slug": SLUG,
      "x-forwarded-for": "203.0.113.9",
      ...headers,
    },
  });
}

const good = () => ({
  [LEAD_TOKEN_FIELD]: issueLeadToken(SLUG, SECRET, T0),
  name: "Ana Ruiz",
  phone: "(616) 555-0142",
  message: "Leak over the kitchen",
  town_or_zip: "49503",
});

describe("POST /_lead", () => {
  it("stores one row in site_leads for a real request and answers the sent page", async () => {
    const h = harness();
    const res = await handleLeadPost(post(good()), h.deps);
    expect(res.status).toBe(200);
    const body = await res.text();
    const text = body.replace(/<[^>]+>/g, "");
    expect(body).toContain(SENT_MARKER);
    expect(body).toContain('href="tel:6165550100"');
    expect(text).toContain("Your request is on its way to Vandenberg Roofing.");
    expect(text).toContain("If it&#39;s urgent, call Vandenberg Roofing at (616) 555-0100.");
    expect(body).toContain(LEAD_COPY.BACK_LINK);
    const rows = h.store.rows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      slug: SLUG,
      pack: "trades_replacement",
      name: "Ana Ruiz",
      phone: "(616) 555-0142",
      email: null,
      message: "Leak over the kitchen",
      extra: { town_or_zip: "49503" },
    });
    expect(rows[0]?.formVersion).toMatch(/^[0-9a-f]{64}$/);
    // No IP, no user agent, anywhere in what was stored.
    expect(JSON.stringify(rows)).not.toContain("203.0.113.9");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(res.headers.get("content-security-policy")).toContain("form-action 'none'");
  });

  it("404s before reading the body when the form is not live, and stores nothing", async () => {
    const h = harness({ state: () => ({ live: false, reason: "preview" }) });
    const req = post(good());
    const res = await handleLeadPost(req, h.deps);
    expect(res.status).toBe(404);
    expect(req.bodyUsed).toBe(false);
    expect(h.store.rows()).toEqual([]);
  });

  it("404s with no slug header, before any state read", async () => {
    const h = harness();
    const res = await handleLeadPost(post(good(), { "x-northlight-slug": "" }), h.deps);
    expect(res.status).toBe(404);
    expect(h.reads()).toBe(0);
  });

  it("404s a cross-origin post or one with no Origin, and stores nothing", async () => {
    const h = harness();
    expect((await handleLeadPost(post(good(), { origin: "https://evil.example" }), h.deps)).status).toBe(404);
    const noOrigin = post(good());
    const stripped = new Request(noOrigin.url, { method: "POST", body: new URLSearchParams(good()).toString(), headers: [...noOrigin.headers.entries()].filter(([k]) => k !== "origin") });
    expect((await handleLeadPost(stripped, h.deps)).status).toBe(404);
    expect(h.store.rows()).toEqual([]);
  });

  it("refuses a non-form body and one over 16 KB with not sent, storing nothing", async () => {
    const h = harness();
    expect(LEAD_MAX_BODY_BYTES).toBe(16_384);
    const json = await handleLeadPost(post(good(), { "content-type": "application/json" }), h.deps);
    expect(json.status).toBe(400);
    const big = await handleLeadPost(post({ ...good(), message: "x".repeat(17_000) }), h.deps);
    expect(big.status).toBe(400);
    expect(await big.text()).toContain(NOT_SENT_MARKER);
    expect(h.store.rows()).toEqual([]);
  });

  // The box counts characters; the body cap counts encoded bytes, nine for each of these characters (issue #941).
  it.each([
    ["Chinese", "\u6F0F"],
    ["Korean", "\uB204"],
    ["Hindi", "\u0930"],
  ])("stores a %s message as long as the box allows", async (_language, letter) => {
    const h = harness();
    const message = letter.repeat(LEAD_FIELD_SPECS.message.maxLength);
    const res = await handleLeadPost(post({ ...good(), message }), h.deps);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(SENT_MARKER);
    expect(h.store.rows()[0]?.message).toBe(message);
  });

  it("the body cap holds every field at its limit, in the widest characters", () => {
    const form = new URLSearchParams({ [LEAD_TOKEN_FIELD]: issueLeadToken(SLUG, SECRET, T0), [LEAD_HONEYPOT_FIELD]: "", [LEAD_TEXT_CONSENT_FIELD]: LEAD_TEXT_CONSENT_VALUE });
    for (const spec of Object.values(LEAD_FIELD_SPECS)) form.set(spec.key, "\u6F0F".repeat(spec.maxLength));
    expect(form.toString().length).toBeLessThanOrEqual(LEAD_MAX_BODY_BYTES);
  });

  it("LL2-H1: a filled honeypot, a missing or forged token: the not-sent page with the phone, nothing stored", async () => {
    const h = harness();
    const cases = [
      { ...good(), [LEAD_HONEYPOT_FIELD]: "http://spam.example" },
      { ...good(), [LEAD_TOKEN_FIELD]: "" },
      { ...good(), [LEAD_TOKEN_FIELD]: issueLeadToken("other-slug", SECRET, T0) },
    ];
    for (const fields of cases) {
      const res = await handleLeadPost(post(fields), h.deps);
      expect(res.status).toBe(400);
      const body = await res.text();
      expect(body).toContain(NOT_SENT_MARKER);
      expect(body).not.toContain(SENT_MARKER);
      expect(body).toContain("(616) 555-0100");
    }
    expect(h.store.rows()).toEqual([]);
  });

  it("LL2-H1, planted: a phone autofill that submits 1.5 seconds after the page loaded is told not sent, never sent", async () => {
    const h = harness();
    const autofill = { ...good(), [LEAD_TOKEN_FIELD]: issueLeadToken(SLUG, SECRET, new Date(LATER.getTime() - 1_500)), email: "ana@example.com" };
    const res = await handleLeadPost(post(autofill), h.deps);
    const body = await res.text();
    expect(body).toContain(NOT_SENT_MARKER);
    expect(body).toContain(LEAD_COPY.NOT_SENT_BODY);
    expect(body.replace(/<[^>]+>/g, "")).toContain("Please call Vandenberg Roofing at (616) 555-0100.");
    expect(body).not.toContain(LEAD_COPY.SENT_TITLE);
    expect(h.store.rows()).toEqual([]);
  });

  it("sets the sent and not sent pages in the published site's chrome, and still answers sent when the home cannot be read", async () => {
    const home = '<html><head><title>Home</title></head><body><header>H</header><main id="main"><p>hero</p></main><footer>F</footer></body></html>';
    const h = harness();
    const sent = await handleLeadPost(post(good()), { ...h.deps, home: async () => home });
    expect(sent.status).toBe(200);
    const sentBody = await sent.text();
    expect(sentBody).toContain(`<article class="legal-doc nl-result" ${SENT_MARKER}>`);
    expect(sentBody).toContain("<footer>F</footer>");
    const notSent = await handleLeadPost(post({ ...good(), phone: "nope" }), { ...h.deps, home: async () => home });
    expect(notSent.status).toBe(422);
    expect(await notSent.text()).toContain(`<article class="legal-doc nl-result" ${NOT_SENT_MARKER}>`);
    const h2 = harness();
    const fallback = await handleLeadPost(post(good()), { ...h2.deps, home: async () => { throw new Error("db down"); } });
    expect(fallback.status).toBe(200);
    expect(await fallback.text()).toContain(`<main ${SENT_MARKER}>`);
    expect(h2.store.rows()).toHaveLength(1);
  });

  it("never reads the home for a refusal", async () => {
    const h = harness();
    let reads = 0;
    const res = await handleLeadPost(post(good(), { origin: "https://evil.example" }), { ...h.deps, home: async () => { reads += 1; return null; } });
    expect(res.status).toBe(404);
    expect(reads).toBe(0);
  });

  it("LL2-H1: the sent page is built in exactly one place, after the insert returns", () => {
    const source = readFileSync(new URL("./handler.ts", import.meta.url), "utf8");
    const calls = source.split("sentPageHtml(").length - 1;
    expect(calls).toBe(1);
    expect(source.indexOf("await state.store.insertReturningId(")).toBeGreaterThan(0);
    expect(source.indexOf("sentPageHtml(")).toBeGreaterThan(source.indexOf("await state.store.insertReturningId("));
  });

  it("with no phone on record, not sent says to go back and try later", async () => {
    const h = harness();
    const res = await handleLeadPost(post({ ...good(), [LEAD_HONEYPOT_FIELD]: "x" }), { ...h.deps, business: async () => ({ name: "Vandenberg Roofing", phone: null }) });
    const body = await res.text();
    expect(body).toContain(LEAD_COPY.NOT_SENT_LATER);
    expect(body).not.toContain("Please call");
  });

  it("a token older than 24 hours is not sent, honestly: a real visitor with an old tab is told to call", async () => {
    const h = harness();
    const res = await handleLeadPost(post({ ...good(), [LEAD_TOKEN_FIELD]: issueLeadToken(SLUG, SECRET, new Date(LATER.getTime() - 25 * 3_600_000)) }), h.deps);
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain(NOT_SENT_MARKER);
    expect(body).toContain("(616) 555-0100");
    expect(h.store.rows()).toEqual([]);
  });

  it("a validation failure is not sent, with the phone on record", async () => {
    const h = harness();
    const res = await handleLeadPost(post({ ...good(), phone: "nope" }), h.deps);
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain(NOT_SENT_MARKER);
    expect(body).toContain("(616) 555-0100");
    expect(h.store.rows()).toEqual([]);
  });

  it("throttles at 3 an hour per visitor, keyed without storing the IP", async () => {
    const h = harness();
    for (let i = 0; i < 3; i += 1) expect((await handleLeadPost(post(good()), h.deps)).status).toBe(200);
    const fourth = await handleLeadPost(post(good()), h.deps);
    expect(fourth.status).toBe(429);
    expect(await fourth.text()).toContain(NOT_SENT_MARKER);
    // Another visitor is not held by the first one's limit.
    expect((await handleLeadPost(post(good(), { "x-forwarded-for": "198.51.100.4" }), h.deps)).status).toBe(200);
    expect(h.store.rows()).toHaveLength(4);
  });

  it("#908: three rejected sends use up nothing, and the corrected send is stored", async () => {
    const h = harness();
    for (let i = 0; i < 3; i += 1) expect((await handleLeadPost(post({ ...good(), phone: "abc" }), h.deps)).status).toBe(422);
    expect((await handleLeadPost(post(good()), h.deps)).status).toBe(200);
    expect(h.store.rows()).toHaveLength(1);
  });

  it("#908: rejected sends have their own cap of 10 an hour per visitor, which leaves the 3 real sends alone", async () => {
    const h = harness();
    const lines: string[] = [];
    const deps = { ...h.deps, log: (line: string) => lines.push(line) };
    const bad = () => post({ ...good(), phone: "abc" });
    for (let i = 0; i < 10; i += 1) expect((await handleLeadPost(bad(), deps)).status, String(i)).toBe(422);
    expect(lines).toEqual([]);
    expect((await handleLeadPost(bad(), deps)).status).toBe(429);
    // The log names the cap and nothing the visitor typed.
    expect(lines).toEqual(["[leads] cap reached (rejected); nothing stored"]);
    expect((await handleLeadPost(post({ ...good(), phone: "abc" }, { "x-forwarded-for": "198.51.100.4" }), deps)).status).toBe(422);
    for (let i = 0; i < 3; i += 1) expect((await handleLeadPost(post(good()), deps)).status).toBe(200);
    expect((await handleLeadPost(post(good()), deps)).status).toBe(429);
    expect(h.store.rows()).toHaveLength(3);
  });

  it("#908: of sends arriving at once, exactly 3 valid ones are stored and 10 rejected ones answered", async () => {
    const h = harness();
    const bad = Array.from({ length: 15 }, () => handleLeadPost(post({ ...good(), phone: "abc" }), h.deps));
    const valid = Array.from({ length: 8 }, () => handleLeadPost(post(good()), h.deps));
    const badStatuses = (await Promise.all(bad)).map((r) => r.status);
    const validStatuses = (await Promise.all(valid)).map((r) => r.status);
    expect(badStatuses.filter((s) => s === 422)).toHaveLength(10);
    expect(badStatuses.filter((s) => s === 429)).toHaveLength(5);
    expect(validStatuses.filter((s) => s === 200)).toHaveLength(3);
    expect(validStatuses.filter((s) => s === 429)).toHaveLength(5);
    expect(h.store.rows()).toHaveLength(3);
  });

  it("#908: rejected sends do not use up the business's 30 a day", async () => {
    const h = harness();
    const from = (i: number) => ({ "x-forwarded-for": `198.51.100.${i}` });
    for (let i = 0; i < 40; i += 1) await handleLeadPost(post({ ...good(), phone: "abc" }, from(i)), h.deps);
    for (let i = 0; i < 30; i += 1) {
      expect((await handleLeadPost(post(good(), from(i)), h.deps)).status, String(i)).toBe(200);
    }
    expect((await handleLeadPost(post(good(), from(200)), h.deps)).status).toBe(429);
    expect(h.store.rows()).toHaveLength(30);
  });

  const phoneLink = '<a href="tel:6165550100">(616) 555-0100</a>';
  const resultBody = (html: string) => /<h1>Request not sent<\/h1>([\s\S]*?)<p><a href="\/">/.exec(html)?.[1];
  const plainBody = `<p>Your request did not go through.</p><p>Please call Vandenberg Roofing at ${phoneLink}.</p>`;
  const truck = (store: LeadStore & LeadDeliveryStore & LeadOwnerStore): LeadFormState => ({ ...(live(store) as Extract<LeadFormState, { live: true }>), fields: ["name", "phone", "email", "message", "vehicle"] });

  it.each<[keyof typeof NOT_SENT_FIELD_COPY, Record<string, string>, string]>([
    ["name_missing", { name: "   " }, "Please go back and enter your name."],
    ["name_long", { name: "n".repeat(101) }, "Please go back and shorten your name to 100 characters or fewer."],
    ["phone", { phone: "" }, "Please go back and check your phone number."],
    ["phone", { phone: "123456" }, "Please go back and check your phone number."],
    ["phone", { phone: "1".repeat(33) }, "Please go back and check your phone number."],
    ["phone", { phone: "call me" }, "Please go back and check your phone number."],
    ["email", { email: "ana@nowhere" }, "Please go back and check your email address, or leave it blank."],
    ["email", { email: `${"a".repeat(250)}@b.co` }, "Please go back and check your email address, or leave it blank."],
    ["message_long", { message: "m".repeat(1001) }, "Please go back and shorten your message to 1,000 characters or fewer."],
    ["town_long", { town_or_zip: "t".repeat(61) }, "Please go back and shorten your town or ZIP to 60 characters or fewer."],
    ["vehicle_long", { vehicle: "v".repeat(101) }, "Please go back and shorten your year, make and model to 100 characters or fewer."],
  ])("#908 the 422 says why: %s %#", async (reason, patch, words) => {
    const h = harness(reason === "vehicle_long" ? { state: truck } : {});
    const res = await handleLeadPost(post({ ...good(), ...patch }), h.deps);
    expect(res.status).toBe(422);
    expect(resultBody(await res.text())).toBe(`<p>Your request did not go through.</p><p>${words}</p><p>Or call Vandenberg Roofing at ${phoneLink}.</p>`);
    expect(NOT_SENT_FIELD_COPY[reason]).toBe(words);
    expect(h.store.rows()).toEqual([]);
  });

  it("#908: 1,000 browser characters with line breaks are stored with LF; 1,001 get the message line", async () => {
    const typed = `${`${"m".repeat(99)}\n`.repeat(9)}${"m".repeat(100)}`;
    const h = harness();
    expect((await handleLeadPost(post({ ...good(), message: typed.replaceAll("\n", "\r\n") }), h.deps)).status).toBe(200);
    expect(h.store.rows()[0]?.message).toBe(typed);
    const over = await handleLeadPost(post({ ...good(), message: `${typed}m`.replaceAll("\n", "\r\n") }), h.deps);
    expect(over.status).toBe(422);
    expect(await over.text()).toContain(NOT_SENT_FIELD_COPY.message_long);
    expect(h.store.rows()).toHaveLength(1);
  });

  it("#908: only the first failing field in form order is named", async () => {
    const h = harness();
    const body = await (await handleLeadPost(post({ ...good(), phone: "abc", email: "x", message: "m".repeat(1001) }), h.deps)).text();
    expect(body).toContain(NOT_SENT_FIELD_COPY.phone);
    expect(body).not.toContain(NOT_SENT_FIELD_COPY.email);
    expect(body).not.toContain(NOT_SENT_FIELD_COPY.message_long);
  });

  it("#908: with no phone on record there is no line after the field's", async () => {
    const h = harness();
    const res = await handleLeadPost(post({ ...good(), phone: "abc" }), { ...h.deps, business: async () => ({ name: "Vandenberg Roofing", phone: null }) });
    expect(resultBody(await res.text())).toBe("<p>Your request did not go through.</p><p>Please go back and check your phone number.</p>");
  });

  it("#908: nothing typed is echoed, logged or stored on a refusal, in the site's chrome too", async () => {
    const home = '<html><head><title>Home</title></head><body><main id="main"></main></body></html>';
    const base = { name: "Zed Quill", phone: "616 555 0188", email: "zed@quill.example", message: "secret leak", town_or_zip: "Zeeland" };
    const bad: Array<Record<string, string>> = [
      { name: `Zed Quill<script>${"q".repeat(100)}` },
      { phone: "zz-5551234" },
      { email: "zz@zz" },
      { message: `secret ${"w".repeat(1000)}` },
      { town_or_zip: `Zeeland ${"t".repeat(61)}` },
    ];
    for (const patch of bad) {
      const h = harness();
      const lines: string[] = [];
      const res = await handleLeadPost(post({ ...good(), ...base, ...patch }), { ...h.deps, home: async () => home, log: (l) => lines.push(l) });
      expect(res.status).toBe(422);
      const body = await res.text();
      for (const value of ["Zed", "qqqq", "zz-", "zz@zz", "zed@", "555 0188", "secret", "wwww", "Zeeland", "tttt", "<script"]) expect(body, value).not.toContain(value);
      expect(lines).toEqual([]);
      expect(h.store.rows()).toEqual([]);
      expect(h.scheduled).toEqual([]);
    }
  });

  it("#908: bot, expired-token, unreadable, capped and store-failure pages are unchanged, even with a bad field", async () => {
    const h = harness();
    const bad = { ...good(), phone: "abc" };
    const same = async (res: Response, status: number) => {
      expect(res.status).toBe(status);
      const body = await res.text();
      expect(resultBody(body)).toBe(plainBody);
      expect(body).not.toContain("go back");
    };
    await same(await handleLeadPost(post({ ...bad, [LEAD_HONEYPOT_FIELD]: "x" }), h.deps), 400);
    await same(await handleLeadPost(post({ ...bad, [LEAD_TOKEN_FIELD]: issueLeadToken(SLUG, SECRET, new Date(LATER.getTime() - 25 * 3_600_000)) }), h.deps), 400);
    await same(await handleLeadPost(post(bad, { "content-type": "text/plain" }), h.deps), 400);
    for (let i = 0; i < 10; i += 1) await handleLeadPost(post(bad), h.deps);
    await same(await handleLeadPost(post(bad), h.deps), 429);
    const broken = { ...h.store, insertReturningId: async (): Promise<string> => { throw new Error("db down"); } };
    await same(await handleLeadPost(post(good()), { ...h.deps, state: async () => live(broken) }), 503);
  });

  it("throttles at 30 a day per tenant", async () => {
    const h = harness();
    for (let i = 0; i < 30; i += 1) {
      expect((await handleLeadPost(post(good(), { "x-forwarded-for": `198.51.100.${i}` }), h.deps)).status, String(i)).toBe(200);
    }
    expect((await handleLeadPost(post(good(), { "x-forwarded-for": "198.51.100.200" }), h.deps)).status).toBe(429);
    expect(h.store.rows()).toHaveLength(30);
  });

  it("refuses at 3000 stored in a day across the deployment, before taking a tenant slot", async () => {
    const h = harness();
    const full = { ...h.store, countAllSince: async () => 3000 };
    const res = await handleLeadPost(post(good()), { ...h.deps, state: async () => live(full) });
    expect(res.status).toBe(429);
    expect(h.store.rows()).toEqual([]);
  });

  it("a store failure is not sent, never a false sent", async () => {
    const h = harness();
    const broken = { ...h.store, insertReturningId: async (): Promise<string> => { throw new Error("db down"); } };
    const res = await handleLeadPost(post(good()), { ...h.deps, state: async () => live(broken) });
    expect(res.status).toBe(503);
    expect(await res.text()).toContain(NOT_SENT_MARKER);
  });

  it("LF3: a stored request schedules lead_received for that row after the response; a refusal schedules nothing", async () => {
    const h = harness();
    await handleLeadPost(post({ ...good(), phone: "nope" }), h.deps);
    await handleLeadPost(post({ ...good(), [LEAD_HONEYPOT_FIELD]: "x" }), h.deps);
    expect(h.scheduled).toEqual([]);
    const res = await handleLeadPost(post(good()), h.deps);
    expect(res.status).toBe(200);
    expect(h.scheduled).toHaveLength(1);
    expect(h.delivered).toEqual([]);
    await h.scheduled[0]!();
    const [row] = h.store.rows();
    expect(h.delivered).toEqual([[SLUG, row!.id]]);
  });

  it("a delivery that throws inside the scheduled task never reaches the visitor", async () => {
    const h = harness();
    const res = await handleLeadPost(post(good()), { ...h.deps, deliver: async () => { throw new Error("smtp down"); } });
    expect(res.status).toBe(200);
    await expect(h.scheduled[0]!()).resolves.toBeUndefined();
  });
});

describe("issue #68: the owner alert for a stored quote request", () => {
  async function setup() {
    const h = harness();
    const alerts = smsWorld({ leadCaptureLive: true });
    await optedIn(alerts, SLUG);
    const deps: LeadPostDeps = { ...h.deps, ownerAlerts: () => alerts.deps };
    const rows = async () => (await alerts.store.alerts(SLUG)).filter((r) => r.trigger !== "opt_in_confirmation");
    const afterResponse = async () => {
      for (const task of h.scheduled) await task();
    };
    return { h, alerts, deps, rows, afterResponse };
  }

  it("alerts the owner once, after the response, with the stored request's id", async () => {
    const s = await setup();
    expect((await handleLeadPost(post(good()), s.deps)).status).toBe(200);
    expect(s.alerts.sender.sent).toEqual([]);
    await s.afterResponse();
    expect(s.alerts.sender.sent).toHaveLength(1);
    expect(await s.rows()).toMatchObject([{ trigger: "form", triggerRef: s.h.delivered[0]![1], caller: null, status: "sent" }]);
  });

  it("a refused request or a failed store alerts nobody", async () => {
    const s = await setup();
    const refused = [
      post({ ...good(), [LEAD_HONEYPOT_FIELD]: "http://spam.example" }),
      post({ ...good(), [LEAD_TOKEN_FIELD]: "" }),
      post({ ...good(), phone: "nope" }),
      post(good(), { origin: "https://evil.example" }),
    ];
    for (const req of refused) expect((await handleLeadPost(req, s.deps)).status).not.toBe(200);
    const broken = { ...s.deps, state: async () => live({ ...s.h.store, insertReturningId: async () => { throw new Error("db down"); } }) };
    expect((await handleLeadPost(post(good()), broken)).status).toBe(503);
    await s.afterResponse();
    expect(s.h.scheduled).toEqual([]);
    expect(s.alerts.sender.sent).toEqual([]);
    expect(await s.rows()).toEqual([]);
  });

  it("with the flag false nothing is sent and nothing is recorded, and the store is not touched", async () => {
    const s = await setup();
    const untouched = new Proxy(s.alerts.store, { get: () => { throw new Error("alert store read"); } });
    const lines: string[] = [];
    await handleLeadPost(post(good()), { ...s.deps, log: (l) => lines.push(l), ownerAlerts: () => ({ ...s.alerts.deps, live: false, store: untouched }) });
    await s.afterResponse();
    expect(lines).toEqual([]);
    expect(s.alerts.sender.sent).toEqual([]);
    expect(await s.rows()).toEqual([]);
  });

  it("an alert that fails leaves the answer and the owner's email attempt as they were", async () => {
    const plain = harness();
    const expected = await handleLeadPost(post(good()), plain.deps);
    for (const ownerAlerts of [
      () => { throw new Error("not wired"); },
      (s: Awaited<ReturnType<typeof setup>>) => ({ ...s.alerts.deps, tenant: async () => { throw new Error("billing down"); } }),
    ]) {
      const s = await setup();
      const res = await handleLeadPost(post(good()), { ...s.deps, ownerAlerts: () => ownerAlerts(s) });
      expect(res.status).toBe(expected.status);
      expect(await res.text()).toBe(await expected.clone().text());
      await expect(s.afterResponse()).resolves.toBeUndefined();
      expect(s.h.delivered).toHaveLength(1);
    }
  });

  it("the production deps carry the alerts, with the flag false", () => {
    expect(defaultLeadPostDeps(post(good())).ownerAlerts?.().live).toBe(false);
  });
});
