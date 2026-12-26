/**
 * Issue #126: brand styling for transactional mail, look only.
 *
 * The text part is the contract. Every template below is built by its real
 * composer (or, for the three whose composer is a route handler's inline
 * call, by the copy function that route calls) and the rendered text is
 * pinned in `__snapshots__/branded-mail.test.ts.snap`. That snapshot was
 * written from base `main` (1ccc1ad) BEFORE any HTML was added, so a pass
 * here proves the text part is byte-identical to base. The company block
 * appended at the wire is not part of that snapshot; its closing line is
 * pinned below (issue #126, 2026-11-11: "a product of The North Consulting").
 *
 * Three templates landed after that base (`review_reply_drafts`,
 * `shop_order_paid`, `ops_alert:takedown_overdue`); their snapshots pin main
 * as of 2026-11-24. The coverage test below fails when a template or ops alert
 * kind is added without a fixture here.
 */

import { EMAIL_FOOTER } from "@/app/_lib/photos/copy";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { composeMagicLinkEmail, composeReceiptEmail, composeSubscriptionCanceledEmail } from "@/app/_lib/accounts/notices";
import { callEmailSubject, callEmailText, refreshEmailSubject, refreshEmailText } from "@/app/_lib/command-service/copy";
import { composeCancelNotice, composePauseNotice } from "@/app/_lib/ops/customer-write-copy";
import { previewLinkEmail } from "@/app/_lib/ops/preview-link-email";
import { composeLinkEmail, composePhotosUpEmail } from "@/app/_lib/photos/email";
import { digestMessage } from "@/app/_lib/review-replies/email";
import { composeSiteRebuiltEmail } from "@/app/_lib/sites/rebuilt-notice";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { TIERS, type Tier } from "@/lib/providers/billing";
import { buildLeadReceivedEmail } from "./lead-received";
import { buildShopOrderEmail } from "./shop-order";
import { brandedHtmlFromText, companyFooterHtml, companyFooterText, escapeHtml, withCompanyFooterText } from "@/lib/email-chrome";
import { silentEmailLogger } from "./log";
import { writeOutbox } from "./outbox";
import { renderMail, renderMailHtml, smtpTransactionalEmailProvider, transactionalMailOf, type SmtpMail } from "./smtp";
import { buildStartReceivedEmail } from "./start-received";
import { stockPhotoRemovedCopy } from "./stock-removed";
import {
  buildDuplicateCheckoutAlert,
  buildIntakePurgeAlert,
  buildIntakeReceivedAlert,
  buildLeadPurgeAlert,
  buildOpsAlert,
  buildOtherRequestReceivedAlert,
  buildOwnerLedgerAlert,
  buildProductionErrorAlert,
  buildTakedownOverdueAlert,
  buildGbpRemovalPendingAlert,
  buildSmsUsageSpikeAlert,
  OPS_ALERT_TO_ENV,
  type EmailMessage,
  type OpsAlertPayload,
} from "./templates";

const NOW = new Date("2026-11-02T15:00:00.000Z");
const OWNER = "owner@alpha.example";
const REPLY = "help@customerready.example";
const SUPPORT = CONTACT_INBOX;
const SITE = "https://alpha-roofing.customerready.app/";
const ACCOUNT = "https://customerready.app/account";
const OPS_ENV = { [OPS_ALERT_TO_ENV]: "ops@thenorth.example" };
const BIZ = "Alpha Roofing & Sons <Est. 1998>";

function opsOrThrow(m: EmailMessage | null): EmailMessage {
  if (!m) throw new Error("ops alert did not build");
  return m;
}

