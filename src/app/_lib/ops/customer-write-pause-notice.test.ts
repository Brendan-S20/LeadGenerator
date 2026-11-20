import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fakeBillingProvider, tierById, type FakeBillingProvider } from "@/lib/providers/billing";
import type { EmailMessage } from "@/lib/providers/email";
import type { TransactionalEmail } from "@/lib/providers/types";
import { EXPORT_SITE_NO_DOMAIN } from "@/lib/render/html";
import { buildMagicLinkMessage } from "@/app/_lib/accounts/magic-link-email";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { filesPublishStore, type PublishStore } from "@/app/_lib/publish/store";
import { unpublishTenant, type UnpublishOutcome } from "@/app/_lib/publish/publish";
import { lifecycleBanner } from "@/app/control/ops/subscriptions/banners";
import { installOpsAccounts, inMemoryOpsAccounts, type ResolvedOpsSession } from "./accounts-db";
import { opsCsrfToken } from "./csrf";
import { hashOperatorSecret, OPS_SESSION_COOKIE } from "./gate";
import {
  applyCustomerWrite,
  billingPauseOwedAt,
  BILLING_PAUSE_OWED,
  defaultCustomerWriteDeps,
  lifecycleNeedsAttention,
  recordingLedger,
  type CustomerWriteDeps,
  type LedgerRow,
  type LifecycleLedger,
} from "./customer-write";

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

/**
 * Issue #251, compliance conditions 2 and 3 (Product review 5931860290), driven
 * through the real operator handler with injected deps, the fake billing
 * provider and the reference ledger:
 *   3. the pause notice says the public site is offline, so a failed take-down
 *      holds it (`held_unpublish_failed`), and the repeat pause sends it once
 *      the site is down;
 *   2. a pause made at Stripe takes the site down through the webhook and tells
 *      nobody, so ops sees a pause notice owed, and the console's pause sends
 *      the approved notice.
 * A fixture tenant, `.invalid` addresses; nothing leaves the process.
 */

const SECRET = "c".repeat(40);
const COOKIE = "test-write-session-cookie";
const SLUG = "fixture-pause-notice";
const OWNER = "owner@fixture-pause-notice.example.invalid";
const REPLY_TO = "help@customerready.example.invalid";
const T0 = new Date("2026-11-17T15:00:00.000Z");
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;

let clock: Date;
let rows: LedgerRow[];
let ledger: LifecycleLedger;
let sent: EmailMessage[];
let record: SubscriptionRecord;
let billing: FakeBillingProvider;
let gate: ResolvedOpsSession;
let dir: string;
let store: PublishStore;

const capturingSender: TransactionalEmail = {
  kind: "transactional",
  async send(message) {
    sent.push(message);
  },
};

function deps(over: Partial<CustomerWriteDeps> = {}): CustomerWriteDeps {
  return {
    env: { DATA_BACKEND: "files", NORTHLIGHT_REPLY_TO: REPLY_TO },
    now: () => clock,
    lifecycle: () => billing.subscriptions,
    sender: () => capturingSender,
    ledger: () => ledger,
    loadRecord: async () => record,
    businessName: async () => "Fixture Pause Plumbing",
    approvals: { pause: true, cancel: true, magicLink: true },
    exportSite: () => EXPORT_SITE_NO_DOMAIN,
    exportProfile: () => null,
    cancelSiteRecord: defaultCustomerWriteDeps().cancelSiteRecord,
    buildSignInMessage: buildMagicLinkMessage,
    publish: store,
    ...over,
  };
}

function req(fields: Record<string, string>): NextRequest {
  const body = new URLSearchParams({ ...fields, csrf: opsCsrfToken(COOKIE) as string });
  return new NextRequest("http://localhost/control/ops/subscriptions/act", {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/x-www-form-urlencoded", cookie: `${OPS_SESSION_COOKIE}=${COOKIE}` },
    body: body.toString(),
  });
}

