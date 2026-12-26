import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HAS_REFERENCE_DOCS, referenceDoc } from "@/test/reference-docs";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { createHash } from "node:crypto";
import { BillingError, fakeBillingProvider, tierById, type FakeBillingProvider, type SubscriptionControls, type SubscriptionInspection } from "@/lib/providers/billing";
import type { EmailMessage } from "@/lib/providers/email";
import type { TransactionalEmail } from "@/lib/providers/types";
import { EXPORT_SITE_NO_DOMAIN } from "@/lib/render/html";
import { buildMagicLinkMessage } from "@/app/_lib/accounts/magic-link-email";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { filesPublishStore, type PublishStore } from "@/app/_lib/publish/store";
import { installOpsAccounts, inMemoryOpsAccounts, type ResolvedOpsSession } from "./accounts-db";
import { opsCsrfToken } from "./csrf";
import { CANCEL_NOTICE_ENTRIES } from "./customer-write-copy";
import { LOST_NOTICE_MAX_AGE_MS, readLostNotice, signLostNotice, type LostNotice } from "./lost-notice";
import { hashOperatorSecret, OPS_SESSION_COOKIE } from "./gate";
import {
  applyCustomerWrite,
  billingPreflight,
  defaultLedgerForBackend,
  installLifecycleLedger,
  lifecycleLedger,
  lifecycleConfirmView,
  lifecycleNeedsAttention,
  recordingLedger,
  RESEND_ATTEMPTS_PER_24_H,
  RESEND_PER_24_H,
  RESEND_PER_2_MIN,
  resendRetryAfterMs,
  type CustomerWriteDeps,
  type LedgerRow,
  type LifecycleLedger,
} from "./customer-write";
import { lifecycleBanner } from "@/app/control/ops/subscriptions/banners";
import { LifecycleConfirmBody } from "@/app/control/ops/subscriptions/sections";

// Pinned to files for the whole file: lifecycleLedger() resolves the backend per
// call, and a shell with DATA_BACKEND=postgres would otherwise build the
// real ops_audit ledger. The postgres selection has its own explicit cases.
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
 * Slice 6d's writer, driven directly with injected deps so each merge
 * condition (docs/03 INV-28 ruling 2026-09-27, L1 to L8) is a test. The
 * write-capability gate itself is proven through the real route in
 * `src/app/control/ops/subscriptions/act/route.test.ts`. These are gate tests
 * and do not get skipped.
 *
 * The billing provider is the real fake (`fakeBillingProvider`), lifecycle and
 * read (`inspect`) both, or a scripted one where a case needs a provider answer
 * the fake cannot give (`invoices_not_voided`, a failed read). The ops_audit rows are read back through the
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
let publishDir: string;
/** The tenant's publish record: a live site unless a case says otherwise. */
let publish: PublishStore;

function activeRecord(sessionId: string): SubscriptionRecord {
  return {
    ...emptySubscription(SLUG),
    state: "active",
    ownerEmail: OWNER,
    accountId: "acct-1",
    tier: "growth",
    startedAt: "2026-09-01T12:00:00.000Z",
    activeSessionId: sessionId,
    receipts: [{ key: "k", type: "checkout.completed", at: "2026-09-01T12:00:00.000Z", tier: "growth", priceUsd: tierById("growth").priceUsd, test: true }],
  };
}

/** Wraps the controls so the test sees each call in order, the read included, alongside the sends. */
function spied(inner: SubscriptionControls): SubscriptionControls {
  return {
    inspect: async (a) => {
      calls.push("inspect");
      return inner.inspect(a);
    },
    pause: async (a) => {
      calls.push("pause");
      return inner.pause(a);
    },
    cancel: async (a) => {
      calls.push(`cancel:${a.timing}`);
      return inner.cancel(a);
    },
    resume: async (a) => inner.resume(a),
    waitingBill: async (a) => inner.waitingBill(a),
    lastBillLetGo: async (a) => inner.lastBillLetGo(a),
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
    lifecycle: () => spied(billing.subscriptions),
    sender: () => capturingSender,
    ledger: () => ledger,
    loadRecord: async () => record,
    businessName: async () => "Vandenberg Roofing",
    approvals: { pause: true, cancel: true, magicLink: true },
    exportSite: () => EXPORT_SITE_NO_DOMAIN,
    exportProfile: () => null,
    buildSignInMessage: buildMagicLinkMessage,
    publish,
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
  const { sessionId } = await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation" });
  await billing.completeCheckout(sessionId);
  record = activeRecord(sessionId);
  publishDir = mkdtempSync(join(tmpdir(), "northlight-customer-write-"));
  publish = filesPublishStore({ publishRoot: publishDir });
  await publish.setState(SLUG, { status: "publishing" });
  await publish.setState(SLUG, { status: "live", publishedAt: "2026-09-10T12:00:00.000Z" });
});

afterEach(() => {
  rmSync(publishDir, { recursive: true, force: true });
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
    expect(location(res)).toBe(`http://localhost:3000/ops/businesses/subscriptions?life=paused&notice=sent&slug=${SLUG}`);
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
        expect(location(res)).toBe(`http://localhost:3000/ops/businesses/subscriptions?life=refused&code=${code}&slug=${SLUG}`);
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

  it("no local refusal reads the provider: every L3 miss above left the read uncalled", async () => {
    const res = await applyCustomerWrite(req(pause()), gate, deps({ sender: () => null }));
    expect(location(res)).toContain("code=no_email_sender");
    expect(calls).not.toContain("inspect");
  });

  it("a failed provider read refuses by name, and nothing is written or sent", async () => {
    const broken: SubscriptionControls = {
      ...spied(billing.subscriptions),
      inspect: async () => {
        calls.push("inspect");
        throw new BillingError("upstream", "invoice list failed");
      },
    };
    for (const fields of [pause(), cancel(), cancel({ timing: "at_period_end" })]) {
      const res = await applyCustomerWrite(req(fields), gate, deps({ lifecycle: () => broken }));
      expect(location(res)).toContain("code=billing_error");
    }
    expect(calls).toEqual(["inspect", "inspect", "inspect"]);
    expect(rows).toEqual([]);
    expect(sent).toEqual([]);
  });
});

/**
 * The operator cancel notice as the customer receives it, rebuilt here from the
 * docs/03 block itself (read by its marker, hashed against the pin table), not
 * from the code's own entries: the sent text is byte-equal to the approved
 * block filled with this cancel's facts, and its site line is the one that is
 * true of the timing (issue #804): `site_line.offline` for an immediate cancel.
 */
describe("item 3: the immediate cancel notice carries the site record `offline_now` and is the pinned block, byte for byte", () => {
  const PIN = "b195395d43092b8e0f3ab0a30014b6e6515960d9330155035c57707cd606bf26";

  /** The approved block: from the reference document when there is one, else the module's entries. Either way it must hash to PIN. */
  function pinnedBlock(): Map<string, string> {
    const block = HAS_REFERENCE_DOCS ? referenceBlock() : CANCEL_NOTICE_ENTRIES.map(([key, value]) => `${key} = ${value}`).join("\n");
    expect(createHash("sha256").update(block, "utf8").digest("hex")).toBe(PIN);
    return new Map(block.split("\n").map((line) => [line.slice(0, line.indexOf(" = ")), line.slice(line.indexOf(" = ") + 3)] as [string, string]));
  }

  function referenceBlock(): string {
    const doc = referenceDoc("docs/03-compliance.md");
    const marker = "**Approved verbatim as transactional notice `subscription_canceled_by_operator`, version 3**";
    const start = doc.indexOf(marker);
    expect(start).toBeGreaterThan(0);
    const open = doc.indexOf("```text\n", start) + "```text\n".length;
    expect(doc).toContain(`| \`subscription_canceled_by_operator\` | 3 | \`${PIN}\` |`);
    return doc.slice(open, doc.indexOf("\n```", open));
  }

  it("the sent text equals the block filled for this cancel, with the offline line", async () => {
    const res = await applyCustomerWrite(req(cancel()), gate, deps({ unpublish: async () => "unpublished" }));
    expect(location(res)).toContain("life=canceled&notice=sent");
    const message = sent[0] as Extract<EmailMessage, { template: "subscription_canceled_by_operator" }>;
    expect(message.data.site).toEqual({ case: "offline_now" });

    const b = pinnedBlock();
    const at = (key: string) => {
      const v = b.get(key);
      expect(v, key).toBeDefined();
      return v as string;
    };
    const expected = [
      at("body.1"),
      at("reason_line.customer_request")
        .replace("{business_name}", "Vandenberg Roofing")
        .replace("{tier_name}", "Growth")
        .replace("{canceled_on}", "Sunday, September 27"),
      at("ends_line.immediately"),
      at("site_line.offline"),
      EXPORT_SITE_NO_DOMAIN,
      at("body.7"),
      at("test_line.test"),
      at("body.9"),
    ].join("\n\n");
    expect(message.data.text).toBe(expected);
    expect(message.data.subject).toBe(at("subject"));
    expect(message.data.text).toContain("Your site is offline now.");
    expect(message.data.text).not.toMatch(/still up|stays up until/);
  });
});

