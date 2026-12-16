import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The customer lifecycle write handler at its enforcement point (ADR-0022
 * decision 6d, INV-28 clause 5 amendment condition 1, and the ruling of
 * 2026-09-27). These are gate tests and do not get skipped.
 *
 * THE MUTATION PROOF. The first `describe` proves a read-only OPS_TOKEN session
 * (and a revoked write session) reaching pause, cancel or resend is refused and
 * changes nothing: the fake subscription is not paused or canceled, no notice
 * or sign-in email reaches the outbox, and no ops_audit row is written. The
 * real route runs with its real default deps, so the only thing between a
 * read-only session and a billing call is `requireWriteOperator` as the
 * route's first statement. To prove the test bites, change it to
 * `requireOperator` in `route.ts` and pass the write path a forged session:
 * the read-only session then pauses the subscription and these go red. It is
 * reverted.
 *
 * Files mode throughout, with the subscription store, the prospect store and
 * the outbox rooted at a temp directory. Billing is the registry's fake (no
 * STRIPE_SECRET_KEY, not postgres), driven through a real fake checkout so the
 * webhook handler writes the record the handler reads.
 */

const shared = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined,
    }),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});

import { GET, POST } from "./route";
import { hashOperatorSecret, mintOperatorSession, mintWriteSession, OPS_SESSION_COOKIE, OPS_SESSION_MAX_AGE_SECONDS } from "@/app/_lib/ops/gate";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { installOpsAccounts, inMemoryOpsAccounts } from "@/app/_lib/ops/accounts-db";
import { installLifecycleLedger, recordingLedger, type LedgerRow } from "@/app/_lib/ops/customer-write";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { saveProspect } from "@/app/_lib/sites/store";
import { emptySubscription, loadSubscription, overwriteSubscription } from "@/app/_lib/billing/store";
import { currentFakeBilling, resetBillingBootstrapForTests } from "@/app/_lib/billing/bootstrap";

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const VANDENBERG = join(FIXTURES, "vandenberg-roofing");
const SLUG = "lifecycle-roofing";
const OWNER = "owner@lifecycle.example";

const TOKEN = "o".repeat(32);
const SECRET = "z".repeat(40);
const ENV_KEYS = [
  "OPS_TOKEN",
  "OPS_SESSION_SIGNING_SECRET",
  "NORTHLIGHT_PROSPECTS_DIR",
  "NORTHLIGHT_SITES_DIR",
  "NORTHLIGHT_SUBSCRIPTIONS_DIR",
  "NORTHLIGHT_OUTBOX_DIR",
  "NORTHLIGHT_REPLY_TO",
  "ACCOUNT_MAGIC_LINK_SECRET",
  "STRIPE_SECRET_KEY",
] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

let dir: string;
let outbox: string;
let rows: LedgerRow[];
let writeCookie: string;
let sessionId: string;

function actReq(cookie: string | undefined, fields: Record<string, string>): NextRequest {
  const headers: Record<string, string> = {
    host: "localhost:3000",
    "content-type": "application/x-www-form-urlencoded",
    origin: "http://localhost:3000",
  };
  if (cookie !== undefined) headers.cookie = `${OPS_SESSION_COOKIE}=${cookie}`;
  return new NextRequest("http://localhost/control/ops/subscriptions/act", {
    method: "POST",
    headers,
    body: new URLSearchParams(fields).toString(),
  });
}

