import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { BillingError, fakeBillingProvider, type FakeBillingProvider, type SubscriptionLifecycle } from "@/lib/providers/billing";
import type { EmailMessage } from "@/lib/providers/email";
import type { TransactionalEmail } from "@/lib/providers/types";
import { EXPORT_SITE_NO_DOMAIN } from "@/lib/render/html";
import { buildMagicLinkMessage } from "@/app/_lib/accounts/magic-link-email";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { installOpsAccounts, inMemoryOpsAccounts, type ResolvedOpsSession } from "./accounts-db";
import { opsCsrfToken } from "./csrf";
import { hashOperatorSecret, OPS_SESSION_COOKIE } from "./gate";
import {
  applyCustomerWrite,
  billingPreflight,
  lifecycleConfirmView,
  lifecycleNeedsAttention,
  recordingLedger,
  RESEND_PER_24_H,
  type CustomerWriteDeps,
  type LedgerRow,
  type LifecycleLedger,
} from "./customer-write";

/**
 * Slice 6d's writer, driven directly with injected deps so each merge
 * condition (docs/03 INV-28 ruling 2026-09-27, L1 to L8) is a test. The
 * write-capability gate itself is proven through the real route in
 * `src/app/control/ops/subscriptions/act/route.test.ts`. These are gate tests
 * and do not get skipped.
 *
 * The billing provider is the real fake (`fakeBillingProvider`), or a scripted
 * lifecycle where a case needs a provider answer the fake cannot give
 * (`invoices_not_voided`). The ops_audit rows are read back through the
 * reference ledger (`recordingLedger`), the same one the handler reads.
 */

const SECRET = "c".repeat(40);
const COOKIE = "test-write-session-cookie";
const SLUG = "vandenberg-roofing";
const OWNER = "owner@vandenberg.example";
const REPLY_TO = "help@customerready.example";
const T0 = new Date("2026-09-27T15:00:00.000Z");

const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;
const savedMagic = process.env.ACCOUNT_MAGIC_LINK_SECRET;

let clock: Date;
let rows: LedgerRow[];
let ledger: LifecycleLedger;
let sent: EmailMessage[];
let record: SubscriptionRecord;
let billing: FakeBillingProvider;
let calls: string[];
let gate: ResolvedOpsSession;

function activeRecord(sessionId: string): SubscriptionRecord {
  return {
    ...emptySubscription(SLUG),
    state: "active",
    ownerEmail: OWNER,
    accountId: "acct-1",
    tier: "growth",
    startedAt: "2026-09-01T12:00:00.000Z",
    activeSessionId: sessionId,
    receipts: [{ key: "k", type: "checkout.completed", at: "2026-09-01T12:00:00.000Z", tier: "growth", priceUsd: 299, test: true }],
  };
}

/** Wraps a lifecycle so the test sees each call in order, alongside the sends. */
function spied(inner: SubscriptionLifecycle): SubscriptionLifecycle {
  return {
    pause: async (a) => {
      calls.push("pause");
      return inner.pause(a);
    },
    cancel: async (a) => {
      calls.push(`cancel:${a.timing}`);
      return inner.cancel(a);
    },
    resume: async (a) => inner.resume(a),
  };
}

const capturingSender: TransactionalEmail = {
  kind: "transactional",
  async send(message) {
    calls.push(`send:${message.template}`);
    sent.push(message);
  },
};

const failingSender: TransactionalEmail = {
  kind: "transactional",
  async send() {
    calls.push("send:failed");
    throw new Error("smtp down: owner@vandenberg.example rejected");
  },
};