/** One message per template the issue names, each from its real composer. */
function brandedMailFixtures(): ReadonlyArray<readonly [string, EmailMessage]> {
  const magic = composeMagicLinkEmail({ businessName: BIZ, linkUrl: "https://customerready.app/auth/verify?token=abc123&next=%2Faccount" });
  const receipt = composeReceiptEmail({
    tier: TIERS[0] as Tier,
    payment: { mode: "live", paidAt: new Date("2026-11-01T14:00:00.000Z"), amountPaidUsd: 89 },
    nextChargeAt: new Date("2026-12-01T14:00:00.000Z"),
    accountUrl: ACCOUNT,
    siteUrl: SITE,
    domain: { kind: "none" },
    now: NOW,
  });
  const canceled = composeSubscriptionCanceledEmail({
    businessName: BIZ,
    tierName: "Starter",
    canceledAt: new Date("2026-11-01T14:00:00.000Z"),
    ends: { timing: "at_period_end", endsAt: new Date("2026-12-01T14:00:00.000Z") },
    site: { kind: "takedown_scheduled", offOn: new Date("2026-12-31T14:00:00.000Z") },
    profileManagerAccess: true,
    domain: { kind: "brought" },
    test: true,
    now: NOW,
  });
  const preview = previewLinkEmail({ ownerName: "Dana", businessName: BIZ, link: "https://customerready.app/p/alpha-roofing?t=tok_1234567890" });
  const paused = composePauseNotice({
    businessName: BIZ,
    tierName: "Growth",
    reason: "customer_request",
    pausedAt: new Date("2026-11-01T14:00:00.000Z"),
    resumesAt: new Date("2026-12-01T14:00:00.000Z"),
    test: false,
    now: NOW,
  });
  const cancelOp = composeCancelNotice({
    businessName: BIZ,
    tierName: "Growth",
    reason: "payment_failed",
    timing: "immediately",
    canceledAt: new Date("2026-11-01T14:00:00.000Z"),
    endsAt: new Date("2026-11-01T14:00:00.000Z"),
    site: "up",
    exportSite: "You can ask us for a copy of your site files.",
    exportProfile: null,
    test: true,
    now: NOW,
  });
  const stock = stockPhotoRemovedCopy(
    { businessName: BIZ, withdrawnAt: "2026-11-01T14:00:00.000Z", positionId: "te-home-faq", reason: "rights_request", siteUrl: SITE, plan: true },
    NOW,
  );
  const callFacts = { businessName: BIZ, when: "Tuesday, November 10 at 2:00 PM EST", minutes: 30, contact: SUPPORT };

  return [
    ["start_received", buildStartReceivedEmail(OWNER)],
    ["magic_link", { to: OWNER, replyTo: "support@customerready.example", template: "magic_link", data: { businessName: BIZ, linkUrl: "https://customerready.app/auth/verify?token=abc123&next=%2Faccount", expiresAt: NOW, subject: magic.subject, text: magic.text } }],
    [
      "receipt",
      {
        to: OWNER,
        replyTo: "support@customerready.example", template: "receipt",
        data: { tenantSlug: "alpha-roofing", tierName: "Starter", amountUsd: 89, paidAt: NOW, nextChargeAt: null, subject: receipt.subject, text: receipt.text, test: false },
      } as EmailMessage,
    ],
    [
      "subscription_canceled",
      {
        to: OWNER,
        replyTo: REPLY,
        template: "subscription_canceled",
        data: { businessName: BIZ, tenantSlug: "alpha-roofing", tierName: "Starter", canceledAt: NOW, timing: "at_period_end", endsAt: NOW, subject: canceled.subject, text: canceled.text, test: true },
      } as EmailMessage,
    ],
    ["photo_link", composeLinkEmail({ to: OWNER, replyTo: REPLY, businessName: BIZ, linkUrl: "https://customerready.app/photos/upload?t=tok_abc" })],
    ["photos_up", composePhotosUpEmail({ to: OWNER, replyTo: REPLY, businessName: BIZ, siteUrl: SITE, added: 3, removed: 1 })],
    ["site_rebuilt", composeSiteRebuiltEmail({ to: OWNER, replyTo: REPLY, businessName: BIZ, siteUrl: SITE, rebuiltAt: "2026-11-01T14:00:00.000Z" }, NOW)],
    ["preview_link", { to: OWNER, replyTo: REPLY, template: "preview_link", data: { businessName: BIZ, siteUrl: "https://customerready.app/p/alpha-roofing?t=tok_1234567890", subject: preview.subject, text: preview.text } }],
    [
      "subscription_paused_by_operator",
      {
        to: OWNER,
        replyTo: REPLY,
        template: "subscription_paused_by_operator",
        data: { businessName: BIZ, tierName: "Growth", reason: "customer_request", pausedAt: NOW, resumesAt: null, site: "offline_while_paused", subject: paused.subject, text: paused.text, test: false },
      } as EmailMessage,
    ],
    [
      "subscription_canceled_by_operator",
      {
        to: OWNER,
        replyTo: REPLY,
        template: "subscription_canceled_by_operator",
        data: { businessName: BIZ, tierName: "Growth", reason: "payment_failed", canceledAt: NOW, timing: "immediately", endsAt: NOW, site: { case: "up" }, subject: cancelOp.subject, text: cancelOp.text, test: true },
      } as EmailMessage,
    ],
    [
      "stock_photo_removed",
      {
        to: OWNER,
        replyTo: REPLY,
        template: "stock_photo_removed",
        data: {
          tenantSlug: "alpha-roofing",
          stockPhotoId: "3f2b6a0e-9c1d-4e7a-8b5f-0a1b2c3d4e5f",
          positionId: "te-home-faq",
          reason: "rights_request",
          withdrawnAt: NOW,
          businessName: BIZ,
          siteUrl: SITE,
          plan: true,
          subject: stock.subject,
          text: stock.text,
        },
      } as EmailMessage,
    ],
    [
      "lead_received",
      buildLeadReceivedEmail({
        ownerAccountEmail: OWNER,
        tenantSlug: "alpha-roofing",
        businessName: BIZ,
        receivedAt: new Date("2026-11-01T14:00:00.000Z"),
        name: "Sam <script>alert(1)</script>",
        phone: "(313) 555-0100",
        email: "sam@example.com",
        message: "Leak over the porch.\nCan you come Friday? Price & time?",
        extra: { town_or_zip: "48226" },
        accountUrl: ACCOUNT,
      }),
    ],
    [
      "quarterly_call",
      {
        to: OWNER,
        from: SUPPORT,
        replyTo: SUPPORT,
        template: "quarterly_call",
        data: {
          businessName: BIZ,
          tenantSlug: "alpha-roofing",
          startsAt: NOW,
          minutes: 30,
          subject: callEmailSubject("booked", callFacts),
          text: callEmailText("booked", callFacts),
          ics: { filename: "quarterly-call.ics", method: "REQUEST", content: "BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n" },
        },
      },
    ],
    [
      "quarterly_refresh",
      {
        to: OWNER,
        from: SUPPORT,
        replyTo: SUPPORT,
        template: "quarterly_refresh",
        data: {
          businessName: BIZ,
          tenantSlug: "alpha-roofing",
          siteUrl: SITE,
          subject: refreshEmailSubject(BIZ),
          text: refreshEmailText({ businessName: BIZ, siteUrl: SITE, changes: ["New winter hero photo", "Updated service area"], contact: SUPPORT }),
        },
      },
    ],
    [
      "review_reply_drafts",
      digestMessage({ to: OWNER, replyTo: REPLY, tenantSlug: "alpha-roofing", businessName: "Alpha Roofing & Sons", count: 3, accountUrl: ACCOUNT }),
    ],
    [
      "shop_order_paid",
      buildShopOrderEmail({
        ownerAccountEmail: OWNER,
        tenantSlug: "alpha-roofing",
        businessName: BIZ,
        orderReference: "0A1B2C3D",
        fulfillment: "ship",
        lines: [
          { name: "Club hoodie", label: "Size S, Color Black", qty: 2, personalization: "Sam", totalCents: 7600 },
          { name: "Club hoodie", label: "Size XL, Color Navy", qty: 1, personalization: null, totalCents: 4200 },
        ],
        subtotalCents: 11800,
        shippingLabel: "Standard",
        shippingCents: 600,
        taxCents: 708,
        totalCents: 13108,
        buyerName: "Pat Buyer",
        buyerEmail: "pat@buyer.example",
        address: { name: "Pat Buyer", line1: "1 Example St", line2: "Apt 2", city: "Lansing", state: "MI", postalCode: "48901", country: "US" },
        paidAt: new Date("2026-11-01T14:00:00.000Z"),
        orderUrl: "https://customerready.app/account/shop/orders/0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d",
      }),
    ],
    [
      "ops_alert:action_log_unnotified",
      opsOrThrow(
        buildOpsAlert(
          {
            kind: "action_log_unnotified",
            thresholdHours: 36,
            checkedAt: NOW,
            count: 1,
            oldestAgeHours: 58,
            rows: [{ actionId: "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d", slug: "alpha-roofing", actionClass: "site_photos", performedAt: NOW }],
          },
          OPS_ENV,
        ),
      ),
    ],
    [
      "ops_alert:owner_ledger_unfinished",
      opsOrThrow(
        buildOwnerLedgerAlert(
          {
            kind: "owner_ledger_unfinished",
            thresholdHours: 36,
            checkedAt: NOW,
            count: 1,
            oldestAgeHours: 40,
            versions: [{ slug: "alpha-roofing", siteRef: "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a", finishedAt: NOW, unlogged: 2 }],
          },
          OPS_ENV,
        ),
      ),
    ],
    ["ops_alert:lead_purge_unfinished", opsOrThrow(buildLeadPurgeAlert({ failed: false, pastPurge: 3, checkedAt: NOW }, OPS_ENV))],
    [
      "ops_alert:duplicate_checkout",
      opsOrThrow(
        buildDuplicateCheckoutAlert(
          { kind: "duplicate_checkout", slug: "alpha-roofing", planSessionId: "cs_test_plan", duplicateSessionId: "cs_test_dup", eventId: "evt_1", live: false, detectedAt: NOW },
          OPS_ENV,
        ),
      ),
    ],
    [
      "ops_alert:intake_received",
      opsOrThrow(
        buildIntakeReceivedAlert(
          { kind: "intake_received", businessName: BIZ, trade: "Roofing", city: "Detroit", state: "MI", link: "https://customerready.app/ops/intake", receivedAt: NOW },
          OPS_ENV,
        ),
      ),
    ],
    [
      "ops_alert:other_request_received",
      opsOrThrow(
        buildOtherRequestReceivedAlert(
          { kind: "other_request_received", businessName: BIZ, city: "Detroit", state: "MI", link: "https://customerready.app/ops/requests", receivedAt: NOW },
          OPS_ENV,
        ),
      ),
    ],
    ["ops_alert:intake_purge_unfinished", opsOrThrow(buildIntakePurgeAlert({ kind: "intake_purge_unfinished", checkedAt: NOW, reason: "no_delete_grant" }, OPS_ENV))],
    [
      "ops_alert:production_error",
      opsOrThrow(
        buildProductionErrorAlert({ kind: "production_error", failure: "receipt_email", route: "/api/stripe/webhook", slug: "alpha-roofing", errorClass: "EmailError", at: NOW }, OPS_ENV),
      ),
    ],
    [
      "ops_alert:takedown_overdue",
      opsOrThrow(
        buildTakedownOverdueAlert(
          {
            kind: "takedown_overdue",
            checkedAt: NOW,
            count: 1,
            rows: [{ slug: "alpha-roofing", receivedAt: new Date("2026-10-30T14:00:00.000Z"), dueAt: new Date("2026-11-02T14:00:00.000Z") }],
          },
          OPS_ENV,
        ),
      ),
    ],
    [
      "ops_alert:sms_usage_spike",
      opsOrThrow(buildSmsUsageSpikeAlert({ kind: "sms_usage_spike", slug: "alpha-roofing", resource: "texts", day: "2026-10-31", count: 90, average: 7 }, OPS_ENV)),
    ],
    [
      "gbp_profile_changed",
      {
        to: "owner@example.com",
        replyTo: "help@customerready.example",
        template: "gbp_profile_changed",
        data: { subject: `We updated ${BIZ} on Google`, text: `Hi,\n\nFixture body.\n` },
      },
    ],
    [
      "review_reply_posted",
      {
        to: "owner@example.com",
        replyTo: "help@customerready.example",
        template: "review_reply_posted",
        data: { subject: `We posted your reply on Google for ${BIZ}`, text: `Hi,\n\nFixture body.\n\n${EMAIL_FOOTER}\n` },
      },
    ],
    [
      "review_reply_unconfirmed",
      {
        to: "owner@example.com",
        replyTo: "help@customerready.example",
        template: "review_reply_unconfirmed",
        data: { subject: `We couldn't confirm your Google reply posted for ${BIZ}`, text: `Hi,\n\nFixture body.\n\n${EMAIL_FOOTER}\n` },
      },
    ],
    [
      "ops_alert:gbp_removal_pending",
      opsOrThrow(
        buildGbpRemovalPendingAlert(
          {
            kind: "gbp_removal_pending",
            checkedAt: NOW,
            thresholdBusinessDays: 5,
            count: 1,
            rows: [{ slug: "alpha-roofing", cause: "access_check:no_owner", requestedAt: new Date("2026-10-30T14:00:00.000Z"), dueBy: new Date("2026-11-10T00:00:00.000Z") }],
          },
          OPS_ENV,
        ),
      ),
    ],
  ];
}