describe("L4: pause preconditions; the site keeps serving", () => {
  it("an open invoice is refused open_invoice from the provider's read, before the pause is called; nothing written or sent", async () => {
    await billing.failPayment(record.activeSessionId as string);
    const res = await applyCustomerWrite(req(pause()), gate, deps());
    expect(location(res)).toContain("code=open_invoice");
    expect(calls).toEqual(["inspect"]);
    expect(rows).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("L4a: a draft invoice is refused draft_invoice from the read, and the adapter refuses it too if the read is bypassed", async () => {
    billing.stageInvoices(record.activeSessionId as string, { draftInvoices: 1 });
    const res = await applyCustomerWrite(req(pause()), gate, deps());
    expect(location(res)).toContain("code=draft_invoice");
    expect(calls).toEqual(["inspect"]);
    // A read that saw nothing (a race) still meets the adapter's own refusal, mapped by name.
    const blind: SubscriptionControls = {
      ...spied(billing.subscriptions),
      inspect: async (a) => ({ ...(await billing.subscriptions.inspect(a)), hasDraftInvoice: false }),
    };
    const raced = await applyCustomerWrite(req(pause()), gate, deps({ lifecycle: () => blind }));
    expect(location(raced)).toContain("code=draft_invoice");
    expect(rows).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("a cancel scheduled at the provider, not through this console, is refused cancel_pending from the read", async () => {
    await billing.subscriptions.cancel({ sessionId: record.activeSessionId as string, timing: "at_period_end" });
    const res = await applyCustomerWrite(req(pause()), gate, deps());
    expect(location(res)).toContain("code=cancel_pending");
    expect(calls).toEqual(["inspect"]);
    expect(rows).toEqual([]);
  });

  it("a held pause notice is still sent by the repeat when a draft appears after the pause (the pause is already in place)", async () => {
    await applyCustomerWrite(req(pause()), gate, deps({ sender: () => failingSender }));
    billing.stageInvoices(record.activeSessionId as string, { draftInvoices: 1 });
    const again = await applyCustomerWrite(req(pause()), gate, deps());
    expect(location(again)).toContain("life=notice_sent&notice=sent");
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
    const again = await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation" });
    await billing.completeCheckout(again.sessionId);
    record = { ...activeRecord(again.sessionId), receipts: [...record.receipts, { key: "k2", type: "checkout.completed", at: later.toISOString(), tier: "growth", priceUsd: tierById("growth").priceUsd, test: true }] };
    clock = new Date(later.getTime() + 60_000);
    const res = await applyCustomerWrite(req(pause()), gate, deps());
    expect(location(res)).toContain("life=paused");
  });

  it("the pause notice says the public site is offline while paused (issue #251), with the approved reason line and resume line", async () => {
    await applyCustomerWrite(req(pause({ reason: "billing_question", resume: "resumes_on", resumeOn: "2026-10-15" })), gate, deps());
    const [message] = sent;
    expect(message?.template).toBe("subscription_paused_by_operator");
    const data = (message as Extract<EmailMessage, { template: "subscription_paused_by_operator" }>).data;
    expect(data.site).toBe("offline_while_paused");
    expect(data.text).toContain("Your public site is offline until your plan turns back on. If your site changed while it was paused, it can go back up after you review it. Your private link to the site still works.");
    expect(data.text).not.toMatch(/stays up/);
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
    expect(calls).toEqual(["inspect", "pause", "send:subscription_paused_by_operator"]);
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

/** A lifecycle whose immediate cancel lands but cannot void, once, then returns clean. Its read says canceled after the first call. */
function voidFailsOnce(): SubscriptionControls {
  let canceled = false;
  return {
    // Typed to the provider's inspection, which requires the sprint hh fields.
    inspect: async ({ sessionId }): Promise<SubscriptionInspection> => ({
      sessionId,
      status: canceled ? "canceled" : "active",
      paused: false,
      resumesAt: null,
      cancelAtPeriodEnd: false,
      cancelAt: null,
      cancelScheduled: false,
      hasOpenInvoice: !canceled,
      hasDraftInvoice: false,
      hasPendingItems: false,
      test: true,
      live: false,
      nextChargeAt: null,
      nextPaymentAttemptAt: canceled ? null : new Date("2026-09-30T16:00:00.000Z"),
    }),
    waitingBill: async () => ({ kind: "none" }),
    lastBillLetGo: async () => false,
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
    expect(calls).toEqual(["inspect", "cancel:immediately", "send:subscription_canceled_by_operator"]);
    const data = (sent[0] as Extract<EmailMessage, { template: "subscription_canceled_by_operator" }>).data;
    expect(data.text).toContain("Your plan has ended. You won't be charged again.");
    expect(data.text).toContain("Your site is offline now.");
    expect(data.text).not.toMatch(/still up|stays up/);
    expect(data.text).toContain(EXPORT_SITE_NO_DOMAIN);
    expect(data.text).not.toContain("domain");
    expect(auditRows("subscription.cancel")[0]?.detail).toMatchObject({ timing: "immediately", voidedInvoices: 0, notice: "sent", billing: "test" });
  });

  it("immediately, with one separate bill: the notice states its amount; when the bill cannot be stated it stays owed until a repeat can", async () => {
    billing.stageInvoices(record.activeSessionId as string, { separateBills: [2500, 1000] });
    const first = await applyCustomerWrite(req(cancel()), gate, deps());
    expect(location(first)).toContain("life=canceled&notice=notice_facts_missing");
    expect(sent).toEqual([]);
    expect(await lifecycleNeedsAttention(ledger)).toHaveLength(1);

    billing.stageInvoices(record.activeSessionId as string, { separateBills: [2500] });
    const repeat = await applyCustomerWrite(req(cancel()), gate, deps());
    expect(location(repeat)).toContain("life=notice_sent&notice=sent");
    const { text } = (sent[0] as Extract<EmailMessage, { template: "subscription_canceled_by_operator" }>).data;
    expect(text).toContain("Your plan has ended. Your separate bill of $25.00 is still due, and we will charge your card for it. After that, you won't be charged again.");
    expect(await lifecycleNeedsAttention(ledger)).toEqual([]);
  });

  it("invoices_not_voided: the landed cancel is audited with the notice held, nothing sends, and a clean repeat sends it", async () => {
    const lifecycle = voidFailsOnce();
    const first = await applyCustomerWrite(req(cancel()), gate, deps({ lifecycle: () => lifecycle }));
    expect(location(first)).toContain("life=held");
    expect(sent).toEqual([]);
    expect(auditRows("subscription.cancel")).toHaveLength(1);
    expect(auditRows("subscription.cancel")[0]?.detail).toMatchObject({ notice: "held_invoices_not_voided" });
    expect(await lifecycleNeedsAttention(ledger)).toMatchObject([{ slug: SLUG, kind: "cancel", notice: "held_invoices_not_voided" }]);

    // A different act while the notice is owed is refused: the held one is finished first.
    const other = await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps({ lifecycle: () => lifecycle }));
    expect(location(other)).toContain("code=outstanding_notice");

    const repeat = await applyCustomerWrite(req(cancel()), gate, deps({ lifecycle: () => lifecycle }));
    expect(location(repeat)).toContain("life=notice_sent&notice=sent");
    expect(sent).toHaveLength(1);
    expect((sent[0] as Extract<EmailMessage, { template: "subscription_canceled_by_operator" }>).data.text).toContain("You won't be charged again.");
    expect(auditRows("subscription.cancel")).toHaveLength(1);
    expect(auditRows("subscription.notice")).toHaveLength(1);
    expect(await lifecycleNeedsAttention(ledger)).toEqual([]);
  });

  it("at period end refuses pending_charges while the provider reports pending items, and proceeds once there are none", async () => {
    billing.stageInvoices(record.activeSessionId as string, { pendingItems: 2 });
    const pending = await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps());
    expect(location(pending)).toContain("code=pending_charges");
    expect(calls).toEqual(["inspect"]);
    expect(rows).toEqual([]);
    // An immediate cancel is not blocked by pending items: nothing is collected after it.
    billing.stageInvoices(record.activeSessionId as string, { pendingItems: 0 });
    const fake = await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps());
    expect(location(fake)).toContain("life=canceled&notice=sent");
    expect((sent[0] as Extract<EmailMessage, { template: "subscription_canceled_by_operator" }>).data.text).toMatch(/Your plan ends on \w+day, \w+ \d+ and does not renew\. If you have an unpaid bill, we still charge your card for it\./);
  });

  it("payment_failed is refused unless the PROVIDER shows past due, and only with timing immediately", async () => {
    const active = await applyCustomerWrite(req(cancel({ reason: "payment_failed" })), gate, deps());
    expect(location(active)).toContain("code=reason_unavailable");
    // Our own record saying past_due is not enough: the ruling reads the provider's.
    record = { ...record, state: "past_due" };
    const recordOnly = await applyCustomerWrite(req(cancel({ reason: "payment_failed" })), gate, deps());
    expect(location(recordOnly)).toContain("code=reason_unavailable");
    expect(calls).toEqual(["inspect", "inspect"]);
    await billing.failPayment(record.activeSessionId as string);
    calls = [];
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
    expect(location(res)).toBe(`http://localhost:3000/ops/businesses/subscriptions?life=signin_sent&notice=sent&slug=${SLUG}`);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: OWNER, template: "magic_link" });
    const link = (sent[0] as Extract<EmailMessage, { template: "magic_link" }>).data.linkUrl;
    expect(link).toContain("/account/verify?token=");
    expect(rows).toEqual([{ action: "account.signin_link", target: SLUG, detail: { notice: "sent" }, at: T0.toISOString() }]);
    expect(JSON.stringify(rows)).not.toContain("token");
    expect(location(res)).not.toContain("token");
    expect(location(res)).not.toContain("@");
  });

  it("issue #103: the limit is 1 per 2 minutes and 10 per 24 hours", () => {
    expect(RESEND_PER_2_MIN).toBe(1);
    expect(RESEND_PER_24_H).toBe(10);
    expect(RESEND_ATTEMPTS_PER_24_H).toBe(30);
  });

  it("1 per 2 minutes and 10 per rolling 24 hours, counted from ops_audit, with the wait in the redirect", async () => {
    const at = (ms: number) => (clock = new Date(T0.getTime() + ms));
    expect(location(await applyCustomerWrite(req(resend()), gate, deps()))).toContain("life=signin_sent");
    // A second link inside 2 minutes is refused, with the minutes left; an `override` field changes nothing.
    at(60_000);
    expect(location(await applyCustomerWrite(req(resend({ override: "1" })), gate, deps()))).toBe(
      `http://localhost:3000/ops/businesses/subscriptions?life=refused&code=rate_limited&slug=${SLUG}&retry=1`,
    );
    // A lost or closed link: a second send goes out after 2 minutes, not 10.
    at(2 * 60_000);
    expect(location(await applyCustomerWrite(req(resend()), gate, deps()))).toContain("life=signin_sent");
    for (let i = 2; i < RESEND_PER_24_H; i += 1) {
      at(i * 3 * 60_000);
      expect(location(await applyCustomerWrite(req(resend()), gate, deps()))).toContain("life=signin_sent");
    }
    expect(sent).toHaveLength(RESEND_PER_24_H);
    // The eleventh in the day is refused until the first ages out of the window, about 24 hours from T0.
    at(60 * 60_000);
    const refused = location(await applyCustomerWrite(req(resend()), gate, deps()));
    expect(refused).toContain("code=rate_limited");
    expect(refused).toContain(`retry=${23 * 60}`);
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

  it("a failed send is recorded but never counts against the quota: failures short of the ceiling strand no one", async () => {
    const res = await applyCustomerWrite(req(resend()), gate, deps({ sender: () => failingSender }));
    expect(location(res)).toContain("life=signin_sent&notice=send_failed");
    expect(rows[0]?.detail).toEqual({ notice: "send_failed", noticeError: "Error" });
    for (let i = 1; i < RESEND_ATTEMPTS_PER_24_H - 1; i += 1) {
      clock = new Date(T0.getTime() + i * 1_000);
      expect(location(await applyCustomerWrite(req(resend()), gate, deps({ sender: () => failingSender })))).toContain("notice=send_failed");
    }
    expect(auditRows("account.signin_link")).toHaveLength(RESEND_ATTEMPTS_PER_24_H - 1);
    expect(location(await applyCustomerWrite(req(resend()), gate, deps()))).toContain("life=signin_sent&notice=sent");
  });

  it("30 attempts in 24 hours, failed ones included, is a hard ceiling with the wait; the 31st goes once the oldest ages out", async () => {
    for (let i = 0; i < RESEND_ATTEMPTS_PER_24_H; i += 1) {
      clock = new Date(T0.getTime() + i * 1_000);
      expect(location(await applyCustomerWrite(req(resend()), gate, deps({ sender: () => failingSender })))).toContain("notice=send_failed");
    }
    clock = new Date(T0.getTime() + 60 * 60_000);
    const refused = location(await applyCustomerWrite(req(resend({ override: "1" })), gate, deps()));
    expect(refused).toContain("code=rate_limited");
    expect(refused).toContain(`retry=${23 * 60}`);
    expect(sent).toHaveLength(0);
    expect(auditRows("account.signin_link")).toHaveLength(RESEND_ATTEMPTS_PER_24_H);
    clock = new Date(T0.getTime() + 24 * 3_600_000 + 1);
    expect(location(await applyCustomerWrite(req(resend()), gate, deps()))).toContain("life=signin_sent&notice=sent");
  });

  it("the confirm view names the wait with a rate_limited preflight", async () => {
    await applyCustomerWrite(req(resend()), gate, deps());
    clock = new Date(T0.getTime() + 30_000);
    expect(await lifecycleConfirmView("resend", SLUG, deps())).toMatchObject({ preflight: "rate_limited", retryMinutes: 2 });
  });
});

describe("resendRetryAfterMs: sent rows only, the later of the two windows", () => {
  const now = new Date("2026-10-28T12:00:00.000Z");
  const row = (agoMs: number, notice = "sent"): LedgerRow => ({
    action: "account.signin_link",
    target: SLUG,
    detail: { notice },
    at: new Date(now.getTime() - agoMs).toISOString(),
  });

  it("nothing sent, or failed sends under the ceiling: no wait", () => {
    expect(resendRetryAfterMs([], now)).toBeNull();
    expect(resendRetryAfterMs(Array.from({ length: RESEND_ATTEMPTS_PER_24_H - 1 }, (_, i) => row(i * 1_000, "send_failed")), now)).toBeNull();
  });

  it("the attempts ceiling counts every row: 30 failed sends wait for the oldest to age out", () => {
    const rows = Array.from({ length: RESEND_ATTEMPTS_PER_24_H }, (_, i) => row((20 * 60 - i) * 60_000, "send_failed"));
    // The oldest is 20 hours old: 4 hours to go.
    expect(resendRetryAfterMs(rows, now)).toBe(4 * 3_600_000);
    expect(resendRetryAfterMs(rows.slice(1), now)).toBeNull();
  });

  it("one sent 30 seconds ago: the 2-minute slot frees in 90 seconds", () => {
    expect(resendRetryAfterMs([row(30_000)], now)).toBe(90_000);
    expect(resendRetryAfterMs([row(120_000)], now)).toBeNull();
  });

  it("ten in 24 hours: waits for the oldest to age out, even when the 2-minute slot is free", () => {
    const rows = Array.from({ length: RESEND_PER_24_H }, (_, i) => row((20 - i) * 3_600_000));
    expect(resendRetryAfterMs(rows, now)).toBe(4 * 3_600_000);
    expect(resendRetryAfterMs(rows.slice(1), now)).toBeNull();
  });

  it("both limited: the later wait", () => {
    const rows = [...Array.from({ length: RESEND_PER_24_H - 1 }, (_, i) => row((23 - i) * 3_600_000 + 60_000)), row(10_000)];
    // The 24-hour window frees when the oldest (23h01m ago) ages out: 59 minutes.
    expect(resendRetryAfterMs(rows, now)).toBe(59 * 60_000);
  });
});

describe("ADR-0024: the audit write never throws and never undoes the change", () => {
  it("a failed ops_audit insert adds audit=failed beside the true outcome", async () => {
    const res = await applyCustomerWrite(req(pause()), gate, deps({ audit: async () => { throw new Error("insert failed"); } }));
    expect(location(res)).toBe(`http://localhost:3000/ops/businesses/subscriptions?life=paused&notice=sent&slug=${SLUG}&audit=failed`);
    expect(sent).toHaveLength(1);
  });
});

describe("the confirm view shows the preflight and any held notice before anything is typed", () => {
  it("names a refusal, the past-due fact and a held cancel", async () => {
    const view = await lifecycleConfirmView("pause", SLUG, deps({ sender: () => null }));
    expect(view.preflight).toBe("no_email_sender");
    record = { ...record, state: "past_due" };
    expect((await lifecycleConfirmView("cancel", SLUG, deps())).pastDue).toBe(false);
    await billing.failPayment(record.activeSessionId as string);
    expect((await lifecycleConfirmView("cancel", SLUG, deps())).pastDue).toBe(true);
    expect((await lifecycleConfirmView("pause", SLUG, deps())).preflight).toBe("open_invoice");
    record = { ...record, state: "active" };
    const lifecycle = voidFailsOnce();
    await applyCustomerWrite(req(cancel()), gate, deps({ lifecycle: () => lifecycle }));
    const held = await lifecycleConfirmView("cancel", SLUG, deps({ lifecycle: () => lifecycle }));
    expect(held.held).toMatchObject({ kind: "cancel", reason: "customer_request", timing: "immediately", notice: "held_invoices_not_voided" });
    expect(held.preflight).toBeNull();
  });
});

describe("item 1: the ledger in postgres mode is the ops_audit reader, installed on first use", () => {
  it("postgres selects the provider's reader; files, a bad backend and an unbuildable client select none", () => {
    const reader: LifecycleLedger = { list: async () => [] };
    let built = 0;
    const make = () => {
      built += 1;
      return reader;
    };
    expect(defaultLedgerForBackend({ DATA_BACKEND: "postgres" }, make)).toBe(reader);
    expect(defaultLedgerForBackend({ DATA_BACKEND: "files" }, make)).toBeNull();
    expect(defaultLedgerForBackend({ DATA_BACKEND: "mongo" }, make)).toBeNull();
    expect(built).toBe(1);
    const failing = () => {
      throw new Error("SUPABASE_URL is not set");
    };
    expect(defaultLedgerForBackend({ DATA_BACKEND: "postgres" }, failing)).toBeNull();
  });

  it("the real postgres reader is what the default builds (unconfigured here, so it fails closed to null)", () => {
    const saved = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      expect(defaultLedgerForBackend({ DATA_BACKEND: "postgres" })).toBeNull();
    } finally {
      if (saved.url !== undefined) process.env.SUPABASE_URL = saved.url;
      if (saved.key !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = saved.key;
    }
  });

  it("an installed ledger wins, and installing null returns to the backend's default (files here: none)", () => {
    installLifecycleLedger(ledger);
    expect(lifecycleLedger()).toBe(ledger);
    installLifecycleLedger(null);
    expect(lifecycleLedger()).toBeNull();
  });
});

describe("ADR-0034: a pause or an immediate cancel takes a published site off its public address", () => {
  function recordingUnpublish(outcome: "unpublished" | "not_live" | "failed" = "unpublished") {
    const seen: string[] = [];
    return { seen, unpublish: async (slug: string, cause: string, actor: string) => (seen.push(`${slug}:${cause}:${actor}`), outcome) };
  }

  it("a landed pause unpublishes as the operator and says so on the audit row", async () => {
    const u = recordingUnpublish();
    const res = await applyCustomerWrite(req(pause()), gate, deps({ unpublish: u.unpublish }));
    expect(location(res)).toContain("life=paused");
    expect(u.seen).toEqual([`${SLUG}:paused:ops:${gate.operator.id}`]);
    expect(auditRows("subscription.pause")[0]?.detail).toMatchObject({ unpublish: "unpublished" });
  });

  it("a repeat pause retries the unpublish, and a failed one is on the row", async () => {
    await applyCustomerWrite(req(pause()), gate, deps({ unpublish: recordingUnpublish("failed").unpublish }));
    expect(auditRows("subscription.pause")[0]?.detail).toMatchObject({ unpublish: "failed" });
    const u = recordingUnpublish();
    await applyCustomerWrite(req(pause()), gate, deps({ unpublish: u.unpublish }));
    expect(u.seen).toHaveLength(1);
  });

  it("a never published tenant adds nothing to the row", async () => {
    await applyCustomerWrite(req(pause()), gate, deps({ unpublish: recordingUnpublish("not_live").unpublish }));
    expect(auditRows("subscription.pause")[0]?.detail).not.toHaveProperty("unpublish");
  });

  it("an immediate cancel unpublishes; a cancel at period end leaves the site up until the plan ends", async () => {
    const now = recordingUnpublish();
    await applyCustomerWrite(req(cancel()), gate, deps({ unpublish: now.unpublish }));
    expect(now.seen).toEqual([`${SLUG}:canceled:ops:${gate.operator.id}`]);
    expect(auditRows("subscription.cancel")[0]?.detail).toMatchObject({ unpublish: "unpublished" });
  });

  it("a refused act unpublishes nothing", async () => {
    const u = recordingUnpublish();
    await applyCustomerWrite(req(pause({ typedSlug: "nope" })), gate, deps({ unpublish: u.unpublish }));
    await applyCustomerWrite(req(pause({ reason: "free text" })), gate, deps({ unpublish: u.unpublish }));
    expect(u.seen).toEqual([]);
  });
});

/**
 * Issue #804. The operator's cancel email used to say "Your site is still up.
 * If that changes, we'll email you first." for every cancel: false for an
 * immediate one (the site comes down in the same request) and a promise the
 * system never kept for one at period end. The line now follows the timing:
 * `site_line.offline` after an immediate cancel's take-down, and
 * `site_line.takedown_scheduled` with the provider's end date for one at
 * period end. Fakes only: the sender, the provider and the take-down.
 */
describe("issue #804: the cancel notice's site line is true when the email goes out", () => {
  type CancelMessage = Extract<EmailMessage, { template: "subscription_canceled_by_operator" }>;
  const sentCancel = (i = 0) => sent[i] as CancelMessage;
  const STILL_UP = "Your site is still up. If that changes, we'll email you first.";

  const takedown = (outcome: "unpublished" | "not_live" | "failed" = "unpublished") => async () => {
    calls.push("unpublish");
    return outcome;
  };

  /** The provider confirms the cancel with this end date (the fake's own cancel still runs). */
  function endingAt(effectiveAt: Date): SubscriptionControls {
    const inner = spied(billing.subscriptions);
    return { ...inner, cancel: async (a) => ({ ...(await inner.cancel(a)), effectiveAt }) };
  }

  it("immediate: the site is taken down BEFORE the email goes out, and the email says it is offline now", async () => {
    const res = await applyCustomerWrite(req(cancel()), gate, deps({ unpublish: takedown() }));
    expect(location(res)).toContain("life=canceled&notice=sent");
    expect(calls).toEqual(["inspect", "cancel:immediately", "unpublish", "send:subscription_canceled_by_operator"]);
    expect(sentCancel().data.site).toEqual({ case: "offline_now" });
    expect(sentCancel().data.text).toContain("Your site is offline now.");
    expect(sentCancel().data.text).not.toContain(STILL_UP);
    expect(sentCancel().data.text).not.toMatch(/stays up until/);
  });

  it("immediate, take-down failed: the site may still be served, so nothing is sent; the notice is held and listed", async () => {
    const res = await applyCustomerWrite(req(cancel()), gate, deps({ unpublish: takedown("failed") }));
    expect(location(res)).toContain("life=canceled&notice=held_unpublish_failed");
    expect(sent).toEqual([]);
    expect(auditRows("subscription.cancel")[0]?.detail).toMatchObject({ timing: "immediately", notice: "held_unpublish_failed", unpublish: "failed" });
    expect(await lifecycleNeedsAttention(ledger)).toMatchObject([{ slug: SLUG, kind: "cancel", notice: "held_unpublish_failed" }]);
  });

  it("immediate, resend: the repeat retries the take-down first; while it fails nothing sends, once it lands the email says offline now", async () => {
    await applyCustomerWrite(req(cancel()), gate, deps({ unpublish: takedown("failed") }));
    calls = [];
    const stillFailing = await applyCustomerWrite(req(cancel()), gate, deps({ unpublish: takedown("failed") }));
    expect(location(stillFailing)).toContain("life=canceled&notice=held_unpublish_failed");
    expect(calls).toContain("unpublish");
    expect(sent).toEqual([]);
    expect(auditRows("subscription.notice")).toEqual([]);

    calls = [];
    const repeat = await applyCustomerWrite(req(cancel()), gate, deps({ unpublish: takedown() }));
    expect(location(repeat)).toContain("life=notice_sent&notice=sent");
    expect(calls.indexOf("unpublish")).toBeGreaterThan(-1);
    expect(calls.indexOf("unpublish")).toBeLessThan(calls.indexOf("send:subscription_canceled_by_operator"));
    expect(sentCancel().data.site).toEqual({ case: "offline_now" });
    expect(sentCancel().data.text).toContain("Your site is offline now.");
    expect(sentCancel().data.text).not.toContain(STILL_UP);
    expect(await lifecycleNeedsAttention(ledger)).toEqual([]);
  });

  it("immediate, send failed then resent: the resend also says offline now", async () => {
    await applyCustomerWrite(req(cancel()), gate, deps({ unpublish: takedown(), sender: () => failingSender }));
    const repeat = await applyCustomerWrite(req(cancel()), gate, deps({ unpublish: takedown() }));
    expect(location(repeat)).toContain("life=notice_sent&notice=sent");
    expect(sentCancel().data.text).toContain("Your site is offline now.");
    expect(sentCancel().data.text).not.toContain(STILL_UP);
  });

  it("at period end: the email says the site stays up until the provider's end date, in the owner's zone, and nothing is taken down", async () => {
    // 03:00 UTC on Oct 27 is still Oct 26 in Los Angeles.
    const ends = new Date("2026-10-27T03:00:00.000Z");
    const res = await applyCustomerWrite(
      req(cancel({ timing: "at_period_end" })),
      gate,
      deps({ lifecycle: () => endingAt(ends), unpublish: takedown(), timeZone: async () => "America/Los_Angeles" }),
    );
    expect(location(res)).toContain("life=canceled&notice=sent");
    expect(calls).not.toContain("unpublish");
    expect(sentCancel().data.site).toEqual({ case: "stays_up_until", until: ends });
    expect(sentCancel().data.text).toContain("Your site stays up until Monday, October 26.");
    expect(sentCancel().data.text).toContain("Your plan ends on Monday, October 26 and does not renew. If you have an unpaid bill, we still charge your card for it.");
    expect(sentCancel().data.text).not.toContain(STILL_UP);
    expect(sentCancel().data.text).not.toMatch(/offline now/);
  });

  it("at period end: the date in the email is the provider's own end date, the one on the audit row", async () => {
    await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps());
    const row = auditRows("subscription.cancel")[0]?.detail as { effectiveAt: string };
    const until = (sentCancel().data.site as { case: "stays_up_until"; until: Date }).until;
    expect(until.toISOString()).toBe(row.effectiveAt);
    expect(until.getTime()).toBeGreaterThan(T0.getTime());
  });

  it("at period end, send failed then resent: the resend says the same date", async () => {
    await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps({ sender: () => failingSender }));
    const stored = (auditRows("subscription.cancel")[0]?.detail as { effectiveAt: string }).effectiveAt;
    const repeat = await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps());
    expect(location(repeat)).toContain("life=notice_sent&notice=sent");
    expect(sentCancel().data.site).toEqual({ case: "stays_up_until", until: new Date(stored) });
    expect(sentCancel().data.text).toMatch(/Your site stays up until \w+day, \w+ \d+\./);
    expect(sentCancel().data.text).not.toContain(STILL_UP);
  });

  it("at period end, resent after the end date has passed: refused as a missing fact, never 'stays up until' a past day", async () => {
    await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps({ sender: () => failingSender }));
    const stored = new Date((auditRows("subscription.cancel")[0]?.detail as { effectiveAt: string }).effectiveAt);
    clock = new Date(stored.getTime() + 86_400_000);
    const repeat = await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps());
    expect(sent).toEqual([]);
    expect(auditRows("subscription.notice")[0]?.detail).toMatchObject({ notice: "notice_facts_missing" });
    expect(location(repeat)).toContain("notice=notice_facts_missing");
  });

  it("at period end, an unreadable end date from the provider: no date is guessed, nothing sends, the landed cancel is audited as owed", async () => {
    const res = await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps({ lifecycle: () => endingAt(new Date(Number.NaN)) }));
    expect(location(res)).toContain("notice=notice_facts_missing");
    expect(sent).toEqual([]);
    expect(auditRows("subscription.cancel")[0]?.detail).toMatchObject({ timing: "at_period_end", notice: "notice_facts_missing" });
    expect(auditRows("subscription.cancel")[0]?.detail).not.toHaveProperty("effectiveAt");
  });

  describe("at period end, the line is the site's own state at the moment of each send", () => {
    const periodEnd = () => cancel({ timing: "at_period_end" });
    const PLAN_ENDS = /Your plan ends on \w+day, \w+ \d+ and does not renew\. If you have an unpaid bill, we still charge your card for it\./;

    const neverPublished = () => filesPublishStore({ publishRoot: join(publishDir, "never") });
    const takeDown = (status: "paused" | "offboarding") => publish.setState(SLUG, { status });

    /** A publish store whose state read fails whenever `when` says so. */
    const unreadable = (when: () => boolean = () => true): PublishStore => ({
      ...publish,
      state: async (slug) => {
        if (when()) throw new Error("publish store unavailable");
        return publish.state(slug);
      },
    });
    const cancelLanded = () => calls.includes("cancel:at_period_end");

    const expectStaysUp = () => {
      const data = sentCancel().data;
      expect(data.site.case).toBe("stays_up_until");
      expect(data.text).toMatch(/Your site stays up until \w+day, \w+ \d+\./);
      expect(data.text).toMatch(PLAN_ENDS);
      expect(data.text).not.toMatch(/offline now|still up/);
    };
    const expectOffline = () => {
      const data = sentCancel().data;
      expect(data.site).toEqual({ case: "offline_now" });
      expect(data.text).toContain("Your site is offline now.");
      expect(data.text).toMatch(PLAN_ENDS);
      expect(data.text).not.toMatch(/stays up|still up/);
    };

    const CASES: ReadonlyArray<readonly [string, () => Promise<Partial<CustomerWriteDeps>>, () => void]> = [
      ["a live site stays up until the date", async () => ({}), expectStaysUp],
      ["a site never published is offline", async () => ({ publish: neverPublished() }), expectOffline],
      ["a site taken offline is offline", async () => (await takeDown("offboarding"), {}), expectOffline],
      ["a paused site is offline", async () => (await takeDown("paused"), {}), expectOffline],
    ];

    it.each(CASES)("first send: %s", async (_name, arrange, check) => {
      const res = await applyCustomerWrite(req(periodEnd()), gate, deps(await arrange()));
      expect(location(res)).toContain("life=canceled&notice=sent");
      check();
    });

    it.each(CASES)("resend of an owed notice: %s", async (_name, arrange, check) => {
      const over = await arrange();
      await applyCustomerWrite(req(periodEnd()), gate, deps({ ...over, sender: () => failingSender }));
      const res = await applyCustomerWrite(req(periodEnd()), gate, deps(over));
      expect(location(res)).toContain("life=notice_sent&notice=sent");
      check();
    });

    it("a past due site is still served, so it stays up", async () => {
      record = { ...record, state: "past_due" };
      await applyCustomerWrite(req(periodEnd()), gate, deps());
      expectStaysUp();
    });

    it("the resend reads the state fresh: paused since the first send, so it now says offline", async () => {
      await applyCustomerWrite(req(periodEnd()), gate, deps({ sender: () => failingSender }));
      await takeDown("paused");
      await applyCustomerWrite(req(periodEnd()), gate, deps());
      expectOffline();
    });

    it("the resend reads the state fresh: live again since the first send, so it now says it stays up", async () => {
      await takeDown("paused");
      await applyCustomerWrite(req(periodEnd()), gate, deps({ sender: () => failingSender }));
      await publish.setState(SLUG, { status: "live" });
      await applyCustomerWrite(req(periodEnd()), gate, deps());
      expectStaysUp();
    });

    it("a state that cannot be read before the cancel refuses it: no billing call, nothing sent or written", async () => {
      const res = await applyCustomerWrite(req(periodEnd()), gate, deps({ publish: unreadable() }));
      expect(location(res)).toContain("code=notice_facts_missing");
      expect(calls).not.toContain("cancel:at_period_end");
      expect(sent).toEqual([]);
      expect(rows).toEqual([]);
    });

    it("a state that cannot be read after the cancel landed holds the notice, and a later repeat sends it", async () => {
      const res = await applyCustomerWrite(req(periodEnd()), gate, deps({ publish: unreadable(cancelLanded) }));
      expect(calls).toContain("cancel:at_period_end");
      expect(location(res)).toContain("notice=notice_facts_missing");
      expect(sent).toEqual([]);
      expect(await lifecycleNeedsAttention(ledger)).toMatchObject([{ slug: SLUG, kind: "cancel", notice: "notice_facts_missing" }]);

      const repeat = await applyCustomerWrite(req(periodEnd()), gate, deps());
      expect(location(repeat)).toContain("life=notice_sent&notice=sent");
      expectStaysUp();
    });

    it("a subscription record that cannot be read at send time holds the notice the same way", async () => {
      const loadRecord = async () => {
        if (cancelLanded()) throw new Error("subscription store unavailable");
        return record;
      };
      const res = await applyCustomerWrite(req(periodEnd()), gate, deps({ loadRecord }));
      expect(location(res)).toContain("notice=notice_facts_missing");
      expect(sent).toEqual([]);
    });

    it("a resend with the state unreadable sends nothing, and the notice stays owed", async () => {
      await applyCustomerWrite(req(periodEnd()), gate, deps({ sender: () => failingSender }));
      const res = await applyCustomerWrite(req(periodEnd()), gate, deps({ publish: unreadable() }));
      expect(location(res)).toContain("code=notice_facts_missing");
      expect(sent).toEqual([]);
      expect(await lifecycleNeedsAttention(ledger)).toMatchObject([{ slug: SLUG, notice: "send_failed" }]);
    });

    it("past the end date a notice stays owed even though the site is by then offline", async () => {
      await applyCustomerWrite(req(periodEnd()), gate, deps({ sender: () => failingSender }));
      const stored = new Date((auditRows("subscription.cancel")[0]?.detail as { effectiveAt: string }).effectiveAt);
      clock = new Date(stored.getTime() + 86_400_000);
      await takeDown("offboarding");
      await applyCustomerWrite(req(periodEnd()), gate, deps());
      expect(sent).toEqual([]);
      expect(await lifecycleNeedsAttention(ledger)).toMatchObject([{ slug: SLUG, notice: "notice_facts_missing" }]);
    });

    it("an immediate cancel does not depend on that read", async () => {
      const res = await applyCustomerWrite(req(cancel()), gate, deps({ publish: unreadable(), unpublish: takedown() }));
      expect(location(res)).toContain("life=canceled&notice=sent");
      expect(sentCancel().data.text).toContain("Your site is offline now.");
    });
  });

  it("the preflight still composes both timings before money moves", async () => {
    for (const timing of ["immediately", "at_period_end"]) {
      calls = [];
      await applyCustomerWrite(req(cancel({ timing, reason: "customer_request" })), gate, deps({ businessName: async () => null }));
      expect(calls).toEqual([]);
    }
  });
});