function deps(over: Partial<CustomerWriteDeps> = {}): CustomerWriteDeps {
  return {
    env: { DATA_BACKEND: "files", NORTHLIGHT_REPLY_TO: REPLY_TO },
    now: () => clock,
    lifecycle: () => ({ lifecycle: spied(billing.subscriptions), fake: true }),
    sender: () => capturingSender,
    ledger: () => ledger,
    loadRecord: async () => record,
    businessName: async () => "Vandenberg Roofing",
    approvals: { pause: true, cancel: true, magicLink: true },
    exportSite: () => EXPORT_SITE_NO_DOMAIN,
    exportProfile: () => null,
    // TEST STAND-IN. The provider's cancel email type has no `up` case yet (the
    // default returns null and refuses notice_not_wired); these tests need a
    // non-null record to drive the cancel path. The composed text, which is what
    // the customer reads, says the site is still up.
    cancelSiteRecord: () => ({ case: "stays_up_until", until: new Date("2099-01-01T00:00:00.000Z") }),
    buildSignInMessage: buildMagicLinkMessage,
    ...over,
  };
}

function req(fields: Record<string, string>, opts: { origin?: string; csrf?: string | null } = {}): NextRequest {
  const csrf = opts.csrf === undefined ? (opsCsrfToken(COOKIE) as string) : opts.csrf;
  const body = new URLSearchParams({ ...fields, ...(csrf === null ? {} : { csrf }) });
  return new NextRequest("http://localhost/control/ops/subscriptions/act", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: opts.origin ?? "http://localhost:3000",
      "content-type": "application/x-www-form-urlencoded",
      cookie: `${OPS_SESSION_COOKIE}=${COOKIE}`,
    },
    body: body.toString(),
  });
}

const pause = (over: Record<string, string> = {}) => ({ action: "pause", slug: SLUG, typedSlug: SLUG, reason: "customer_request", resume: "until_resumed", ...over });
const cancel = (over: Record<string, string> = {}) => ({ action: "cancel", slug: SLUG, typedSlug: SLUG, reason: "customer_request", timing: "immediately", ...over });
const resend = (over: Record<string, string> = {}) => ({ action: "resend", slug: SLUG, confirm: "1", ...over });

const location = (res: Response) => res.headers.get("location") ?? "";
const auditRows = (action: string) => rows.filter((r) => r.action === action);

beforeEach(async () => {
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  process.env.ACCOUNT_MAGIC_LINK_SECRET = "m".repeat(40);
  clock = T0;
  sent = [];
  calls = [];
  const base = inMemoryOpsAccounts();
  const op = await base.createOperator({ displayName: "Dana Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
  const session = await base.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3600_000) });
  gate = { session, operator: op };
  const recording = recordingLedger(base, () => clock);
  rows = recording.rows;
  ledger = recording.ledger;
  installOpsAccounts(recording.accounts);
  billing = fakeBillingProvider({ now: () => clock, logger: () => undefined });
  // The events the fake delivers (checkout, cancel, payment failed) land nowhere
  // here: the subscription record is the test's own `record`.
  billing.onEvent(() => undefined);
  const { sessionId } = await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "growth" });
  await billing.completeCheckout(sessionId);
  record = activeRecord(sessionId);
});

afterEach(() => {
  installOpsAccounts(null);
  const restore = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  restore("OPS_SESSION_SIGNING_SECRET", savedSecret);
  restore("ACCOUNT_MAGIC_LINK_SECRET", savedMagic);
});

describe("CSRF: both halves, before anything is read", () => {
  it("a missing or wrong token, or a cross-origin post, is the 404 with nothing called", async () => {
    for (const r of [req(pause(), { csrf: null }), req(pause(), { csrf: "forged" }), req(pause(), { origin: "https://evil.example" })]) {
      const res = await applyCustomerWrite(r, gate, deps());
      expect(res.status).toBe(404);
    }
    expect(calls).toEqual([]);
    expect(rows).toEqual([]);
  });
});

