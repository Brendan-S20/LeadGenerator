import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTransport } from "nodemailer";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Issues #469 and #65: review request emails end to end on the database path
 * (DATA_BACKEND=postgres). The owner uploads a CSV through the /account
 * action, the hourly cron handler sends through the fake mailer, a recipient
 * uses the unsubscribe link, and the reminder fires 7 days later.
 *
 * Runs twice: always against the in-memory Db behind the same store modules,
 * and against real Postgres plus PostgREST when the scratch cluster is
 * configured (docs/11-running-locally.md).
 *
 * The review link goes straight to Google and nothing records a click on it,
 * so the test reads the link out of the email and never opens it. The one
 * link click the product records is the unsubscribe.
 */

// Before any store module loads: each reads DATA_BACKEND once.
const state = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return { previous, sessionId: "" };
});

// The code flag stays false; only this file sees it on.
vi.mock("@/app/_lib/review-requests/flag", () => ({ REVIEW_REQUESTS_ENABLED: true }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (state.sessionId ? { value: state.sessionId } : undefined) }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));

import { getOrCreateAccount } from "@/app/_lib/accounts/store";
import { createSession } from "@/app/_lib/accounts/session";
import { loadSubscription, saveSubscription } from "@/app/_lib/billing/store";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { saveProspect } from "@/app/_lib/sites/store";
import { appendSuppression, isSuppressed, suppressionGate } from "@/app/_lib/suppression/store";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { handleReviewRequestCron, defaultReviewCronDeps } from "@/app/api/cron/review-requests/handler";
import { GET as unsubscribePage, POST as unsubscribe } from "@/app/api/unsubscribe/route";
import { cancelReviewReminderAction, uploadReviewCustomersAction } from "@/app/control/account/review-request-actions";
import { reviewMessage, ReviewRequestsSection } from "@/app/control/account/review-requests";
import { fakeDb } from "@/lib/providers/db";
import { fakeOutboundEmailProvider, silentOutboundLogger, type OutboundOutboxRecord, type ReviewSmtpClient, type ReviewSmtpMail } from "@/lib/providers/outbound";
import { OUTBOUND_TEMPLATES } from "@/lib/providers/outbound/templates";
import { BusinessFacts } from "@/lib/schemas/site";
import { defaultReviewRunDeps, reviewOutboundProvider, runReviewRequests } from "./run";
import { ownerReviewView } from "./store";

const SLUG = "vandenberg-roofing";
const OWNER = "owner@vandenberg.example";
const PLACE_ID = "ChIJN1t_tDeuEmsRUsoyG83frY4";
const REVIEW_LINK = `https://search.google.com/local/writereview?placeid=${PLACE_ID}`;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const AUTH = "Bearer e2e-cron-secret";
const ENV = {
  CRON_SECRET: "e2e-cron-secret",
  REVIEW_REQUEST_FROM_ADDRESS: "reviews@send.askreviews.test",
  REVIEW_REQUEST_SENDING_DOMAIN: "send.askreviews.test",
  NORTHLIGHT_SMTP_FROM: "hello@customerready.app",
  OUTBOUND_POSTAL_ADDRESS: "The North, PO Box 4417, Grand Rapids, MI 49501",
  OUTBOUND_UNSUBSCRIBE_SECRET: "review-e2e-unsubscribe-secret-0123456789",
  NORTHLIGHT_CONTROL_ORIGIN: "https://customerready.app",
};
const FACTS = BusinessFacts.parse(
  JSON.parse(readFileSync(join(process.cwd(), "src/lib/pipeline/__fixtures__", SLUG, "facts.json"), "utf8")) as unknown,
);
const CSV = "name,email\nAnn Lee,ann@example.com\nBo Diaz,Bo@Example.com\nCy Park,cy@example.com\n";
const EVERYONE = ["ann@example.com", "bo@example.com", "cy@example.com"];

let dir: string;
let clock: Date;
let sent: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-review-e2e-"));
  sent = 0;
  state.sessionId = "";
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  vi.stubEnv("NORTHLIGHT_SUPPRESSION_DIR", join(dir, "suppression"));
  // Nothing leaves this machine: only the scratch PostgREST on loopback may be fetched.
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== "127.0.0.1") throw new Error(`outbound call refused in this test: ${url.hostname}`);
    return real(input, init);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