/**
 * Issue #809: the act lands, its notice cannot go out, and the ops_audit row
 * saying so does not save either. Nothing lists it, so the redirect must not
 * lead to a "listed" line, and the operator must be able to finish it. Fakes
 * only: the sender, the provider, the take-down and the failed insert.
 */
describe("issue #809: a held notice that could not be recorded is not called listed, and can be retried", () => {
  const down = (outcome: "unpublished" | "failed") => async () => {
    calls.push("unpublish");
    return outcome;
  };
  const auditDown = async () => {
    throw new Error("insert failed");
  };
  const bannerOf = (res: Response) => lifecycleBanner(Object.fromEntries(new URL(location(res)).searchParams));
  const query = (res: Response) => new URL(location(res)).searchParams;
  const proofOf = (res: Response) => query(res).get("lost") ?? "";
  const proof = (over: Partial<LostNotice> = {}) =>
    signLostNotice({ kind: "cancel", slug: SLUG, reason: "customer_request", timing: "immediately", resumesAt: null, at: T0.toISOString(), ...over }) as string;
  const DAY_LATER = new Date(T0.getTime() + 86_400_000);

  const ACTS = [
    { kind: "cancel", life: "canceled", form: cancel, action: "subscription.cancel", dated: "Sunday, September 27" },
    { kind: "pause", life: "paused", form: pause, action: "subscription.pause", dated: "Sunday, September 27" },
  ] as const;

  describe.each(ACTS)("$kind", ({ kind, life, form, action, dated }) => {
    const lose = () => applyCustomerWrite(req(form()), gate, deps({ unpublish: down("failed"), audit: auditDown }));

    it("both writes fail: nothing is listed, and the banner says so with a link that carries the act's signed proof", async () => {
      const res = await lose();
      expect(query(res).get("life")).toBe(life);
      expect(query(res).get("audit")).toBe("failed");
      expect(readLostNotice(proofOf(res), T0)).toMatchObject({ kind, slug: SLUG, reason: "customer_request", at: T0.toISOString() });
      expect(await lifecycleNeedsAttention(ledger)).toEqual([]);
      expect(sent).toEqual([]);
      const banner = bannerOf(res);
      expect(banner?.tone).toBe("bad");
      expect(banner?.text).toContain("NOT listed under needs attention");
      expect(banner?.text).not.toMatch(/It is listed|stays under/);
      expect(banner?.retry?.href).toBe(`/ops/subscriptions/confirm?${new URLSearchParams({ action: kind, slug: SLUG, lost: proofOf(res) })}`);
    });

    it("the retry takes the site down, sends one email with the act's own date, and writes the missing row", async () => {
      const lost = proofOf(await lose());
      clock = DAY_LATER;
      const view = await lifecycleConfirmView(kind, SLUG, deps(), lost);
      expect(view.unrecorded).toMatchObject({ kind, at: T0.toISOString() });
      calls = [];
      const retry = await applyCustomerWrite(req(form({ owed: "1", lost })), gate, deps({ unpublish: down("unpublished") }));
      expect(location(retry)).toContain("life=notice_sent&notice=sent");
      expect(calls.indexOf("unpublish")).toBeGreaterThan(-1);
      expect(calls.indexOf("unpublish")).toBeLessThan(calls.findIndex((c) => c.startsWith("send:")));
      expect((sent[0] as { data: { text: string } }).data.text).toContain(dated);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ action, detail: { kind, confirmedAt: T0.toISOString(), recovered: true, notice: "sent", unpublish: "unpublished" } });

      // The same retry again finds the row and sends nothing more.
      const again = await applyCustomerWrite(req(form({ owed: "1", lost })), gate, deps({ unpublish: down("unpublished") }));
      expect(location(again)).toContain("life=unchanged");
      expect(sent).toHaveLength(1);
      expect(rows).toHaveLength(1);
    });

    it("the retry's take-down fails but its row saves: now it is listed, and a plain repeat sends it", async () => {
      const lost = proofOf(await lose());
      const retry = await applyCustomerWrite(req(form({ owed: "1", lost })), gate, deps({ unpublish: down("failed") }));
      expect(query(retry).get("audit")).toBeNull();
      expect(bannerOf(retry)?.text).toContain("It is listed under needs attention");
      expect(sent).toEqual([]);
      expect(await lifecycleNeedsAttention(ledger)).toMatchObject([{ slug: SLUG, kind, notice: "held_unpublish_failed" }]);
      const repeat = await applyCustomerWrite(req(form()), gate, deps({ unpublish: down("unpublished") }));
      expect(location(repeat)).toContain("life=notice_sent&notice=sent");
      expect(sent).toHaveLength(1);
    });

    it("both fail again on the retry: still not called listed, and the act's first time is kept", async () => {
      const lost = proofOf(await lose());
      clock = DAY_LATER;
      const retry = await applyCustomerWrite(req(form({ owed: "1", lost })), gate, deps({ unpublish: down("failed"), audit: auditDown }));
      expect(readLostNotice(proofOf(retry), DAY_LATER)?.at).toBe(T0.toISOString());
      expect(bannerOf(retry)?.text).toContain("NOT listed under needs attention");
      expect(sent).toEqual([]);
    });

    it("the send fails and so does its row: the same honest banner, and the retry sends", async () => {
      const res = await applyCustomerWrite(req(form()), gate, deps({ unpublish: down("unpublished"), sender: () => failingSender, audit: auditDown }));
      expect(bannerOf(res)?.text).toContain("the notice did not send. That could not be recorded");
      const retry = await applyCustomerWrite(req(form({ owed: "1", lost: proofOf(res) })), gate, deps({ unpublish: down("unpublished") }));
      expect(location(retry)).toContain("life=notice_sent&notice=sent");
      expect(sent).toHaveLength(1);
    });

    it("without the tick a repeat sends nothing: the plan may have been changed elsewhere", async () => {
      const lost = proofOf(await lose());
      const repeat = await applyCustomerWrite(req(form({ lost })), gate, deps({ unpublish: down("unpublished") }));
      expect(location(repeat)).toContain("life=unchanged");
      expect(sent).toEqual([]);
      expect(rows).toEqual([]);
    });

    it("a notice that went out is never offered a retry, only its row was lost", async () => {
      const res = await applyCustomerWrite(req(form()), gate, deps({ unpublish: down("unpublished"), audit: auditDown }));
      expect(query(res).get("notice")).toBe("sent");
      expect(query(res).get("lost")).toBeNull();
      expect(bannerOf(res)?.retry).toBeUndefined();
    });

    const mine = (over: Partial<LostNotice> = {}) => proof({ kind, timing: kind === "cancel" ? "immediately" : null, ...over });

    it("an act whose row saved cannot be sent twice, even with a proof for it and a database clock behind ours", async () => {
      await applyCustomerWrite(req(form()), gate, deps({ unpublish: down("unpublished") }));
      rows[0] = { ...(rows[0] as LedgerRow), at: new Date(T0.getTime() - 60_000).toISOString() };
      expect((await lifecycleConfirmView(kind, SLUG, deps(), mine())).unrecorded).toBeNull();
      const again = await applyCustomerWrite(req(form({ owed: "1", lost: mine() })), gate, deps({ unpublish: down("unpublished") }));
      expect(location(again)).toContain("life=unchanged");
      expect(sent).toHaveLength(1);
    });

    it("a plan still running: the proof does not apply, and the act is an ordinary first one", async () => {
      expect((await lifecycleConfirmView(kind, SLUG, deps(), mine())).unrecorded).toBeNull();
      await applyCustomerWrite(req(form({ owed: "1", lost: mine() })), gate, deps({ unpublish: down("unpublished") }));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.detail).not.toHaveProperty("recovered");
      expect(sent).toHaveLength(1);
    });

    it("an edited, unsigned, old, future or pre-activation proof, or one for another tenant, act or choice, sends nothing", async () => {
      const good = proofOf(await lose());
      const [, mac] = good.split(".");
      const edited = `${Buffer.from(JSON.stringify({ ...readLostNotice(good, T0), at: "2026-09-27T15:00:01.000Z" })).toString("base64url")}.${mac}`;
      const bad = [
        "",
        T0.toISOString(),
        edited,
        `${good}x`,
        `${good}.x`,
        mine({ slug: "another-tenant" }),
        mine({ kind: kind === "cancel" ? "pause" : "cancel" }),
        mine({ reason: "billing_question" }),
        mine(kind === "cancel" ? { timing: "at_period_end" } : { resumesAt: "2026-10-27T17:00:00.000Z" }),
        mine({ at: "2026-08-01T00:00:00.000Z" }),
        mine({ at: DAY_LATER.toISOString() }),
      ];
      for (const lost of bad) {
        const res = await applyCustomerWrite(req(form({ owed: "1", lost })), gate, deps({ unpublish: down("unpublished") }));
        expect(location(res)).toContain("life=unchanged");
      }
      clock = new Date(T0.getTime() + LOST_NOTICE_MAX_AGE_MS + 1);
      expect(location(await applyCustomerWrite(req(form({ owed: "1", lost: good })), gate, deps({ unpublish: down("unpublished") })))).toContain("life=unchanged");
      expect(sent).toEqual([]);
      expect(rows).toEqual([]);
    });

    it("a mistyped slug on the retry keeps the proof", async () => {
      const res = await applyCustomerWrite(req(form({ owed: "1", lost: mine(), typedSlug: "nope" })), gate, deps());
      expect(query(res).get("lost")).toBe(mine());
    });
  });

  it("Sentry's first blocker: a recorded period-end cancel that has since ended offers no retry and sends no second email", async () => {
    await applyCustomerWrite(req(cancel({ timing: "at_period_end" })), gate, deps());
    expect(sent).toHaveLength(1);
    await billing.reachPeriodEnd(record.activeSessionId as string);
    clock = new Date("2026-10-27T15:00:00.000Z");
    expect((await lifecycleConfirmView("cancel", SLUG, deps())).unrecorded).toBeNull();
    await applyCustomerWrite(req(cancel({ owed: "1" })), gate, deps({ unpublish: down("unpublished") }));
    expect(sent).toHaveLength(1);
  });

  it("Sentry's third blocker: an owner's own cancel is never emailed as ours, and payment_failed stays refused", async () => {
    await billing.subscriptions.cancel({ sessionId: record.activeSessionId as string, timing: "immediately" });
    expect((await lifecycleConfirmView("cancel", SLUG, deps())).unrecorded).toBeNull();
    expect(location(await applyCustomerWrite(req(cancel({ owed: "1" })), gate, deps()))).toContain("life=unchanged");
    expect(location(await applyCustomerWrite(req(cancel({ owed: "1", reason: "payment_failed" })), gate, deps()))).toContain("code=reason_unavailable");
    expect(sent).toEqual([]);
  });

  /** What the page lists, with the Stripe-side pause the billing webhook recorded. */
  const listedNow = () =>
    lifecycleNeedsAttention(ledger, { slugs: async () => [SLUG], publish, pauseOwed: { loadRecord: async () => record, stripePaused: async () => true } });
  const pausedAtStripe = async () => {
    await billing.subscriptions.pause({ sessionId: record.activeSessionId as string, resumesAt: null });
    record = { ...record, processedEventKeys: [...record.processedEventKeys, `pause_state_at:${T0.toISOString()}`] };
  };

  it.each([
    { name: "at period end, send failed", over: { timing: "at_period_end" }, first: { sender: () => failingSender } },
    { name: "immediate, take-down failed", over: { timing: "immediately" }, first: { unpublish: down("failed") } },
  ])("a lost cancel ($name) beside a listed pause is not called listed, and its link sends the cancel notice", async ({ over, first }) => {
    await pausedAtStripe();
    const res = await applyCustomerWrite(req(cancel(over)), gate, deps({ unpublish: down("unpublished"), ...first, audit: auditDown }));
    const listed = await listedNow();
    expect(listed).toMatchObject([{ slug: SLUG, kind: "pause" }]);
    const banner = lifecycleBanner(Object.fromEntries(query(res)), listed);
    expect(banner?.text).toContain("NOT listed under needs attention");
    expect(banner?.retry?.href).toContain("action=cancel");
    const lost = proofOf(res);
    expect((await lifecycleConfirmView("cancel", SLUG, deps(), lost)).unrecorded).toMatchObject({ kind: "cancel" });
    const retry = await applyCustomerWrite(req(cancel({ ...over, owed: "1", lost })), gate, deps({ unpublish: down("unpublished") }));
    expect(location(retry)).toContain("life=notice_sent&notice=sent");
    expect(sent).toHaveLength(1);
    expect(rows).toMatchObject([{ action: "subscription.cancel", detail: { kind: "cancel", recovered: true, notice: "sent" } }]);
  });

  it("a choice refused on the retry keeps the proof", async () => {
    const lost = proof();
    const res = await applyCustomerWrite(req(cancel({ owed: "1", lost, reason: "nope" })), gate, deps());
    expect(query(res).get("refused")).toBe("reason_required");
    expect(query(res).get("lost")).toBe(lost);
  });

  it("a Stripe-side signal that already lists the pause: the banner says listed, and the confirm page leaves it to a plain repeat", async () => {
    const res = await applyCustomerWrite(req(pause()), gate, deps({ unpublish: down("failed"), audit: auditDown }));
    record = { ...record, processedEventKeys: [...record.processedEventKeys, `pause_state_at:${T0.toISOString()}`] };
    const q = Object.fromEntries(query(res));
    expect(lifecycleBanner(q, await listedNow())?.text).toContain("is listed under needs attention");
    expect(lifecycleBanner(q, await listedNow())?.retry).toBeUndefined();
    expect((await lifecycleConfirmView("pause", SLUG, deps(), proofOf(res))).unrecorded).toBeNull();
    const repeat = await applyCustomerWrite(req(pause()), gate, deps({ unpublish: down("unpublished") }));
    expect(location(repeat)).toContain("life=notice_sent&notice=sent");
    expect(sent).toHaveLength(1);
  });

  it("an owed Stripe-side pause is sent as that listed notice, even when the proof is posted too", async () => {
    const res = await applyCustomerWrite(req(pause()), gate, deps({ unpublish: down("failed"), audit: auditDown }));
    record = { ...record, processedEventKeys: [...record.processedEventKeys, `pause_state_at:${T0.toISOString()}`] };
    await applyCustomerWrite(req(pause({ owed: "1", lost: proofOf(res) })), gate, deps({ unpublish: down("unpublished") }));
    expect(sent).toHaveLength(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.detail).not.toHaveProperty("recovered");
  });

  it("a later pause that was recorded closes an older lost one", async () => {
    const res = await applyCustomerWrite(req(pause()), gate, deps({ unpublish: down("failed"), audit: auditDown }));
    await billing.subscriptions.resume({ sessionId: record.activeSessionId as string });
    clock = DAY_LATER;
    await applyCustomerWrite(req(pause()), gate, deps({ unpublish: down("unpublished") }));
    expect(sent).toHaveLength(1);
    expect(location(await applyCustomerWrite(req(pause({ owed: "1", lost: proofOf(res) })), gate, deps({ unpublish: down("unpublished") })))).toContain("life=unchanged");
    expect(sent).toHaveLength(1);
  });

  it("a proof from before the plan's current activation does not apply", async () => {
    const res = await applyCustomerWrite(req(pause()), gate, deps({ unpublish: down("failed"), audit: auditDown }));
    record = { ...record, receipts: [], startedAt: new Date(T0.getTime() + 1000).toISOString() };
    clock = DAY_LATER;
    expect(location(await applyCustomerWrite(req(pause({ owed: "1", lost: proofOf(res) })), gate, deps({ unpublish: down("unpublished") })))).toContain("life=unchanged");
    expect(sent).toEqual([]);
  });

  it("without a proof in the redirect the banner offers no link", () => {
    const banner = lifecycleBanner({ life: "canceled", notice: "send_failed", slug: SLUG, audit: "failed" });
    expect(banner?.text).toContain("NOT listed under needs attention");
    expect(banner?.retry).toBeUndefined();
  });

  it("a cancel at period end is retried with both of its dates", async () => {
    const form = cancel({ timing: "at_period_end" });
    const res = await applyCustomerWrite(req(form), gate, deps({ sender: () => failingSender, audit: auditDown }));
    clock = DAY_LATER;
    await applyCustomerWrite(req({ ...form, owed: "1", lost: proofOf(res) }), gate, deps());
    expect(sent).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "subscription.cancel", detail: { timing: "at_period_end", confirmedAt: T0.toISOString(), recovered: true, notice: "sent" } });
    // The recovered row also restores the L4 check: a pause is refused.
    expect(location(await applyCustomerWrite(req(pause()), gate, deps()))).toContain("code=cancel_pending");
  });

  it("a payment_failed cancel keeps its reason on the retry, and only there", async () => {
    await billing.failPayment(record.activeSessionId as string);
    const form = cancel({ reason: "payment_failed" });
    const lostRes = await applyCustomerWrite(req(form), gate, deps({ unpublish: down("failed"), audit: auditDown }));
    expect(location(await applyCustomerWrite(req(form), gate, deps({ unpublish: down("unpublished") })))).toContain("code=reason_unavailable");
    await applyCustomerWrite(req({ ...form, owed: "1", lost: proofOf(lostRes) }), gate, deps({ unpublish: down("unpublished") }));
    expect(sent).toHaveLength(1);
    expect(rows[0]?.detail).toMatchObject({ reason: "payment_failed", recovered: true, notice: "sent" });
  });

  it("an unvoided invoice whose held row is lost: not called listed, and the clean retry sends", async () => {
    const lifecycle = voidFailsOnce();
    const res = await applyCustomerWrite(req(cancel()), gate, deps({ lifecycle: () => lifecycle, audit: auditDown }));
    expect(query(res).get("life")).toBe("held");
    expect(bannerOf(res)?.text).toContain("NOT listed under needs attention");
    const retry = await applyCustomerWrite(req(cancel({ owed: "1", lost: proofOf(res) })), gate, deps({ lifecycle: () => lifecycle, unpublish: down("unpublished") }));
    expect(location(retry)).toContain("life=notice_sent&notice=sent");
    expect(sent).toHaveLength(1);
  });

  it("the confirm form shows the act's own choices, fixed and unticked, only with its proof", async () => {
    const render = async (act: "cancel" | "pause", lost?: string) =>
      renderToStaticMarkup(LifecycleConfirmBody({ act, slug: SLUG, view: await lifecycleConfirmView(act, SLUG, deps(), lost), csrf: "t", ...(lost ? { lost } : {}), bounced: null }));
    const form = pause({ resume: "resumes_on", resumeOn: "2026-10-27" });
    const paused = proofOf(await applyCustomerWrite(req(form), gate, deps({ unpublish: down("failed"), audit: auditDown })));
    const html = await render("pause", paused);
    expect(html).toContain(`name="lost" value="${paused}"`);
    expect(html).toContain('type="hidden" name="resumeOn" value="2026-10-27"');
    expect(html).not.toContain('type="radio"');
    expect(html).not.toContain("checked");
    expect(await render("pause")).not.toContain('name="owed"');
    await applyCustomerWrite(req({ ...form, owed: "1", lost: paused }), gate, deps({ unpublish: down("unpublished") }));
    expect(sent).toHaveLength(1);
  });
});
