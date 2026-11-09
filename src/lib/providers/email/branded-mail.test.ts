/**
 * Issue #126: brand styling for transactional mail, look only.
 *
 * The text part is the contract. Every template below is built by its real
 * composer (or, for the three whose composer is a route handler's inline
 * call, by the copy function that route calls) and the rendered text is
 * pinned in `__snapshots__/branded-mail.test.ts.snap`. That snapshot was
 * written from base `main` (1ccc1ad) BEFORE any HTML was added, so a pass
 * here proves the text part is byte-identical to base.
 */

import { describe, expect, it } from "vitest";
import { composeMagicLinkEmail, composeReceiptEmail, composeSubscriptionCanceledEmail } from "@/app/_lib/accounts/notices";
import { callEmailSubject, callEmailText, refreshEmailSubject, refreshEmailText } from "@/app/_lib/command-service/copy";
import { composeCancelNotice, composePauseNotice } from "@/app/_lib/ops/customer-write-copy";
import { previewLinkEmail } from "@/app/_lib/ops/preview-link-email";
import { composeLinkEmail, composePhotosUpEmail } from "@/app/_lib/photos/email";
import { composeSiteRebuiltEmail } from "@/app/_lib/sites/rebuilt-notice";
import { TIERS, type Tier } from "@/lib/providers/billing";
import { buildLeadReceivedEmail } from "./lead-received";
import { renderMail } from "./smtp";
import { stockPhotoRemovedCopy } from "./stock-removed";
import {
  buildDuplicateCheckoutAlert,
  buildIntakePurgeAlert,
  buildIntakeReceivedAlert,
  buildLeadPurgeAlert,
  buildOpsAlert,
  buildOwnerLedgerAlert,
  buildProductionErrorAlert,
  OPS_ALERT_TO_ENV,
  type EmailMessage,
} from "./templates";

const NOW = new Date("2026-11-02T15:00:00.000Z");
const OWNER = "owner@alpha.example";
const REPLY = "help@customerready.example";
const SUPPORT = "support@customerready.app";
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
    ["magic_link", { to: OWNER, template: "magic_link", data: { businessName: BIZ, linkUrl: "https://customerready.app/auth/verify?token=abc123&next=%2Faccount", expiresAt: NOW, subject: magic.subject, text: magic.text } }],
    [
      "receipt",
      {
        to: OWNER,
        template: "receipt",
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
        data: { businessName: BIZ, tierName: "Growth", reason: "customer_request", pausedAt: NOW, resumesAt: null, site: "stays_up", subject: paused.subject, text: paused.text, test: false },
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
    ["ops_alert:intake_purge_unfinished", opsOrThrow(buildIntakePurgeAlert({ kind: "intake_purge_unfinished", checkedAt: NOW, reason: "no_delete_grant" }, OPS_ENV))],
    [
      "ops_alert:production_error",
      opsOrThrow(
        buildProductionErrorAlert({ kind: "production_error", failure: "receipt_email", route: "/api/stripe/webhook", slug: "alpha-roofing", errorClass: "EmailError", at: NOW }, OPS_ENV),
      ),
    ],
  ];
}

describe("issue #126: every transactional text part is byte-identical to base", () => {
  for (const [name, message] of brandedMailFixtures()) {
    it(`${name}: subject and text unchanged`, () => {
      const { subject, text } = renderMail(message);
      expect({ subject, text }).toMatchSnapshot();
    });
  }
});