describe("L1: typed slug for pause and cancel, plain confirm for resend", () => {
  it("a pause or cancel with a wrong or missing typed slug bounces to the confirm page and calls nothing", async () => {
    for (const fields of [pause({ typedSlug: "vandenberg" }), cancel({ typedSlug: "" }), { ...cancel(), typedSlug: SLUG.toUpperCase() }]) {
      const res = await applyCustomerWrite(req(fields), gate, deps());
      expect(res.status).toBe(303);
      expect(location(res)).toContain("/ops/subscriptions/confirm?");
      expect(location(res)).toContain("refused=typed_slug");
    }
    expect(calls).toEqual([]);
    expect(rows).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("a resend without the plain confirm bounces and sends nothing; it needs no typed slug", async () => {
    const res = await applyCustomerWrite(req(resend({ confirm: "" })), gate, deps());
    expect(location(res)).toContain("/ops/subscriptions/confirm?action=resend");
    expect(sent).toEqual([]);
    const ok = await applyCustomerWrite(req(resend()), gate, deps());
    expect(location(ok)).toContain("life=signin_sent");
  });
});

describe("L2: one ops_audit row per completed write, with no link, address or free text", () => {
  it("a pause writes exactly one row naming the operator, reason, resume, billing mode and notice outcome", async () => {
    const res = await applyCustomerWrite(req(pause()), gate, deps());
    expect(location(res)).toBe(`http://localhost:3000/ops/subscriptions?life=paused&notice=sent&slug=${SLUG}`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "subscription.pause",
      target: SLUG,
      detail: { kind: "pause", reason: "customer_request", resumesAt: null, confirmedAt: T0.toISOString(), billing: "test", notice: "sent" },
    });
    const text = JSON.stringify(rows);
    expect(text).not.toContain("@");
    expect(text).not.toContain("http");
  });

  it("a repeat the provider answers changed:false writes no row and sends nothing", async () => {
    await applyCustomerWrite(req(pause()), gate, deps());
    const res = await applyCustomerWrite(req(pause()), gate, deps());
    expect(location(res)).toContain("life=unchanged");
    expect(rows).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it("the form has no free text: a reason outside the closed list is refused and writes nothing", async () => {
    for (const fields of [pause({ reason: "they were rude" }), cancel({ reason: "billing_question" }), pause({ reason: "payment_failed" })]) {
      const res = await applyCustomerWrite(req(fields), gate, deps());
      expect(location(res)).toContain("refused=reason_required");
    }
    expect(calls).toEqual([]);
    expect(rows).toEqual([]);
  });
});

describe("L3: the preflight refuses by name before any billing call", () => {
  const cases: Array<[string, () => Partial<CustomerWriteDeps> | void, string]> = [
    ["no_email_sender", () => ({ sender: () => null }), "no_email_sender"],
    ["no_reply_to", () => ({ env: { DATA_BACKEND: "files" } }), "no_reply_to"],
    ["no_recipient", () => void (record = { ...record, ownerEmail: null }), "no_recipient"],
    ["billing_not_live under the database", () => ({ env: { DATA_BACKEND: "postgres", NORTHLIGHT_REPLY_TO: REPLY_TO } }), "billing_not_live"],
    ["billing_not_live with a live key and no flag", () => ({ env: { NORTHLIGHT_REPLY_TO: REPLY_TO, STRIPE_SECRET_KEY: "sk_live_abc123" } }), "billing_not_live"],
    ["notice_unapproved", () => ({ approvals: { pause: false, cancel: false, magicLink: true } }), "notice_unapproved"],
    ["ledger_unavailable", () => ({ ledger: () => null }), "ledger_unavailable"],
    ["notice_facts_missing", () => ({ businessName: async () => null }), "notice_facts_missing"],
    ["no_subscription", () => void (record = { ...record, state: "claimed", activeSessionId: null }), "no_subscription"],
  ];
  for (const [name, setup, code] of cases) {
    it(`${name}: refused ${code}, provider not called, nothing written or sent`, async () => {
      const over = setup() ?? {};
      for (const fields of [pause(), cancel()]) {
        const res = await applyCustomerWrite(req(fields), gate, deps(over));
        expect(location(res)).toBe(`http://localhost:3000/ops/subscriptions?life=refused&code=${code}&slug=${SLUG}`);
      }
      expect(calls).toEqual([]);
      expect(rows).toEqual([]);
      expect(sent).toEqual([]);
    });
  }

  it("the billing gate: live passes anywhere; test and the fake pass only off the database", () => {
    expect(billingPreflight({ DATA_BACKEND: "postgres", STRIPE_SECRET_KEY: "sk_live_abc", BILLING_LIVE_ENABLED: "true" })).toBe("ok");
    expect(billingPreflight({ DATA_BACKEND: "postgres", STRIPE_SECRET_KEY: "sk_test_abc" })).toBe("billing_not_live");
    expect(billingPreflight({ DATA_BACKEND: "postgres" })).toBe("billing_not_live");
    expect(billingPreflight({ DATA_BACKEND: "postgres", STRIPE_SECRET_KEY: "sk_live_abc" })).toBe("billing_not_live");
    expect(billingPreflight({ STRIPE_SECRET_KEY: "sk_live_abc" })).toBe("billing_not_live");
    expect(billingPreflight({ STRIPE_SECRET_KEY: "sk_test_abc" })).toBe("ok");
    expect(billingPreflight({})).toBe("ok");
  });

  it("the cancel notice fails closed while the provider cannot record a site that is up (the default)", async () => {
    const res = await applyCustomerWrite(req(cancel()), gate, deps({ cancelSiteRecord: () => null }));
    expect(location(res)).toContain("code=notice_not_wired");
    expect(calls).toEqual([]);
  });
});

describe("L4: pause preconditions; the site keeps serving", () => {
  it("an open invoice is refused open_invoice by the provider, and nothing is written or sent", async () => {
    await billing.failPayment(record.activeSessionId as string);
    const res = await applyCustomerWrite(req(pause()), gate, deps());
    expect(location(res)).toContain("code=open_invoice");
    expect(calls).toEqual(["pause"]);
    expect(rows).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("a canceled subscription is refused before the provider is called", async () => {
    record = { ...record, state: "canceled" };
    const res = await applyCustomerWrite(req(pause()), gate, deps());
    expect(location(res)).toContain("code=subscription_canceled");
    expect(calls).toEqual([]);
  });

  it("a subscription set to cancel at period end is refused cancel_pending before the provider is called", async () => {
    await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps());
    calls = [];
    const res = await applyCustomerWrite(req(pause()), gate, deps());
    expect(location(res)).toContain("code=cancel_pending");
    expect(calls).toEqual([]);
    expect(auditRows("subscription.pause")).toEqual([]);
  });

  it("an at-period-end cancel from before a resubscribe does not block a pause", async () => {
    await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps());
    const later = new Date(T0.getTime() + 40 * 86_400_000);
    clock = later;
    const again = await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "growth" });
    await billing.completeCheckout(again.sessionId);
    record = { ...activeRecord(again.sessionId), receipts: [...record.receipts, { key: "k2", type: "checkout.completed", at: later.toISOString(), tier: "growth", priceUsd: 299, test: true }] };
    clock = new Date(later.getTime() + 60_000);
    const res = await applyCustomerWrite(req(pause()), gate, deps());
    expect(location(res)).toContain("life=paused");
  });

  it("the pause notice says the site stays up, with the approved reason line and resume line", async () => {
    await applyCustomerWrite(req(pause({ reason: "billing_question", resume: "resumes_on", resumeOn: "2026-10-15" })), gate, deps());
    const [message] = sent;
    expect(message?.template).toBe("subscription_paused_by_operator");
    const data = (message as Extract<EmailMessage, { template: "subscription_paused_by_operator" }>).data;
    expect(data.site).toBe("stays_up");
    expect(data.text).toContain("Your site stays up while your plan is paused.");
    expect(data.text).toContain("while we look into a question about your bill.");
    expect(data.text).toContain("Your plan turns back on by itself on Thursday, October 15.");
    expect(data.text).toContain("This is a test. No real card was ever charged.");
    expect(message).toMatchObject({ to: OWNER, replyTo: REPLY_TO });
  });

  it("a resume choice is required and must be a real date in the next year", async () => {
    for (const fields of [pause({ resume: "" }), pause({ resume: "resumes_on", resumeOn: "2026-02-30" }), pause({ resume: "resumes_on", resumeOn: "2026-09-01" }), pause({ resume: "resumes_on", resumeOn: "2028-01-01" })]) {
      const res = await applyCustomerWrite(req(fields), gate, deps());
      expect(location(res)).toContain("refused=resume_required");
    }
    expect(calls).toEqual([]);
  });
});

describe("L5: the notice follows the confirmation, and a failed send stays visible until one succeeds", () => {
  it("sends only after the provider confirmed", async () => {
    await applyCustomerWrite(req(pause()), gate, deps());
    expect(calls).toEqual(["pause", "send:subscription_paused_by_operator"]);
  });

  it("a failed send leaves the pause, records the failure by class, lists it, and a repeat sends it", async () => {
    const res = await applyCustomerWrite(req(pause()), gate, deps({ sender: () => failingSender }));
    expect(location(res)).toContain("life=paused&notice=send_failed");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.detail).toMatchObject({ notice: "send_failed", noticeError: "Error" });
    expect(JSON.stringify(rows)).not.toContain("smtp down");
    expect(await lifecycleNeedsAttention(ledger)).toEqual([{ slug: SLUG, kind: "pause", notice: "send_failed", at: T0.toISOString() }]);

    clock = new Date(T0.getTime() + 3_600_000);
    const again = await applyCustomerWrite(req(pause()), gate, deps());
    expect(location(again)).toContain("life=notice_sent&notice=sent");
    expect(sent).toHaveLength(1);
    // The follow-up is composed from the stored confirmation: the paused-on date is the pause's, not the retry's.
    expect((sent[0] as Extract<EmailMessage, { template: "subscription_paused_by_operator" }>).data.pausedAt.toISOString()).toBe(T0.toISOString());
    expect(auditRows("subscription.notice")).toHaveLength(1);
    expect(auditRows("subscription.notice")[0]?.detail).toMatchObject({ kind: "pause", followUp: true, notice: "sent" });
    expect(await lifecycleNeedsAttention(ledger)).toEqual([]);
  });
});