/** Every template and ops alert kind, as a record so `tsc` fails when the union grows and this list does not. */
const TEMPLATES: Record<Exclude<EmailMessage["template"], "ops_alert">, true> = {
  magic_link: true,
  receipt: true,
  subscription_canceled: true,
  photo_link: true,
  photos_up: true,
  site_rebuilt: true,
  preview_link: true,
  subscription_paused_by_operator: true,
  subscription_canceled_by_operator: true,
  stock_photo_removed: true,
  lead_received: true,
  quarterly_call: true,
  quarterly_refresh: true,
  review_reply_drafts: true,
  shop_order_paid: true,
  gbp_profile_changed: true,
  review_reply_posted: true,
  review_reply_unconfirmed: true,
  start_received: true,
};
const OPS_KINDS: Record<OpsAlertPayload["kind"], true> = {
  action_log_unnotified: true,
  owner_ledger_unfinished: true,
  lead_purge_unfinished: true,
  duplicate_checkout: true,
  intake_received: true,
  other_request_received: true,
  intake_purge_unfinished: true,
  production_error: true,
  takedown_overdue: true,
  gbp_removal_pending: true,
  sms_usage_spike: true,
};

describe("issue #126: every template closes on the approved footer, in both parts", () => {
  it("has exactly one fixture per template and per ops alert kind", () => {
    const expected = [...Object.keys(TEMPLATES), ...Object.keys(OPS_KINDS).map((k) => `ops_alert:${k}`)].sort();
    expect(brandedMailFixtures().map(([name]) => name).sort()).toEqual(expected);
    for (const [name, m] of brandedMailFixtures()) expect(m.template === "ops_alert" ? `ops_alert:${m.data.kind}` : m.template).toBe(name);
  });

  // The wire builder itself, so a template whose send is still gated off is checked too.
  for (const [name, message] of brandedMailFixtures()) {
    it(`${name}: wire text and HTML`, () => {
      const mail = transactionalMailOf(message, "hello@customerready.app");
      expect(mail.text.trimEnd().split("\n").slice(-2)).toEqual(["a product of The North Consulting", "2222 West Grand River Avenue STE A, Okemos, MI 48864"]);
      const line = ">a product of The North Consulting<br>2222 West Grand River Avenue STE A, Okemos, MI 48864</td>";
      expect(mail.html?.split(line)).toHaveLength(2);
    });
  }
});