const pause = (over: Record<string, string> = {}) => ({ action: "pause", slug: SLUG, typedSlug: SLUG, reason: "customer_request", resume: "until_resumed", ...over });
const location = (res: Response) => res.headers.get("location") ?? "";
const auditRows = (action: string) => rows.filter((r) => r.action === action);
const unpublishing = (outcome: UnpublishOutcome) => async () => outcome;

beforeEach(async () => {
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  clock = T0;
  sent = [];
  dir = mkdtempSync(join(tmpdir(), "northlight-pause-notice-"));
  store = filesPublishStore({ publishRoot: join(dir, "publish") });
  const base = inMemoryOpsAccounts();
  const op = await base.createOperator({ displayName: "Test Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
  const session = await base.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3600_000) });
  gate = { session, operator: op };
  const recording = recordingLedger(base, () => clock);
  rows = recording.rows;
  ledger = recording.ledger;
  installOpsAccounts(recording.accounts);
  billing = fakeBillingProvider({ now: () => clock, logger: () => undefined });
  billing.onEvent(() => undefined);
  const { sessionId } = await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "growth" });
  await billing.completeCheckout(sessionId);
  record = {
    ...emptySubscription(SLUG),
    state: "active",
    ownerEmail: OWNER,
    accountId: "acct-fixture",
    tier: "growth",
    startedAt: "2026-11-01T12:00:00.000Z",
    activeSessionId: sessionId,
    receipts: [{ key: "k", type: "checkout.completed", at: "2026-11-01T12:00:00.000Z", tier: "growth", priceUsd: tierById("growth").priceUsd, test: true }],
  };
});

afterEach(() => {
  installOpsAccounts(null);
  rmSync(dir, { recursive: true, force: true });
  if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
});

