import { describe, expect, it } from "vitest";
import { filesMagicLinkUseStore } from "@/app/_lib/accounts/magic-link-use";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { takeSlots } from "@/app/_lib/accounts/throttle";
import { LEAD_HONEYPOT_FIELD, LEAD_TOKEN_FIELD } from "./contract";
import { handleLeadPost, LEAD_MAX_BODY_BYTES, type LeadPostDeps } from "./handler";
import type { LeadFormState } from "./eligibility";
import { inMemoryLeadStore, type LeadStore } from "./store";
import { issueLeadToken } from "./token";
import { NOT_SENT_MARKER, SENT_MARKER } from "./copy";

/**
 * `POST /_lead`, ADR-0028 decision 3, in the order the ADR fixes:
 * 404 before the body unless live; same Origin; urlencoded; 8 KB; honeypot;
 * time trap; throttles; zod. A bot failure gets the "sent" page and stores
 * nothing; a validation failure gets "not sent" with the phone on record.
 */

const SECRET = "k".repeat(40);
const SLUG = "vandenberg-roofing";
const T0 = new Date("2026-10-01T12:00:00Z");
const LATER = new Date(T0.getTime() + 60_000);

function live(store: LeadStore): LeadFormState {
  return {
    live: true,
    slug: SLUG,
    pack: "trades_replacement",
    fields: ["name", "phone", "email", "message", "town_or_zip"],
    secret: SECRET,
    store,
  };
}

function harness(opts: { state?: (store: LeadStore) => LeadFormState; now?: Date } = {}) {
  const store = inMemoryLeadStore();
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
  };
  return { store, deps, reads: () => stateReads };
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
    expect(body).toContain(SENT_MARKER);
    expect(body).toContain("Vandenberg Roofing");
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

  it("refuses a non-form body and one over 8 KB with not sent, storing nothing", async () => {
    const h = harness();
    expect(LEAD_MAX_BODY_BYTES).toBe(8192);
    const json = await handleLeadPost(post(good(), { "content-type": "application/json" }), h.deps);
    expect(json.status).toBe(400);
    const big = await handleLeadPost(post({ ...good(), message: "x".repeat(9000) }), h.deps);
    expect(big.status).toBe(400);
    expect(await big.text()).toContain(NOT_SENT_MARKER);
    expect(h.store.rows()).toEqual([]);
  });

  it("a filled honeypot, a missing or forged token, or a 2 second fill: the sent page, nothing stored", async () => {
    const h = harness();
    const cases = [
      { ...good(), [LEAD_HONEYPOT_FIELD]: "http://spam.example" },
      { ...good(), [LEAD_TOKEN_FIELD]: "" },
      { ...good(), [LEAD_TOKEN_FIELD]: issueLeadToken("other-slug", SECRET, T0) },
      { ...good(), [LEAD_TOKEN_FIELD]: issueLeadToken(SLUG, SECRET, new Date(LATER.getTime() - 2_000)) },
    ];
    for (const fields of cases) {
      const res = await handleLeadPost(post(fields), h.deps);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(SENT_MARKER);
    }
    expect(h.store.rows()).toEqual([]);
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
    const full: LeadStore = { ...h.store, countAllSince: async () => 3000 };
    const res = await handleLeadPost(post(good()), { ...h.deps, state: async () => live(full) });
    expect(res.status).toBe(429);
    expect(h.store.rows()).toEqual([]);
  });

  it("a store failure is not sent, never a false sent", async () => {
    const h = harness();
    const broken: LeadStore = { ...h.store, insert: async () => { throw new Error("db down"); } };
    const res = await handleLeadPost(post(good()), { ...h.deps, state: async () => live(broken) });
    expect(res.status).toBe(503);
    expect(await res.text()).toContain(NOT_SENT_MARKER);
  });
});