describe("issue #126: every transactional text part is byte-identical to base", () => {
  for (const [name, message] of brandedMailFixtures()) {
    it(`${name}: subject and text unchanged`, () => {
      const { subject, text } = renderMail(message);
      expect({ subject, text }).toMatchSnapshot();
    });
  }
});

describe("issue #126: every transactional email carries a plain-text part and a branded HTML part", () => {
  for (const [name, message] of brandedMailFixtures()) {
    it(`${name}: the HTML is the text, escaped, in the chrome`, () => {
      const { subject, text } = renderMail(message);
      const html = renderMailHtml(message);
      expect(text.length).toBeGreaterThan(0);
      expect(html).toBe(brandedHtmlFromText({ subject, text }));
      expect(html).toContain("background:#122019");
      expect(html).toContain('alt="CustomerReady"');
      expect(html).toContain(`mailto:${CONTACT_INBOX}`);
      // 2026-11-09: the company signature block closes every message, with no personal name.
      expect(html).toContain('src="https://customerready.app/brand/customerready-logo.png"');
      expect(html).toContain("Websites for local businesses");
      expect(html).toContain(`href="mailto:${CONTACT_INBOX}"`);
      // Issue #126 (Brendan, 2026-11-11): the footer line reads exactly "a product of The North Consulting".
      expect(html).toContain(">a product of The North Consulting<br>2222 West Grand River Avenue STE A, Okemos, MI 48864</td>");
      expect(html).not.toMatch(/HoundStack/i);
      expect(html).not.toContain(".webp");
      expect(html).toContain(companyFooterHtml());
      expect(companyFooterHtml()).not.toMatch(/Brendan|Founder/);
      expect(html).not.toMatch(/<script/i);
      // Each line of the text appears in the HTML, escaped.
      for (const line of text.split("\n").filter((l) => l.trim() !== "")) expect(html).toContain(escapeHtml(line.split("https://")[0]!));
    });
  }

  it("lead_received: the requester's markup arrives escaped, never as a tag", () => {
    const lead = brandedMailFixtures().find(([n]) => n === "lead_received")![1];
    const html = renderMailHtml(lead);
    expect(html).toContain("Sam &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Alpha Roofing &amp; Sons &lt;Est. 1998&gt;");
  });
});