describe("condition 3: a failed take-down holds the pause notice", () => {
  it("unpublish failed: the plan pauses, no notice is sent, the row says held_unpublish_failed, and ops is told", async () => {
    const res = await applyCustomerWrite(req(pause()), gate, deps({ unpublish: unpublishing("failed") }));
    expect(location(res)).toContain("life=paused");
    expect(location(res)).toContain("notice=held_unpublish_failed");
    expect(sent).toEqual([]);
    expect(auditRows("subscription.pause")).toHaveLength(1);
    expect(auditRows("subscription.pause")[0]?.detail).toMatchObject({ kind: "pause", notice: "held_unpublish_failed", unpublish: "failed" });
    expect(await lifecycleNeedsAttention(ledger, { slugs: async () => [], publish: store })).toEqual([
      expect.objectContaining({ slug: SLUG, kind: "pause", notice: "held_unpublish_failed" }),
    ]);
    expect(lifecycleBanner({ life: "paused", notice: "held_unpublish_failed", slug: SLUG })?.text).toContain("could not be taken down, so the notice is held");
  });

  it("the repeat pause retries the take-down: still failing, it stays held and sends nothing", async () => {
    await applyCustomerWrite(req(pause()), gate, deps({ unpublish: unpublishing("failed") }));
    const res = await applyCustomerWrite(req(pause()), gate, deps({ unpublish: unpublishing("failed") }));
    expect(location(res)).toContain("notice=held_unpublish_failed");
    expect(sent).toEqual([]);
    expect(auditRows("subscription.notice")).toEqual([]);
  });

  it("the repeat pause retries the take-down: once the site is down, the held notice sends and clears", async () => {
    await applyCustomerWrite(req(pause()), gate, deps({ unpublish: unpublishing("failed") }));
    const res = await applyCustomerWrite(req(pause()), gate, deps({ unpublish: unpublishing("unpublished") }));
    expect(location(res)).toContain("life=notice_sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.template).toBe("subscription_paused_by_operator");
    expect(auditRows("subscription.notice")[0]?.detail).toMatchObject({ kind: "pause", followUp: true, notice: "sent" });
    expect(await lifecycleNeedsAttention(ledger, { slugs: async () => [], publish: store })).toEqual([]);
  });

  it("a take-down that worked sends the notice at once, as before", async () => {
    await applyCustomerWrite(req(pause()), gate, deps({ unpublish: unpublishing("unpublished") }));
    expect(sent).toHaveLength(1);
    expect(auditRows("subscription.pause")[0]?.detail).toMatchObject({ notice: "sent", unpublish: "unpublished" });
  });
});

describe("condition 2: a pause made at Stripe is a notice owed to the owner", () => {
  /** What the billing webhook does on a Stripe-side pause: the provider pauses, the site comes down as `billing`. */
  async function stripeSidePause(): Promise<void> {
    await billing.subscriptions.pause({ sessionId: record.activeSessionId!, resumesAt: null });
    await store.setState(SLUG, { status: "live", publishedAt: "2026-11-02T12:00:00.000Z" });
    expect(await unpublishTenant(SLUG, "paused", "billing", { store, now: () => clock })).toBe("unpublished");
  }

  it("ops sees a pause notice owed, read from the publish record (no row is written for it)", async () => {
    await stripeSidePause();
    expect(await billingPauseOwedAt(ledger, SLUG, store)).toBe(T0.toISOString());
    expect(await lifecycleNeedsAttention(ledger, { slugs: async () => [SLUG], publish: store })).toEqual([
      { slug: SLUG, kind: "pause", notice: BILLING_PAUSE_OWED, at: T0.toISOString() },
    ]);
    expect(rows).toEqual([]);
  });

  it("the console's pause (same resume choice, so the provider answers unchanged) sends the approved notice with the operator's reason, and clears it", async () => {
    await stripeSidePause();
    clock = new Date(T0.getTime() + 60_000);
    const res = await applyCustomerWrite(req(pause({ reason: "billing_question" })), gate, deps({ unpublish: unpublishing("not_live") }));
    expect(location(res)).toContain("life=notice_sent");
    expect(sent).toHaveLength(1);
    const text = (sent[0] as Extract<EmailMessage, { template: "subscription_paused_by_operator" }>).data.text;
    expect(text).toContain("while we look into a question about your bill.");
    expect(text).toContain("Your public site is offline until your plan turns back on.");
    expect(auditRows("subscription.notice")[0]?.detail).toMatchObject({ kind: "pause", reason: "billing_question", followUp: true, source: "stripe_pause", notice: "sent" });
    expect(await billingPauseOwedAt(ledger, SLUG, store)).toBeNull();
    expect(await lifecycleNeedsAttention(ledger, { slugs: async () => [SLUG], publish: store })).toEqual([]);
  });

  it("an operator pause (actor ops) is never listed: its notice went out with the act", async () => {
    await store.setState(SLUG, { status: "live", publishedAt: "2026-11-02T12:00:00.000Z" });
    await unpublishTenant(SLUG, "paused", `ops:${gate.operator.id}`, { store });
    expect(await billingPauseOwedAt(ledger, SLUG, store)).toBeNull();
  });

  it("a site no longer paused (it resumed and went live) owes nothing", async () => {
    await stripeSidePause();
    await store.setState(SLUG, { status: "live", publishedAt: "2026-11-03T12:00:00.000Z" });
    expect(await billingPauseOwedAt(ledger, SLUG, store)).toBeNull();
  });

  it("the console's pause with nothing owed and nothing changed still writes nothing and sends nothing", async () => {
    await billing.subscriptions.pause({ sessionId: record.activeSessionId!, resumesAt: null });
    const res = await applyCustomerWrite(req(pause()), gate, deps({ unpublish: unpublishing("not_live") }));
    expect(location(res)).toContain("life=unchanged");
    expect(sent).toEqual([]);
    expect(rows).toEqual([]);
  });

  it("a tenant whose check fails is skipped, and the ledger's own rows still list", async () => {
    await applyCustomerWrite(req(pause()), gate, deps({ unpublish: unpublishing("failed") }));
    const broken: PublishStore = { ...store, state: async () => Promise.reject(new Error("db away")) };
    const items = await lifecycleNeedsAttention(ledger, { slugs: async () => [SLUG, "other-fixture"], publish: broken });
    expect(items).toEqual([expect.objectContaining({ slug: SLUG, notice: "held_unpublish_failed" })]);
  });
});

describe("issue #255 item 3: Stripe Dashboard pauses the take-down did not record", () => {
  const EVENT_AT = "2026-11-16T23:30:00.000Z"; // Nov 16 evening in Eastern, the day before the take-down below
  const owedDeps = (paused: boolean) => ({ loadRecord: async () => record, stripePaused: async () => paused });
  beforeEach(() => {
    record = { ...record, processedEventKeys: [...record.processedEventKeys, `pause_state_at:${EVENT_AT}`] };
  });

  it("a pause on a site that was never live (take-down answered not_live, nothing written) is listed as owed, at the Stripe time", async () => {
    expect(await billingPauseOwedAt(ledger, SLUG, store)).toBeNull(); // the publish record alone cannot see it
    expect(await billingPauseOwedAt(ledger, SLUG, store, owedDeps(true))).toBe(EVENT_AT);
    expect(await lifecycleNeedsAttention(ledger, { slugs: async () => [SLUG], publish: store, pauseOwed: owedDeps(true) })).toEqual([
      { slug: SLUG, kind: "pause", notice: BILLING_PAUSE_OWED, at: EVENT_AT },
    ]);
  });

  it("a pause whose take-down failed (the site is still live, no row) is listed as owed", async () => {
    await store.setState(SLUG, { status: "live", publishedAt: "2026-11-02T12:00:00.000Z" });
    expect(await billingPauseOwedAt(ledger, SLUG, store, owedDeps(true))).toBe(EVENT_AT);
  });

  it("the provider saying the plan is not paused (it resumed) owes nothing", async () => {
    expect(await billingPauseOwedAt(ledger, SLUG, store, owedDeps(false))).toBeNull();
  });

  it("a pause notice sent after the Stripe event clears it, and a read that fails is skipped, never listed", async () => {
    rows.push({ action: "subscription.pause", target: SLUG, at: T0.toISOString(), detail: { kind: "pause", notice: "sent" } } as LedgerRow);
    expect(await billingPauseOwedAt(ledger, SLUG, store, owedDeps(true))).toBeNull();
    const failing = { loadRecord: async () => record, stripePaused: async (): Promise<boolean> => Promise.reject(new Error("stripe away")) };
    rows.length = 0;
    expect(await lifecycleNeedsAttention(ledger, { slugs: async () => [SLUG], publish: store, pauseOwed: failing })).toEqual([]);
  });

  it("{paused_on} is the Stripe-side pause day, not the take-down day", async () => {
    await billing.subscriptions.pause({ sessionId: record.activeSessionId!, resumesAt: null });
    await store.setState(SLUG, { status: "live", publishedAt: "2026-11-02T12:00:00.000Z" });
    expect(await unpublishTenant(SLUG, "paused", "billing", { store, now: () => T0 })).toBe("unpublished");
    expect(await billingPauseOwedAt(ledger, SLUG, store, owedDeps(true))).toBe(EVENT_AT);
    clock = new Date(T0.getTime() + 60_000);
    const res = await applyCustomerWrite(req(pause()), gate, deps({ unpublish: unpublishing("not_live") }));
    expect(location(res)).toContain("life=notice_sent");
    const text = (sent[0] as Extract<EmailMessage, { template: "subscription_paused_by_operator" }>).data.text;
    expect(text).toContain("plan on Monday, November 16,");
    expect(text).not.toContain("Tuesday, November 17");
  });

  it("the console's pause also finishes a not_live Stripe pause, with the Stripe day", async () => {
    await billing.subscriptions.pause({ sessionId: record.activeSessionId!, resumesAt: null });
    clock = new Date(T0.getTime() + 60_000);
    const res = await applyCustomerWrite(req(pause()), gate, deps({ unpublish: unpublishing("not_live") }));
    expect(location(res)).toContain("life=notice_sent");
    expect((sent[0] as Extract<EmailMessage, { template: "subscription_paused_by_operator" }>).data.text).toContain("plan on Monday, November 16,");
  });
});