/** A lifecycle whose immediate cancel lands but cannot void, once, then returns clean. */
function voidFailsOnce(): SubscriptionLifecycle {
  let canceled = false;
  return {
    pause: async () => {
      throw new Error("not used");
    },
    resume: async () => {
      throw new Error("not used");
    },
    cancel: async ({ sessionId, timing }) => {
      calls.push(`cancel:${timing}`);
      if (!canceled) {
        canceled = true;
        throw new BillingError("upstream", "void failed", { sessionId, code: "invoices_not_voided" });
      }
      return { sessionId, timing, effectiveAt: new Date(T0.getTime() + 1_000), voidedInvoices: 1, changed: false, test: true };
    },
  };
}

describe("L6: cancel timing, invoices_not_voided, pending charges, payment_failed", () => {
  it("timing is an explicit choice with no default", async () => {
    const res = await applyCustomerWrite(req(cancel({ timing: "" })), gate, deps());
    expect(location(res)).toContain("refused=timing_required");
    expect(calls).toEqual([]);
  });

  it("immediately: the provider is called with that timing, the notice says it ended, the row records the void count", async () => {
    const res = await applyCustomerWrite(req(cancel()), gate, deps());
    expect(location(res)).toContain("life=canceled&notice=sent");
    expect(calls).toEqual(["cancel:immediately", "send:subscription_canceled_by_operator"]);
    const data = (sent[0] as Extract<EmailMessage, { template: "subscription_canceled_by_operator" }>).data;
    expect(data.text).toContain("Your plan has ended. You won't be charged again.");
    expect(data.text).toContain("Your site is still up. If that changes, we'll email you first.");
    expect(data.text).toContain(EXPORT_SITE_NO_DOMAIN);
    expect(data.text).not.toContain("domain");
    expect(auditRows("subscription.cancel")[0]?.detail).toMatchObject({ timing: "immediately", voidedInvoices: 0, notice: "sent", billing: "test" });
  });

  it("invoices_not_voided: the landed cancel is audited with the notice held, nothing sends, and a clean repeat sends it", async () => {
    const lifecycle = voidFailsOnce();
    const first = await applyCustomerWrite(req(cancel()), gate, deps({ lifecycle: () => ({ lifecycle, fake: false }) }));
    expect(location(first)).toContain("life=held");
    expect(sent).toEqual([]);
    expect(auditRows("subscription.cancel")).toHaveLength(1);
    expect(auditRows("subscription.cancel")[0]?.detail).toMatchObject({ notice: "held_invoices_not_voided" });
    expect(await lifecycleNeedsAttention(ledger)).toMatchObject([{ slug: SLUG, kind: "cancel", notice: "held_invoices_not_voided" }]);

    // A different act while the notice is owed is refused: the held one is finished first.
    const other = await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps({ lifecycle: () => ({ lifecycle, fake: true }) }));
    expect(location(other)).toContain("code=outstanding_notice");

    const repeat = await applyCustomerWrite(req(cancel()), gate, deps({ lifecycle: () => ({ lifecycle, fake: false }) }));
    expect(location(repeat)).toContain("life=notice_sent&notice=sent");
    expect(sent).toHaveLength(1);
    expect((sent[0] as Extract<EmailMessage, { template: "subscription_canceled_by_operator" }>).data.text).toContain("You won't be charged again.");
    expect(auditRows("subscription.cancel")).toHaveLength(1);
    expect(auditRows("subscription.notice")).toHaveLength(1);
    expect(await lifecycleNeedsAttention(ledger)).toEqual([]);
  });

  it("at period end refuses pending_charges_unchecked unless the provider is the fake, which has no invoice items", async () => {
    const real = await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps({ lifecycle: () => ({ lifecycle: spied(billing.subscriptions), fake: false }) }));
    expect(location(real)).toContain("code=pending_charges_unchecked");
    expect(calls).toEqual([]);
    const fake = await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps());
    expect(location(fake)).toContain("life=canceled&notice=sent");
    expect((sent[0] as Extract<EmailMessage, { template: "subscription_canceled_by_operator" }>).data.text).toMatch(/Your plan ends on \w+day, \w+ \d+\. You won't be charged after that\./);
  });

  it("payment_failed is refused unless past due, and only with timing immediately", async () => {
    const active = await applyCustomerWrite(req(cancel({ reason: "payment_failed" })), gate, deps());
    expect(location(active)).toContain("code=reason_unavailable");
    record = { ...record, state: "past_due" };
    const later = await applyCustomerWrite(req(cancel({ reason: "payment_failed", timing: "at_period_end" })), gate, deps());
    expect(location(later)).toContain("refused=payment_failed_needs_immediately");
    expect(calls).toEqual([]);
    const ok = await applyCustomerWrite(req(cancel({ reason: "payment_failed" })), gate, deps());
    expect(location(ok)).toContain("life=canceled");
    expect((sent[0] as Extract<EmailMessage, { template: "subscription_canceled_by_operator" }>).data.text).toContain(
      "because the payments for it did not go through.",
    );
  });
});

