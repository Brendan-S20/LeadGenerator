import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Pinned to the files backend before any store module loads: the suppression
// list is the files store in a temp directory, and the unsubscribe route
// writes to the same one.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

import { POST as unsubscribe } from "@/app/api/unsubscribe/route";
import { unsubscribeComposeDeps } from "@/app/api/unsubscribe/token";
import { suppressionGate } from "@/app/_lib/suppression/store";
import { fakeDb, NORTH_ORG_NAME, type FakeDb } from "@/lib/providers/db";
import { composeOutbound, fakeOutboundEmailProvider, silentOutboundLogger, type OutboundOutboxRecord } from "@/lib/providers/outbound";
import { OUTBOUND_TEMPLATES } from "@/lib/providers/outbound/templates";
import { SAMPLE_FIXTURES } from "@/lib/pipeline/fixture-samples";
import { addReviewCustomers } from "./store";
import { memoryReviewMessageIds, type ReviewMessageIds } from "./message-ids";
import { businessAddressOf, defaultReviewRunDeps, reviewFromAddress, runReviewRequests, type ReviewRunDeps, type ReviewTenantContext } from "./run";

/**
 * Issue #65 acceptance, end to end on the fake transport: the owner adds
 * three customers; each gets one email with the right review link; one
 * reminder 7 days later unless they unsubscribed; an unsubscribe (through
 * the real route) stops mail to that address from every tenant; a
 * Foundation owner cannot add; nothing is ever sent twice.
 */

const SECRET = "review-run-test-unsubscribe-secret-0123456789";
const ORIGIN = "https://customerready.app";
const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-10-01T15:00:00.000Z");
const PLACE_A = "ChIJAAAAAAAAAAAAAAAAAAAAAAA";
const PLACE_B = "ChIJBBBBBBBBBBBBBBBBBBBBBBB";
const ENV = {
  REVIEW_REQUEST_FROM_ADDRESS: "reviews@send.askreviews.test",
  REVIEW_REQUEST_SENDING_DOMAIN: "send.askreviews.test",
  NORTHLIGHT_SMTP_FROM: "hello@customerready.app",
  OUTBOUND_POSTAL_ADDRESS: "The North, PO Box 4417, Grand Rapids, MI 49501",
  NORTHLIGHT_CONTROL_ORIGIN: ORIGIN,
};
const GROWTH = { state: "active", tier: "growth" } as const;

let dir: string;
let outbox: string;
let db: FakeDb;
let clock: Date;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-review-run-"));
  outbox = join(dir, "outbox");
  process.env.NORTHLIGHT_SUPPRESSION_DIR = join(dir, "suppression");
  process.env.OUTBOUND_UNSUBSCRIBE_SECRET = SECRET;
  process.env.OUTBOUND_POSTAL_ADDRESS = ENV.OUTBOUND_POSTAL_ADDRESS;
  db = fakeDb();
  const orgId = await db.organizations.getIdByName(NORTH_ORG_NAME);
  await db.tenants.insert({ orgId: orgId!, slug: "alpha-roofing" });
  await db.tenants.insert({ orgId: orgId!, slug: "bravo-plumbing" });
  db.setTenantPlaceId("alpha-roofing", PLACE_A);
  db.setTenantPlaceId("bravo-plumbing", PLACE_B);
  clock = T0;
  nextMailId = 0;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_SUPPRESSION_DIR;
  delete process.env.OUTBOUND_UNSUBSCRIBE_SECRET;
  delete process.env.OUTBOUND_POSTAL_ADDRESS;
});

const contexts: Record<string, Omit<ReviewTenantContext, "reviewUrl">> = {
  "alpha-roofing": { available: true, businessName: "Alpha Roofing", businessAddress: "40 Ottawa Ave NW, Grand Rapids, MI 49503", replyTo: "owner@alpha.test", prospect: { sample: false } },
  "bravo-plumbing": { available: true, businessName: "Bravo Plumbing", businessAddress: "12 Main St, Okemos, MI 48864", replyTo: "owner@bravo.test", prospect: { sample: false } },
};

/* One id counter per test, shared by every deps() call in it. A counter per
   call restarted at m000, so two runs racing over one outbox could write the
   same file name (same clock, same template, same id) and one email overwrote
   the other; whether they did depended on how the two runs interleaved (#548). */