const readCookieValue = () => (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
const outboxFiles = () => (existsSync(outbox) ? readdirSync(outbox).filter((f) => f.endsWith(".json")) : []);
const outboxMessages = () => outboxFiles().map((f) => JSON.parse(readFileSync(join(outbox, f), "utf8")) as { to: string; template: string; data: Record<string, unknown> });

const pauseFields = (csrf: string) => ({ action: "pause", slug: SLUG, typedSlug: SLUG, reason: "customer_request", resume: "until_resumed", csrf });
const cancelFields = (csrf: string) => ({ action: "cancel", slug: SLUG, typedSlug: SLUG, reason: "customer_request", timing: "immediately", csrf });
const resendFields = (csrf: string) => ({ action: "resend", slug: SLUG, confirm: "1", csrf });

beforeEach(async () => {
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  dir = mkdtempSync(join(tmpdir(), "northlight-lifecycle-"));
  outbox = join(dir, "outbox");
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_OUTBOX_DIR = outbox;
  process.env.NORTHLIGHT_REPLY_TO = "help@customerready.example";
  process.env.ACCOUNT_MAGIC_LINK_SECRET = "m".repeat(40);
  delete process.env.STRIPE_SECRET_KEY;

  setProviders({
    models: fakeModelProvider(VANDENBERG),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
  resetBillingBootstrapForTests();

  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proof = parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));
  await saveProspect({ slug: SLUG, facts, proof }, { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") });
  await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed", ownerEmail: OWNER, accountId: "acct-1", claimedAt: "2026-09-20T00:00:00.000Z" });
  const billing = currentFakeBilling();
  ({ sessionId } = await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation" }));
  await billing.completeCheckout(sessionId);

  const base = inMemoryOpsAccounts();
  const op = await base.createOperator({ displayName: "Dana Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
  const session = await base.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
  writeCookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
  const recording = recordingLedger(base);
  rows = recording.rows;
  installOpsAccounts(recording.accounts);
  installLifecycleLedger(recording.ledger);
});

afterEach(() => {
  installOpsAccounts(null);
  installLifecycleLedger(null);
  shared.cookie = undefined;
  rmSync(dir, { recursive: true, force: true });
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  // Re-pin, never restore, between tests: restoring here would hand every
  // later test the caller's DATA_BACKEND (postgres in a live shell).
  process.env.DATA_BACKEND = "files";
});

afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

/** True when the fake subscription is still collecting: a direct pause changes it. */
async function stillUnpaused(): Promise<boolean> {
  const result = await currentFakeBilling().subscriptions.pause({ sessionId, resumesAt: null });
  return result.changed;
}

describe("MUTATION PROOF: a read-only session cannot reach any lifecycle write", () => {
  it("refuses pause, cancel and resend from an OPS_TOKEN read-only session and changes nothing", async () => {
    const readCookie = readCookieValue();
    shared.cookie = readCookie;
    const csrf = opsCsrfToken(readCookie) as string;
    for (const fields of [pauseFields(csrf), cancelFields(csrf), resendFields(csrf)]) {
      await expect(POST(actReq(readCookie, fields))).rejects.toThrow("NEXT_NOT_FOUND");
    }
    expect(rows).toEqual([]);
    expect(outboxFiles()).toEqual([]);
    expect((await loadSubscription(SLUG)).state).toBe("active");
    expect(await stillUnpaused()).toBe(true);
  });

  it("refuses a revoked write session and changes nothing", async () => {
    const base = inMemoryOpsAccounts();
    const op = await base.createOperator({ displayName: "Gone Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
    const session = await base.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3600_000) });
    const cookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
    await base.revokeSession(session.id);
    const recording = recordingLedger(base);
    installOpsAccounts(recording.accounts);
    shared.cookie = cookie;
    await expect(POST(actReq(cookie, pauseFields(opsCsrfToken(cookie) as string)))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(recording.rows).toEqual([]);
    expect(outboxFiles()).toEqual([]);
    expect(await stillUnpaused()).toBe(true);
  });

  it("GET is the gated 404, never a 405", async () => {
    shared.cookie = readCookieValue();
    await expect(GET()).rejects.toThrow("NEXT_NOT_FOUND");
    shared.cookie = writeCookie;
    expect((await GET()).status).toBe(404);
  });
});

describe("a write-capable operator, with CSRF and same origin, acts through the default wiring", () => {
  it("pauses: the fake subscription is paused, one row, the approved notice in the outbox to the account address", async () => {
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, pauseFields(opsCsrfToken(writeCookie) as string)));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/businesses/subscriptions?life=paused&notice=sent&slug=${SLUG}`);
    expect(await stillUnpaused()).toBe(false);
    expect(rows.map((r) => r.action)).toEqual(["subscription.pause"]);
    const [message] = outboxMessages();
    expect(message).toMatchObject({ to: OWNER, template: "subscription_paused_by_operator" });
    expect(message?.data.subject).toBe("Your CustomerReady plan is paused");
    expect(String(message?.data.text)).toContain("We paused Vandenberg Roofing's Foundation plan on");
    expect(String(message?.data.text)).toContain("This is a test. No real card was ever charged.");
  });

  it("cancels through the default wiring: one row, the approved notice says the site is offline now", async () => {
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, cancelFields(opsCsrfToken(writeCookie) as string)));
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/businesses/subscriptions?life=canceled&notice=sent&slug=${SLUG}`);
    expect((await currentFakeBilling().subscriptions.inspect({ sessionId })).status).toBe("canceled");
    expect(rows.map((r) => r.action)).toEqual(["subscription.cancel"]);
    const [message] = outboxMessages();
    expect(message).toMatchObject({ to: OWNER, template: "subscription_canceled_by_operator" });
    expect(message?.data.site).toEqual({ case: "offline_now" });
    expect(String(message?.data.text)).toContain("Your site is offline now.");
    expect(String(message?.data.text)).not.toContain("still up");
  });

  it("resends the sign-in link to the stored address, and the ops_audit row carries no link or address", async () => {
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { ...resendFields(opsCsrfToken(writeCookie) as string), email: "someone@else.example" }));
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/businesses/subscriptions?life=signin_sent&notice=sent&slug=${SLUG}`);
    const [message] = outboxMessages();
    expect(message).toMatchObject({ to: OWNER, template: "magic_link" });
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/token|@|http/);
  });

  it("under the database with no SMTP sender, every act refuses no_email_sender and nothing moves", async () => {
    process.env.DATA_BACKEND = "postgres";
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    for (const fields of [pauseFields(csrf), resendFields(csrf)]) {
      const res = await POST(actReq(writeCookie, fields));
      expect(res.headers.get("location")).toContain("code=no_email_sender");
    }
    process.env.DATA_BACKEND = "files";
    expect(await stillUnpaused()).toBe(true);
    expect(rows).toEqual([]);
  });
});