describe("L7: no action_log row", () => {
  it("the writer names no action-log table, grant or promote, in code (comments do not count)", () => {
    const file = join(process.cwd(), "src/app/_lib/ops/customer-write.ts");
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const hits: string[] = [];
    const forbidden = /^(sitePhotoActions|sitePhotoGrants|actionLog|promoteOwnerPhotos|consentGrantId)$|action_log/;
    const visit = (n: ts.Node) => {
      if ((ts.isIdentifier(n) || ts.isStringLiteralLike(n)) && forbidden.test(n.text)) hits.push(n.text);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(hits).toEqual([]);
  });
});

describe("L8: resend a sign-in link", () => {
  it("goes to the stored address only; a posted address is ignored; the link is in no row and no redirect", async () => {
    const res = await applyCustomerWrite(req(resend({ email: "attacker@evil.example", to: "attacker@evil.example" })), gate, deps());
    expect(location(res)).toBe(`http://localhost:3000/ops/subscriptions?life=signin_sent&notice=sent&slug=${SLUG}`);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: OWNER, template: "magic_link" });
    const link = (sent[0] as Extract<EmailMessage, { template: "magic_link" }>).data.linkUrl;
    expect(link).toContain("/account/verify?token=");
    expect(rows).toEqual([{ action: "account.signin_link", target: SLUG, detail: { notice: "sent" }, at: T0.toISOString() }]);
    expect(JSON.stringify(rows)).not.toContain("token");
    expect(location(res)).not.toContain("token");
    expect(location(res)).not.toContain("@");
  });

  it("1 per 10 minutes and 3 per rolling 24 hours, counted from ops_audit, with no override", async () => {
    const at = (ms: number) => (clock = new Date(T0.getTime() + ms));
    expect(location(await applyCustomerWrite(req(resend()), gate, deps()))).toContain("life=signin_sent");
    at(9 * 60_000);
    expect(location(await applyCustomerWrite(req(resend({ override: "1" })), gate, deps()))).toContain("code=rate_limited");
    at(11 * 60_000);
    expect(location(await applyCustomerWrite(req(resend()), gate, deps()))).toContain("life=signin_sent");
    at(30 * 60_000);
    expect(location(await applyCustomerWrite(req(resend()), gate, deps()))).toContain("life=signin_sent");
    at(60 * 60_000);
    expect(location(await applyCustomerWrite(req(resend()), gate, deps()))).toContain("code=rate_limited");
    expect(auditRows("account.signin_link")).toHaveLength(RESEND_PER_24_H);
    expect(sent).toHaveLength(RESEND_PER_24_H);
    // The first falls out of the rolling window a day later.
    at(24 * 3_600_000 + 1_000);
    expect(location(await applyCustomerWrite(req(resend()), gate, deps()))).toContain("life=signin_sent");
  });

  it("refuses no_email_sender, no_recipient and ledger_unavailable, sending nothing", async () => {
    expect(location(await applyCustomerWrite(req(resend()), gate, deps({ sender: () => null })))).toContain("code=no_email_sender");
    expect(location(await applyCustomerWrite(req(resend()), gate, deps({ ledger: () => null })))).toContain("code=ledger_unavailable");
    record = { ...record, ownerEmail: null };
    expect(location(await applyCustomerWrite(req(resend()), gate, deps()))).toContain("code=no_recipient");
    expect(sent).toEqual([]);
    expect(rows).toEqual([]);
  });

  it("a failed send is recorded and still counts against the limit", async () => {
    const res = await applyCustomerWrite(req(resend()), gate, deps({ sender: () => failingSender }));
    expect(location(res)).toContain("life=signin_sent&notice=send_failed");
    expect(rows[0]?.detail).toEqual({ notice: "send_failed", noticeError: "Error" });
    expect(location(await applyCustomerWrite(req(resend()), gate, deps()))).toContain("code=rate_limited");
  });
});