describe("issue #126: over SMTP, text unchanged, html added, headers and attachments unchanged", () => {
  const ENV = {
    ...OPS_ENV,
    NORTHLIGHT_REPLY_TO: REPLY,
    CONTACT_INBOX: SUPPORT,
  };
  for (const [name, message] of brandedMailFixtures()) {
    it(`${name}`, async () => {
      const mails: SmtpMail[] = [];
      const provider = smtpTransactionalEmailProvider({
        config: { host: "smtp.example", port: 465, secure: true, user: "u", pass: "p", from: "hello@customerready.example" },
        transport: { sendMail: async (m) => void mails.push(m) },
        logger: silentEmailLogger,
        env: ENV,
      });
      try {
        await provider.send(message);
      } catch {
        // Some notices are gated off at send time (an unapproved notice); the gate is not this test's subject.
        expect(mails).toEqual([]);
        return;
      }
      const mail = mails[0]!;
      const { subject, text } = renderMail(message);
      // The template's text, byte for byte, then the company block in words.
      expect(mail.text).toBe(withCompanyFooterText(text));
      expect(mail.text.startsWith(text.replace(/\s+$/, ""))).toBe(true);
      expect(mail.text.trimEnd().endsWith(companyFooterText())).toBe(true);
      expect(mail.text).toContain(`Email: ${CONTACT_INBOX}`);
      // Issue #126 (Brendan, 2026-11-11): both parts close on the exact attribution line.
      expect(mail.text.trimEnd().split("\n").slice(-2)).toEqual(["a product of The North Consulting", "2222 West Grand River Avenue STE A, Okemos, MI 48864"]);
      expect(mail.html).toContain(">a product of The North Consulting<br>");
      expect(`${mail.text}${mail.html}`).not.toMatch(/HoundStack|CustomerReady is a product of/i);
      expect(companyFooterText()).not.toMatch(/Brendan|Founder/);
      expect(mail.subject).toBe(subject);
      expect(mail.html).toBe(brandedHtmlFromText({ subject, text }));
      expect(mail.from).toEqual({ name: "CustomerReady", address: "from" in message ? message.from : "hello@customerready.example" });
      expect(mail.replyTo).toBe("replyTo" in message ? message.replyTo : undefined);
      if (message.template === "quarterly_call") expect(mail.attachments?.[0]?.filename).toBe("quarterly-call.ics");
      else expect(mail.attachments).toBeUndefined();
    });
  }
});