afterAll(() => {
  if (state.previous === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = state.previous;
});

/** A Growth owner, signed in, with confirmed facts and a Place ID. */
async function signedInOwner(setPlaceId: () => Promise<void>): Promise<void> {
  // The database list refuses to answer below the row count verified live (INV-25), so seed that many.
  for (const email of ["optout-one@example.com", "optout-two@example.com"]) {
    await appendSuppression({ email, reason: "unsubscribe", source: "unsubscribe_page" });
  }
  await saveProspect({ slug: SLUG, facts: FACTS });
  await setPlaceId();
  const account = await getOrCreateAccount(OWNER);
  const record = await loadSubscription(SLUG);
  Object.assign(record, { state: "active", tier: "growth", ownerEmail: OWNER, accountId: account.id });
  await saveSubscription(record);
  state.sessionId = (await createSession({ accountId: account.id, email: OWNER, slug: SLUG })).id;
}

function mail(): OutboundOutboxRecord[] {
  let names: string[] = [];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return [];
  }
  return names.map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as OutboundOutboxRecord);
}

/** One hourly cron call: the real handler and run deps, with the fake mailer and a set clock. */
async function cron(at: Date): Promise<{ status: number; body: unknown }> {
  clock = at;
  const mailer = fakeOutboundEmailProvider({
    gate: suppressionGate(),
    logger: silentOutboundLogger,
    outbox: { dir, now: () => clock, idFactory: () => `m${String(sent++).padStart(3, "0")}` },
  });
  const res = await handleReviewRequestCron(AUTH, {
    env: process.env,
    run: () => runReviewRequests({ ...defaultReviewRunDeps(), provider: mailer, now: () => clock }),
  });
  return { status: res.status, body: await res.json() };
}

const ran = (counts: { sent?: number; suppressed?: number }) => ({
  status: 200,
  body: { status: "ran", sent: 0, suppressed: 0, failed: 0, refused: 0, skipped: 0, ...counts },
});

async function redirectOf(run: () => Promise<void>): Promise<URL> {
  try {
    await run();
  } catch (err) {
    return new URL((err as { to: string }).to, "https://customerready.app");
  }
  throw new Error("the action did not redirect");
}

async function ownerScreen(): Promise<string> {
  const view = await ownerReviewView(SLUG, await loadSubscription(SLUG));
  const noop = async () => {};
  return renderToStaticMarkup(
    createElement(ReviewRequestsSection, { view, addAction: noop, uploadAction: noop, removeAction: noop, cancelReminderAction: noop, timeZone: "America/Detroit" }),
  );
}