let nextMailId = 0;

function deps(over: Partial<ReviewRunDeps> = {}): ReviewRunDeps {
  return {
    enabled: true,
    env: ENV,
    table: db.reviewCustomers,
    provider: fakeOutboundEmailProvider({
      gate: suppressionGate(),
      logger: silentOutboundLogger,
      outbox: { dir: outbox, now: () => clock, idFactory: () => `m${String(nextMailId++).padStart(3, "0")}` },
    }),
    tenant: async (slug) => {
      const base = contexts[slug];
      const placeId = await db.reviewCustomers.placeIdOf(slug);
      return base ? { ...base, reviewUrl: placeId ? `https://search.google.com/local/writereview?placeid=${placeId}` : null } : null;
    },
    compose: (input, origin) => composeOutbound(input, unsubscribeComposeDeps(origin)),
    now: () => clock,
    ...over,
  };
}

function mail(): OutboundOutboxRecord[] {
  let names: string[] = [];
  try {
    names = readdirSync(outbox).sort();
  } catch {
    return [];
  }
  return names.map((f) => JSON.parse(readFileSync(join(outbox, f), "utf8")) as OutboundOutboxRecord);
}

async function add(slug: string, people: [string, string][], subscription: { state: string; tier: string } = GROWTH) {
  return addReviewCustomers(
    slug,
    subscription as never,
    { customers: people.map(([name, email]) => ({ name, email })), source: "owner_single", statementChecked: true, statedBy: "acct_1" },
    { table: db.reviewCustomers, enabled: true, now: clock },
  );
}

async function clickUnsubscribe(record: OutboundOutboxRecord): Promise<number> {
  const url = new URL(record.footer.unsubscribeUrl);
  const req = new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "List-Unsubscribe=One-Click",
  });
  return (await unsubscribe(req)).status;
}