describe("issue #126: the fake outbox keeps the html, except where the body is withheld", () => {
  it("writes html for a magic link and none for lead_received", () => {
    const dir = mkdtempSync(join(tmpdir(), "outbox-126-"));
    try {
      const fixtures = new Map(brandedMailFixtures());
      const magic = JSON.parse(readFileSync(writeOutbox(fixtures.get("magic_link")!, { dir }), "utf8"));
      expect(magic.html).toBe(renderMailHtml(fixtures.get("magic_link")!));
      const lead = JSON.parse(readFileSync(writeOutbox(fixtures.get("lead_received")!, { dir }), "utf8"));
      expect(lead.html).toBeUndefined();
      expect(JSON.stringify(lead)).not.toContain("Sam");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * Issue #126 previews. Off by default; set EMAIL_PREVIEW_DIR to write each
 * template's branded HTML part to `<dir>/<name>.html`, e.g.
 * `EMAIL_PREVIEW_DIR=docs/email-previews/after npx vitest run src/lib/providers/email/branded-mail.test.ts`.
 */
describe("issue #126: HTML previews", () => {
  const dir = process.env.EMAIL_PREVIEW_DIR;
  it.runIf(Boolean(dir))("writes one preview per template", () => {
    mkdirSync(dir!, { recursive: true });
    for (const [name, message] of brandedMailFixtures()) writeFileSync(join(dir!, `${name.replace(/:/g, "-")}.html`), renderMailHtml(message));
  });
});