async function scenario(): Promise<void> {
  // The owner's screen offers the upload, with the fields the action reads.
  const empty = await ownerScreen();
  expect(empty).toContain("Upload a CSV file");
  expect(empty).toContain('name="file"');
  expect(empty).toContain('name="statement"');

  const form = new FormData();
  form.set("statement", "yes");
  form.set("file", new File([CSV], "customers.csv", { type: "text/csv" }));
  const after = await redirectOf(() => uploadReviewCustomersAction(form));
  expect(after.hash).toBe("#reviews");
  expect(reviewMessage(Object.fromEntries(after.searchParams))).toEqual({ tone: "ok", lines: ["3 customers added. Their emails go out within the hour."] });
  expect(await ownerScreen()).toContain("Sends within the hour");

  // As deployed today the database path has no mailer: the cron says so and sends nothing.
  const asShipped = await handleReviewRequestCron(AUTH, defaultReviewCronDeps());
  expect([asShipped.status, await asShipped.json()]).toEqual([500, { status: "not_configured", why: "sender" }]);

  // First hourly run: one request each. The next hour sends nothing again.
  const first = new Date(Date.now() + 60_000);
  expect(await cron(first)).toEqual(ran({ sent: 3 }));
  expect(await cron(new Date(first.getTime() + HOUR))).toEqual(ran({}));
  const requests = mail();
  expect(requests.map((m) => m.to).sort()).toEqual(EVERYONE);
  for (const m of requests) {
    expect(m.template).toBe("review_request");
    expect(m.recipientSource).toBe("owner_customer");
    expect(m.sender).toEqual({ fromName: "Vandenberg Roofing via CustomerReady", fromAddress: ENV.REVIEW_REQUEST_FROM_ADDRESS, replyTo: OWNER });
    // The review link as the customer receives it. Never opened.
    expect(m.text).toContain(REVIEW_LINK);
    expect(m.html).toContain(`href="${REVIEW_LINK}"`);
  }

  // Bo follows the unsubscribe link. Opening the page records nothing; the button does.
  const link = new URL(requests.find((m) => m.to === "bo@example.com")!.footer.unsubscribeUrl);
  expect((await unsubscribePage(new NextRequest(link))).status).toBe(200);
  expect(await isSuppressed("bo@example.com")).toBe(false);
  const click = new NextRequest(link, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
  expect((await unsubscribe(click)).status).toBe(200);
  expect(await isSuppressed("bo@example.com")).toBe(true);

  // The owner cancels Cy's reminder from the same screen.
  const view = await ownerReviewView(SLUG, await loadSubscription(SLUG));
  if (view.kind !== "ready") throw new Error(`owner view is ${view.kind}`);
  const cancel = new FormData();
  cancel.set("id", view.customers.find((c) => c.email === "cy@example.com")!.id);
  expect((await redirectOf(() => cancelReviewReminderAction(cancel))).searchParams.get("reviews")).toBe("reminder_canceled");

  // Not before day 7. On day 7 Ann gets one reminder, Bo is held, Cy is not due. Never a third email.
  expect(await cron(new Date(first.getTime() + 7 * DAY - HOUR))).toEqual(ran({}));
  expect(mail()).toHaveLength(3);
  expect(await cron(new Date(first.getTime() + 7 * DAY + HOUR))).toEqual(ran({ sent: 1, suppressed: 1 }));
  expect(await cron(new Date(first.getTime() + 14 * DAY))).toEqual(ran({}));
  const reminders = mail().slice(3);
  expect(reminders.map((m) => [m.to, m.template])).toEqual([["ann@example.com", "review_reminder"]]);
  expect(reminders[0]!.text).toContain(REVIEW_LINK);

  const done = await ownerScreen();
  expect(done).toContain("Reminder sent ");
  expect(done).toContain("Stopped. No more email will go to this address.");
  expect(done).not.toContain("Unsubscribed.");
  expect(done).toContain("You canceled the reminder.");
}

/** Made-up settings for a host that does not exist. The client below stands in for the socket. */
const SMTP_ENV = {
  REVIEW_REQUEST_EMAIL_PROVIDER: "smtp",
  REVIEW_REQUEST_SMTP_HOST: "smtp.askreviews.test",
  REVIEW_REQUEST_SMTP_PORT: "587",
  REVIEW_REQUEST_SMTP_USER: "fake-user",
  REVIEW_REQUEST_SMTP_PASS: "fake-pass",
};

/** nodemailer's own composer into a buffer: the raw message is real, nothing is sent. `failFor` refuses one address. */
function fakeSmtp(failFor?: string) {
  const composer = createTransport({ streamTransport: true, buffer: true });
  const calls: { mail: ReviewSmtpMail; raw: string }[] = [];
  const client: ReviewSmtpClient = {
    async sendMail(mail) {
      const info = (await composer.sendMail(mail)) as unknown as { message: Buffer; messageId: string };
      calls.push({ mail, raw: info.message.toString("utf8") });
      if (mail.to === failFor) throw Object.assign(new Error("connection reset"), { code: "ESOCKET" });
      return info;
    },
  };
  return { client, calls };
}

/** Both review templates are approved (2026-12-19). Only inside `run` is their status set to `status`, so the held-copy refusal can still be proven. */
async function withCopyStatus(status: string, run: () => Promise<void>): Promise<void> {
  const defs = [OUTBOUND_TEMPLATES.review_request, OUTBOUND_TEMPLATES.review_reminder] as unknown as { copyStatus: string }[];
  const before = defs.map((d) => d.copyStatus);
  defs.forEach((d) => (d.copyStatus = status));
  try {
    await run();
  } finally {
    defs.forEach((d, i) => (d.copyStatus = before[i]!));
  }
}

async function liveSenderScenario(): Promise<void> {
  for (const [name, value] of Object.entries(SMTP_ENV)) vi.stubEnv(name, value);
  const form = new FormData();
  form.set("statement", "yes");
  form.set("file", new File([CSV], "customers.csv", { type: "text/csv" }));
  await redirectOf(() => uploadReviewCustomersAction(form));

  const smtp = fakeSmtp("cy@example.com");
  const run = (at: Date, enabled?: boolean) => {
    const deps = defaultReviewRunDeps();
    const provider = reviewOutboundProvider(process.env, { client: smtp.client, logger: silentOutboundLogger });
    return runReviewRequests({ ...deps, enabled: enabled ?? deps.enabled, provider, now: () => at });
  };
  const counts = (c: { sent?: number; failed?: number }) => ({ status: "ran", sent: 0, suppressed: 0, failed: 0, refused: 0, skipped: 0, ...c });
  const first = new Date(Date.now() + 60_000);

  // The shipped flag: a fully configured sender sends nothing.
  const { REVIEW_REQUESTS_ENABLED: shipped } = await vi.importActual<typeof import("./flag")>("./flag");
  expect(await run(first, shipped)).toEqual({ status: "disabled" });
  // Flag on, words held back as a placeholder: stopped before any claim, so no customer's send is used up.
  await withCopyStatus("placeholder_pending_growth_review", async () => {
    expect(await run(first)).toEqual({ status: "not_configured", why: "copy" });
  });
  expect(smtp.calls).toHaveLength(0);

  await withCopyStatus("approved", async () => {
    // Cy's delivery fails once. Running again, as a retried cron would, sends nothing to anyone.
    expect(await run(first)).toEqual(counts({ sent: 2, failed: 1 }));
    expect(await run(first)).toEqual(counts({}));
    expect(smtp.calls.map((c) => c.mail.to).sort()).toEqual(EVERYONE);

    const day7 = new Date(first.getTime() + 7 * DAY + HOUR);
    expect(await run(day7)).toEqual(counts({ sent: 2 }));
    expect(await run(day7)).toEqual(counts({}));
    expect(await run(new Date(first.getTime() + 14 * DAY))).toEqual(counts({}));
  });

  const reminders = smtp.calls.slice(3);
  expect(reminders.map((c) => c.mail.to).sort()).toEqual(["ann@example.com", "bo@example.com"]);
  for (const { mail, raw } of smtp.calls) {
    expect(mail.from).toEqual({ name: "Vandenberg Roofing via CustomerReady", address: ENV.REVIEW_REQUEST_FROM_ADDRESS });
    expect(mail.replyTo).toBe(OWNER);
    expect(mail.text).toContain(REVIEW_LINK);
    // One-click unsubscribe survives nodemailer's header folding.
    expect(raw.replace(/\r\n[ \t]+/g, " ")).toContain(`List-Unsubscribe: ${mail.headers["List-Unsubscribe"]}`);
    expect(raw).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  }

  const view = await ownerReviewView(SLUG, await loadSubscription(SLUG));
  if (view.kind !== "ready") throw new Error(`owner view is ${view.kind}`);
  expect(view.customers).toHaveLength(3);
  expect(await ownerScreen()).toContain("Reminder sent ");
}

it("the flag in code is still false", async () => {
  const real = await vi.importActual<typeof import("./flag")>("./flag");
  expect(real.REVIEW_REQUESTS_ENABLED).toBe(false);
});

describe("review requests end to end, database path on the in-memory Db", () => {
  afterEach(() => setStoreDbForTests(null));

  it("CSV upload, cron send, unsubscribe click and the day-7 reminder", async () => {
    const db = fakeDb();
    setStoreDbForTests(db);
    await signedInOwner(async () => db.setTenantPlaceId(SLUG, PLACE_ID));
    await scenario();
  });

  it("SMTP sender with a fake client: request and reminder once each, nothing with the flag off or on retry", async () => {
    const db = fakeDb();
    setStoreDbForTests(db);
    await signedInOwner(async () => db.setTenantPlaceId(SLUG, PLACE_ID));
    await liveSenderScenario();
  });
});

const config = requireScratchOrAnnounceSkip("review-requests/e2e.test.ts");

describe.skipIf(!config)("review requests end to end, scratch Postgres", () => {
  const stack = useScratchStack(config);

  it("CSV upload, cron send, unsubscribe click and the day-7 reminder", async () => {
    await signedInOwner(() => stack().sqlAs("postgres", `update tenants set place_id = '${PLACE_ID}' where slug = '${SLUG}';`));
    await scenario();
    const rows = await stack().sql<{ email: string; request: string; reminder: string | null; canceled: boolean; source: string }>(
      `select email, request_outcome as request, reminder_outcome as reminder, reminder_canceled_at is not null as canceled, source
         from review_request_customers order by email`,
    );
    expect(rows).toEqual([
      { email: "ann@example.com", request: "sent", reminder: "sent", canceled: false, source: "owner_csv" },
      { email: "bo@example.com", request: "sent", reminder: "suppressed", canceled: false, source: "owner_csv" },
      { email: "cy@example.com", request: "sent", reminder: null, canceled: true, source: "owner_csv" },
    ]);
  });

  it("SMTP sender with a fake client: request and reminder recorded in the database", async () => {
    await signedInOwner(() => stack().sqlAs("postgres", `update tenants set place_id = '${PLACE_ID}' where slug = '${SLUG}';`));
    await liveSenderScenario();
    const rows = await stack().sql<{ email: string; request: string; reminder: string | null }>(
      `select email, request_outcome as request, reminder_outcome as reminder from review_request_customers order by email`,
    );
    expect(rows).toEqual([
      { email: "ann@example.com", request: "sent", reminder: "sent" },
      { email: "bo@example.com", request: "sent", reminder: "sent" },
      { email: "cy@example.com", request: "failed", reminder: null },
    ]);
  });
});