describe("review requests: the issue #65 acceptance", () => {
  it("three customers each get one request with the right link, then one reminder 7 days later, and never more", async () => {
    expect(await add("alpha-roofing", [["Ann Lee", "ann@example.com"], ["Bo Diaz", "bo@example.com"], ["Cy Park", "cy@example.com"]])).toEqual({
      ok: true,
      added: 3,
      duplicates: 0,
    });

    expect(await runReviewRequests(deps())).toEqual({ status: "ran", sent: 3, suppressed: 0, failed: 0, refused: 0, skipped: 0 });
    const first = mail();
    expect(first.map((m) => [m.to, m.template])).toEqual([
      ["ann@example.com", "review_request"],
      ["bo@example.com", "review_request"],
      ["cy@example.com", "review_request"],
    ]);
    for (const m of first) {
      expect(m.text).toContain(`Write a review on Google: https://search.google.com/local/writereview?placeid=${PLACE_A}`);
      expect(m.sender).toEqual({ fromName: "Alpha Roofing via CustomerReady", fromAddress: "reviews@send.askreviews.test", replyTo: "owner@alpha.test" });
      expect(m.footer.businessAddress).toBe("40 Ottawa Ave NW, Grand Rapids, MI 49503");
      expect(m.footer.adDisclosure).toBe("This email is an advertisement from Alpha Roofing, sent for them by CustomerReady, a product of The North.");
      expect(m.recipientSource).toBe("owner_customer");
      expect(m.footer.postalAddress).toBe(ENV.OUTBOUND_POSTAL_ADDRESS);
      expect(m.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    }
    // Same words for every customer but the greeting (INV-4).
    const body = (m: OutboundOutboxRecord, name: string) => m.text.replace(name, "NAME").replace(m.footer.unsubscribeUrl, "URL");
    expect(body(first[0]!, "Ann Lee")).toBe(body(first[1]!, "Bo Diaz"));

    // A second run the same hour, and runs through day 6, send nothing.
    expect(await runReviewRequests(deps())).toEqual({ status: "ran", sent: 0, suppressed: 0, failed: 0, refused: 0, skipped: 0 });
    clock = new Date(T0.getTime() + 6 * DAY);
    expect(await runReviewRequests(deps())).toEqual({ status: "ran", sent: 0, suppressed: 0, failed: 0, refused: 0, skipped: 0 });
    expect(mail()).toHaveLength(3);

    clock = new Date(T0.getTime() + 7 * DAY);
    expect(await runReviewRequests(deps())).toEqual({ status: "ran", sent: 3, suppressed: 0, failed: 0, refused: 0, skipped: 0 });
    const reminders = mail().slice(3);
    expect(reminders.map((m) => [m.to, m.template])).toEqual([
      ["ann@example.com", "review_reminder"],
      ["bo@example.com", "review_reminder"],
      ["cy@example.com", "review_reminder"],
    ]);

    for (const days of [8, 14, 30, 60]) {
      clock = new Date(T0.getTime() + days * DAY);
      await runReviewRequests(deps());
    }
    expect(mail()).toHaveLength(6);
    // Adding the same people again sends nothing new.
    expect(await add("alpha-roofing", [["Ann Lee", "ANN@example.com"]])).toEqual({ ok: true, added: 0, duplicates: 1 });
    await runReviewRequests(deps());
    expect(mail()).toHaveLength(6);
  });

  it("an unsubscribe stops the reminder, and stops mail to that address from every tenant", async () => {
    await add("alpha-roofing", [["Ann Lee", "ann@example.com"], ["Bo Diaz", "bo@example.com"]]);
    await runReviewRequests(deps());
    const annRequest = mail().find((m) => m.to === "ann@example.com")!;

    // Ann uses her mail client's one-click unsubscribe on Alpha's email.
    expect(await clickUnsubscribe(annRequest)).toBe(200);

    // Bravo, a different business, adds Ann a day later: refused at the send call.
    clock = new Date(T0.getTime() + 1 * DAY);
    await add("bravo-plumbing", [["Ann Lee", "Ann@Example.com"], ["Dee Moss", "dee@example.com"]]);
    expect(await runReviewRequests(deps())).toEqual({ status: "ran", sent: 1, suppressed: 1, failed: 0, refused: 0, skipped: 0 });

    // A week after Alpha's request: Bo gets a reminder, Ann does not.
    clock = new Date(T0.getTime() + 7 * DAY);
    expect(await runReviewRequests(deps())).toEqual({ status: "ran", sent: 1, suppressed: 1, failed: 0, refused: 0, skipped: 0 });

    const toAnn = mail().filter((m) => m.to === "ann@example.com");
    expect(toAnn.map((m) => m.template)).toEqual(["review_request"]);
    const alpha = await db.reviewCustomers.list("alpha-roofing");
    expect(alpha.find((r) => r.email === "ann@example.com")).toMatchObject({ requestOutcome: "sent", reminderOutcome: "suppressed" });
    expect(alpha.find((r) => r.email === "bo@example.com")).toMatchObject({ requestOutcome: "sent", reminderOutcome: "sent" });
    const bravo = await db.reviewCustomers.list("bravo-plumbing");
    expect(bravo.find((r) => r.email === "ann@example.com")).toMatchObject({ requestOutcome: "suppressed", reminderAt: null });
  });

  it("a Foundation owner cannot add, and a tenant whose plan lapsed sends nothing", async () => {
    expect(await add("alpha-roofing", [["Ann Lee", "ann@example.com"]], { state: "active", tier: "foundation" })).toEqual({ ok: false, reason: "unavailable" });
    expect(await add("alpha-roofing", [["Ann Lee", "ann@example.com"]], { state: "canceled", tier: "growth" })).toEqual({ ok: false, reason: "unavailable" });
    expect(await db.reviewCustomers.list("alpha-roofing")).toEqual([]);

    await add("bravo-plumbing", [["Ann Lee", "ann@example.com"]]);
    const lapsed = deps({ tenant: async () => ({ ...contexts["bravo-plumbing"]!, available: false, reviewUrl: `https://search.google.com/local/writereview?placeid=${PLACE_B}` }) });
    expect(await runReviewRequests(lapsed)).toEqual({ status: "ran", sent: 0, suppressed: 0, failed: 0, refused: 0, skipped: 1 });
    expect(mail()).toEqual([]);
    expect((await db.reviewCustomers.list("bravo-plumbing"))[0]!.requestAt).toBeNull();
  });

  it("sends nothing without a Place ID, for a sample record, or with the flag off", async () => {
    await add("alpha-roofing", [["Ann Lee", "ann@example.com"]]);
    db.setTenantPlaceId("alpha-roofing", null);
    expect(await runReviewRequests(deps())).toMatchObject({ status: "ran", sent: 0, skipped: 1 });
    db.setTenantPlaceId("alpha-roofing", PLACE_A);
    const sample = deps({ tenant: async () => ({ ...contexts["alpha-roofing"]!, prospect: { sample: true }, reviewUrl: `https://search.google.com/local/writereview?placeid=${PLACE_A}` }) });
    expect(await runReviewRequests(sample)).toMatchObject({ status: "ran", sent: 0, skipped: 1 });
    expect(await runReviewRequests(deps({ enabled: false }))).toEqual({ status: "disabled" });
    expect(mail()).toEqual([]);
  });

  it("records each accepted send's Message-ID and recipient, and a failing record never changes the outcome (#65)", async () => {
    await add("alpha-roofing", [["Ann Lee", "ann@example.com"], ["Bo Diaz", "bo@example.com"]]);
    const seen: string[] = [];
    const messages = memoryReviewMessageIds();
    const spy: ReviewMessageIds = {
      recipientOf: messages.recipientOf,
      purgeBefore: messages.purgeBefore,
      record: async (slug, id, step, messageId, recipient) => {
        seen.push(recipient);
        if (recipient === "bo@example.com") throw new Error("store down");
        return messages.record(slug, id, step, messageId, recipient);
      },
    };
    expect(await runReviewRequests(deps({ messages: spy }))).toEqual({ status: "ran", sent: 2, suppressed: 0, failed: 0, refused: 0, skipped: 0 });
    expect(seen).toEqual(["ann@example.com", "bo@example.com"]);
    const ann = mail().find((m) => m.to === "ann@example.com")!;
    expect(await messages.recipientOf(`<${ann.messageId}>`)).toBe("ann@example.com");
  });

  it("records nothing with the flag off", async () => {
    await add("alpha-roofing", [["Ann Lee", "ann@example.com"]]);
    const messages = memoryReviewMessageIds();
    const record = vi.spyOn(messages, "record");
    await runReviewRequests(deps({ enabled: false, messages }));
    expect(record).not.toHaveBeenCalled();
  });

  it("ships with the flag false: the default deps send nothing and report disabled", async () => {
    const shipped = defaultReviewRunDeps();
    expect(shipped.enabled).toBe(false);
    expect(await runReviewRequests({ ...shipped, provider: fakeOutboundEmailProvider({ gate: suppressionGate(), logger: silentOutboundLogger }) })).toEqual({ status: "disabled" });
  });

  it("skips a sample slug before any claim, whatever its context says (issue #43, SG1)", async () => {
    const orgId = await db.organizations.getIdByName(NORTH_ORG_NAME);
    const slug = SAMPLE_FIXTURES[0]!.slug;
    await db.tenants.insert({ orgId: orgId!, slug });
    await add(slug, [["Ann Lee", "ann@example.com"]]);
    const liar = deps({ tenant: async () => ({ ...contexts["alpha-roofing"]!, reviewUrl: `https://search.google.com/local/writereview?placeid=${PLACE_A}` }) });
    expect(await runReviewRequests(liar)).toMatchObject({ status: "ran", sent: 0, skipped: 1 });
    expect((await db.reviewCustomers.list(slug))[0]!.requestAt).toBeNull();
    expect(mail()).toEqual([]);
  });

  it("refuses to run without a sender, a from address off the transactional domain, a postal address, or an origin", async () => {
    await add("alpha-roofing", [["Ann Lee", "ann@example.com"]]);
    expect(await runReviewRequests(deps({ provider: null }))).toEqual({ status: "not_configured", why: "sender" });
    expect(await runReviewRequests(deps({ env: { ...ENV, REVIEW_REQUEST_FROM_ADDRESS: "" } }))).toEqual({ status: "not_configured", why: "from_address" });
    expect(await runReviewRequests(deps({ env: { ...ENV, REVIEW_REQUEST_FROM_ADDRESS: "reviews@customerready.app", REVIEW_REQUEST_SENDING_DOMAIN: "customerready.app" } }))).toEqual({
      status: "not_configured",
      why: "from_address",
    });
    expect(await runReviewRequests(deps({ env: { ...ENV, OUTBOUND_POSTAL_ADDRESS: "" } }))).toEqual({ status: "not_configured", why: "postal_address" });
    expect(await runReviewRequests(deps({ env: { ...ENV, NORTHLIGHT_CONTROL_ORIGIN: "" } }))).toEqual({ status: "not_configured", why: "origin" });
    expect(mail()).toEqual([]);
    expect((await db.reviewCustomers.list("alpha-roofing"))[0]!.requestAt).toBeNull();
  });

  it("the owner can cancel the reminder until it is claimed, and a canceled reminder never goes", async () => {
    await add("alpha-roofing", [["Ann Lee", "ann@example.com"], ["Bo Diaz", "bo@example.com"]]);
    await runReviewRequests(deps());
    const [ann, bo] = await db.reviewCustomers.list("alpha-roofing");
    expect(await db.reviewCustomers.cancelReminder("bravo-plumbing", ann!.id, clock)).toBe(false);
    expect(await db.reviewCustomers.cancelReminder("alpha-roofing", ann!.id, clock)).toBe(true);
    expect(await db.reviewCustomers.cancelReminder("alpha-roofing", ann!.id, clock)).toBe(false);
    clock = new Date(T0.getTime() + 7 * DAY);
    expect(await runReviewRequests(deps())).toEqual({ status: "ran", sent: 1, suppressed: 0, failed: 0, refused: 0, skipped: 0 });
    expect(mail().filter((m) => m.template === "review_reminder").map((m) => m.to)).toEqual(["bo@example.com"]);
    expect(await db.reviewCustomers.cancelReminder("alpha-roofing", bo!.id, clock)).toBe(false);
  });

  it("skips a business with no postal address in its facts", async () => {
    await add("alpha-roofing", [["Ann Lee", "ann@example.com"]]);
    const noAddress = deps({ tenant: async () => ({ ...contexts["alpha-roofing"]!, businessAddress: null, reviewUrl: `https://search.google.com/local/writereview?placeid=${PLACE_A}` }) });
    expect(await runReviewRequests(noAddress)).toMatchObject({ status: "ran", sent: 0, skipped: 1 });
    expect(mail()).toEqual([]);
  });

  it("a failed send is recorded once and not retried", async () => {
    await add("alpha-roofing", [["Ann Lee", "ann@example.com"]]);
    const broken = deps({ provider: { kind: "outbound", live: false, send: async () => Promise.reject(new Error("smtp down")) } });
    expect(await runReviewRequests(broken)).toEqual({ status: "ran", sent: 0, suppressed: 0, failed: 1, refused: 0, skipped: 0 });
    expect(await runReviewRequests(deps())).toEqual({ status: "ran", sent: 0, suppressed: 0, failed: 0, refused: 0, skipped: 0 });
    expect((await db.reviewCustomers.list("alpha-roofing"))[0]).toMatchObject({ requestOutcome: "failed" });
    expect(mail()).toEqual([]);
  });

  it("a name the composer refuses is counted as refused, never claimed, and does not hide a real failure", async () => {
    await add("alpha-roofing", [["Bad Name", "bad@example.com"], ["Ann Lee", "ann@example.com"]]);
    const refusing = deps({
      compose: (input, origin) => ("customerName" in input.data && input.data.customerName === "Bad Name" ? Promise.reject(new Error("refused name")) : composeOutbound(input, unsubscribeComposeDeps(origin))),
    });
    expect(await runReviewRequests(refusing)).toEqual({ status: "ran", sent: 1, suppressed: 0, failed: 0, refused: 1, skipped: 0 });
    const rows = await db.reviewCustomers.list("alpha-roofing");
    expect(rows.find((r) => r.name === "Bad Name")).toMatchObject({ requestAt: null, requestOutcome: null });
    // Unclaimed, so the next hour counts it again; a real send failure beside it is still counted as failed.
    const both = deps({
      compose: refusing.compose,
      provider: { kind: "outbound", live: false, send: async () => Promise.reject(new Error("smtp down")) },
    });
    await add("alpha-roofing", [["Cy Moe", "cy@example.com"]]);
    expect(await runReviewRequests(both)).toEqual({ status: "ran", sent: 0, suppressed: 0, failed: 1, refused: 1, skipped: 0 });
  });

  it("an unapproved template holds only its own emails, unclaimed, and the approved one still goes", async () => {
    await add("alpha-roofing", [["Ann Lee", "ann@example.com"]]);
    const base = deps();
    await runReviewRequests(base);
    clock = new Date(T0.getTime() + 7 * DAY);
    await add("alpha-roofing", [["Bo Diaz", "bo@example.com"]]);
    // One outbox across both runs, marked live so the approval guard applies. Only the reminder's words are approved: the request template is held back as a placeholder for this test.
    const live = deps({ provider: { kind: "outbound", live: true, send: base.provider!.send } });
    const request = OUTBOUND_TEMPLATES.review_request as unknown as { copyStatus: string };
    const before = request.copyStatus;
    request.copyStatus = "placeholder_pending_growth_review";
    try {
      expect(await runReviewRequests(live)).toEqual({ status: "ran", sent: 1, suppressed: 0, failed: 0, refused: 0, skipped: 1 });
      expect((await db.reviewCustomers.list("alpha-roofing")).find((c) => c.email === "bo@example.com")!.requestAt).toBeNull();
      // Only the held one is left: the run says why nothing could go.
      expect(await runReviewRequests(live)).toEqual({ status: "not_configured", why: "copy" });
    } finally {
      request.copyStatus = before;
    }
  });

  it("two runs racing over the same due rows send each email once", async () => {
    await add("alpha-roofing", [["Ann Lee", "ann@example.com"], ["Bo Diaz", "bo@example.com"]]);
    // Each send yields first, so the two runs always interleave: one claims a row
    // and waits to send while the other claims the next. Without it the outcome
    // rode on scheduling, which is what made this test flaky under load (#548).
    const slowDeps = (): ReviewRunDeps => {
      const d = deps();
      const real = d.provider!;
      return { ...d, provider: { ...real, send: async (...a: Parameters<typeof real.send>) => { await new Promise((r) => setTimeout(r, 5)); return real.send(...a); } } };
    };
    const results = await Promise.all([runReviewRequests(slowDeps()), runReviewRequests(slowDeps())]);
    expect(results.reduce((n, r) => n + (r.status === "ran" ? r.sent : 0), 0)).toBe(2);
    expect(mail()).toHaveLength(2);
  });
});

describe("reviewFromAddress (INV-8, compliance gate 6)", () => {
  const ok = { REVIEW_REQUEST_FROM_ADDRESS: " Reviews@Send.AskReviews.app ", REVIEW_REQUEST_SENDING_DOMAIN: "send.askreviews.app", NORTHLIGHT_SMTP_FROM: "hello@customerready.app" };
  it("is the configured address on exactly the one review domain", () => {
    expect(reviewFromAddress(ok)).toBe("reviews@send.askreviews.app");
    expect(reviewFromAddress({ ...ok, REVIEW_REQUEST_SENDING_DOMAIN: "" })).toBeNull();
    expect(reviewFromAddress({ ...ok, REVIEW_REQUEST_FROM_ADDRESS: "reviews@other.askreviews.app" })).toBeNull();
    expect(reviewFromAddress({})).toBeNull();
  });
  it("refuses when the transactional sender is unset or shares the registered domain", () => {
    expect(reviewFromAddress({ ...ok, NORTHLIGHT_SMTP_FROM: "" })).toBeNull();
    expect(reviewFromAddress({ ...ok, NORTHLIGHT_SMTP_FROM: "hello@mail.askreviews.app" })).toBeNull();
    expect(reviewFromAddress({ ...ok, REVIEW_REQUEST_FROM_ADDRESS: "r@send.customerready.app", REVIEW_REQUEST_SENDING_DOMAIN: "send.customerready.app" })).toBeNull();
  });
  it("refuses when a cold prospecting domain shares the registered domain", () => {
    expect(reviewFromAddress({ ...ok, OUTBOUND_PROSPECT_DOMAINS: "try-customerready.com, go.askreviews.app" })).toBeNull();
    expect(reviewFromAddress({ ...ok, OUTBOUND_PROSPECT_DOMAINS: "try-customerready.com" })).toBe("reviews@send.askreviews.app");
  });
});

describe("businessAddressOf", () => {
  it("is one line from the four confirmed parts, or null when any is missing", () => {
    expect(businessAddressOf({ street: "40 Ottawa Ave NW", city: "Grand Rapids", region: "MI", postalCode: "49503" })).toBe("40 Ottawa Ave NW, Grand Rapids, MI 49503");
    expect(businessAddressOf({ city: "Grand Rapids", region: "MI", postalCode: "49503" })).toBeNull();
  });
});