describe("ADR-0024: the audit write never throws and never undoes the change", () => {
  it("a failed ops_audit insert adds audit=failed beside the true outcome", async () => {
    const res = await applyCustomerWrite(req(pause()), gate, deps({ audit: async () => { throw new Error("insert failed"); } }));
    expect(location(res)).toBe(`http://localhost:3000/ops/subscriptions?life=paused&notice=sent&slug=${SLUG}&audit=failed`);
    expect(sent).toHaveLength(1);
  });
});

describe("the confirm view shows the preflight and any held notice before anything is typed", () => {
  it("names a refusal, the past-due fact and a held cancel", async () => {
    const view = await lifecycleConfirmView("pause", SLUG, deps({ sender: () => null }));
    expect(view.preflight).toBe("no_email_sender");
    record = { ...record, state: "past_due" };
    expect((await lifecycleConfirmView("cancel", SLUG, deps())).pastDue).toBe(true);
    const lifecycle = voidFailsOnce();
    await applyCustomerWrite(req(cancel()), gate, deps({ lifecycle: () => ({ lifecycle, fake: false }) }));
    const held = await lifecycleConfirmView("cancel", SLUG, deps({ lifecycle: () => ({ lifecycle, fake: false }) }));
    expect(held.held).toMatchObject({ kind: "cancel", reason: "customer_request", timing: "immediately", notice: "held_invoices_not_voided" });
    expect(held.preflight).toBeNull();
  });
});
