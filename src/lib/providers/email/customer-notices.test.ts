/**
 * Sprint 2026-09-27-ff wave 2, from the transactional side: the customer's
 * own three notices (`magic_link`, `receipt`, `subscription_canceled`) carry
 * payload copy like every other template, `subscription_canceled` names the
 * watched reply-to, and the operator reasons are the compliance office's
 * closed lists (docs/03, INV-28 ruling 2026-09-27), one per act, each code one
 * pinned `reason_line` branch. The fake and SMTP adapters refuse the same
 * messages, before any outbox write or transport call.
 */

import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { referenceDoc, withReference } from "@/test/reference-docs";
import { withCompanyFooterText } from "@/lib/email-chrome";
import { tierById } from "@/lib/providers/billing";
import { isEmailError } from "./errors";
import { fakeTransactionalEmailProvider } from "./fake";
import { silentEmailLogger } from "./log";
import { smtpTransactionalEmailProvider, type SmtpTransport } from "./smtp";
import {
  isOperatorCancelReason,
  isOperatorPauseReason,
  OPERATOR_CANCEL_REASONS,
  OPERATOR_PAUSE_REASONS,
  type EmailMessage,
} from "./templates";

const REPLY_TO = "help@customerready.example";

/** The `key = value` block after the ruling's marker for this template, version 1. */
function pinnedBlock(template: string): string[] {
  const doc = referenceDoc("docs/03-compliance.md");
  const marker = `**Approved verbatim as transactional notice \`${template}\`, version 1**`;
  const at = doc.indexOf(marker);
  expect(at, marker).toBeGreaterThan(0);
  const rest = doc.slice(at + marker.length);
  const start = rest.indexOf("```text\n") + "```text\n".length;
  return rest.slice(start, rest.indexOf("\n```", start)).split("\n");
}

function reasonBranches(template: string): string[] {
  return pinnedBlock(template)
    .filter((line) => line.startsWith("reason_line."))
    .map((line) => line.slice("reason_line.".length, line.indexOf(" = ")))
    .sort();
}

const paused = (reason: string): EmailMessage =>
  ({
    to: "owner@alpha.example",
    replyTo: REPLY_TO,
    template: "subscription_paused_by_operator",
    data: {
      businessName: "Alpha",
      tierName: "Growth",
      reason,
      pausedAt: new Date(),
      resumesAt: null,
      site: "offline_while_paused",
      subject: "Your CustomerReady plan is paused",
      text: "Hi,",
      test: true,
    },
  }) as EmailMessage;

const canceledByOperator = (reason: string): EmailMessage =>
  ({
    to: "owner@alpha.example",
    replyTo: REPLY_TO,
    template: "subscription_canceled_by_operator",
    data: {
      businessName: "Alpha",
      tierName: "Growth",
      reason,
      canceledAt: new Date(),
      timing: "immediately",
      endsAt: new Date(),
      site: { case: "offline_now" },
      subject: "Your CustomerReady plan is canceled",
      text: "Hi,",
      test: true,
    },
  }) as EmailMessage;

const canceled = (over: Partial<{ replyTo: string | undefined; text: string }> = {}): EmailMessage => {
  const replyTo = "replyTo" in over ? over.replyTo : REPLY_TO;
  return {
    to: "owner@alpha.example",
    ...(replyTo === undefined ? {} : { replyTo }),
    template: "subscription_canceled",
    data: {
      businessName: "Alpha",
      tenantSlug: "alpha",
      tierName: "Growth",
      canceledAt: new Date(),
      timing: "immediately",
      endsAt: new Date(),
      subject: "Your CustomerReady plan is canceled",
      text: over.text ?? "Hi,",
      test: true,
    },
  } as EmailMessage;
};

const magicLink = (text: string): EmailMessage => ({
  to: "owner@alpha.example",
  replyTo: "support@customerready.example", template: "magic_link",
  data: {
    businessName: "Alpha",
    linkUrl: "https://app.example/account/verify?token=abc",
    expiresAt: new Date(),
    subject: "Your CustomerReady sign-in link",
    text,
  },
});

const receipt = (subject: string): EmailMessage => ({
  to: "owner@alpha.example",
  replyTo: "support@customerready.example", template: "receipt",
  data: {
    tenantSlug: "alpha",
    tierName: "Growth",
    amountUsd: tierById("growth").priceUsd,
    paidAt: new Date(),
    nextChargeAt: null,
    subject,
    text: "Thanks. Here's your receipt.",
    test: true,
  },
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-customer-notices-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function recordingSmtp() {
  const mails: unknown[] = [];
  const transport: SmtpTransport = {
    async sendMail(mail) {
      mails.push(mail);
      return { ok: true };
    },
  };
  const email = smtpTransactionalEmailProvider({
    config: { host: "smtp.example", port: 465, secure: true, user: "u", pass: "p", from: "sender@customerready.example" },
    transport,
    logger: silentEmailLogger,
  });
  return { email, mails };
}

async function refusedByBoth(message: EmailMessage): Promise<void> {
  const own = mkdtempSync(join(dir, "refused-"));
  const fake = fakeTransactionalEmailProvider({ outbox: { dir: own }, logger: silentEmailLogger });
  await expect(fake.send(message)).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "invalid_request");
  expect(readdirSync(own)).toHaveLength(0);
  const { email, mails } = recordingSmtp();
  await expect(email.send(message)).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "invalid_request");
  expect(mails).toHaveLength(0);
}

async function acceptedByBoth(message: EmailMessage): Promise<void> {
  const fake = fakeTransactionalEmailProvider({ outbox: { dir }, logger: silentEmailLogger });
  await fake.send(message);
  const { email, mails } = recordingSmtp();
  await email.send(message);
  expect(mails).toHaveLength(1);
}

describe("operator reasons: the closed lists are the pinned reason_line branches", () => {
  it("pause is customer_request and billing_question, the paused notice's two branches", () => {
    expect([...OPERATOR_PAUSE_REASONS].sort()).toEqual(["billing_question", "customer_request"]);
    withReference((e) => e([...OPERATOR_PAUSE_REASONS].sort()).toEqual(reasonBranches("subscription_paused_by_operator")));
  });

  it("cancel is customer_request and payment_failed, the canceled notice's two branches", () => {
    expect([...OPERATOR_CANCEL_REASONS].sort()).toEqual(["customer_request", "payment_failed"]);
    withReference((e) => e([...OPERATOR_CANCEL_REASONS].sort()).toEqual(reasonBranches("subscription_canceled_by_operator")));
  });

  it("the runtime checks take each act's own codes and nothing else", () => {
    expect(isOperatorPauseReason("billing_question")).toBe(true);
    expect(isOperatorPauseReason("payment_failed")).toBe(false);
    expect(isOperatorCancelReason("payment_failed")).toBe(true);
    expect(isOperatorCancelReason("billing_question")).toBe(false);
    for (const bad of ["", "stated", "Customer_Request", "they asked", null, 3]) {
      expect(isOperatorPauseReason(bad), String(bad)).toBe(false);
      expect(isOperatorCancelReason(bad), String(bad)).toBe(false);
    }
  });

  it("the types refuse a cross-act code", () => {
    const pausedData = (paused("customer_request") as Extract<EmailMessage, { template: "subscription_paused_by_operator" }>).data;
    const canceledData = (canceledByOperator("customer_request") as Extract<EmailMessage, { template: "subscription_canceled_by_operator" }>).data;
    // @ts-expect-error payment_failed is a cancel reason, never a pause reason.
    const a: typeof pausedData = { ...pausedData, reason: "payment_failed" };
    // @ts-expect-error billing_question is a pause reason, never a cancel reason.
    const b: typeof canceledData = { ...canceledData, reason: "billing_question" };
    expect([a, b]).toHaveLength(2);
  });

  it("both adapters send each act's own codes and refuse the other act's, before any write", async () => {
    await acceptedByBoth(paused("billing_question"));
    await acceptedByBoth(canceledByOperator("payment_failed"));
    await refusedByBoth(paused("payment_failed"));
    await refusedByBoth(canceledByOperator("billing_question"));
    await refusedByBoth(paused("they asked nicely"));
  });
});

describe("the customer's own three notices carry payload copy", () => {
  it("subscription_canceled names the watched reply-to: without one it is refused, with one it is recorded", async () => {
    // @ts-expect-error the customer's cancel notice without a reply-to does not typecheck.
    const typed: EmailMessage = { to: "a@b.example", template: "subscription_canceled", data: (canceled() as { data: unknown }).data };
    expect(typed).toBeDefined();
    await refusedByBoth(canceled({ replyTo: undefined }));
    await refusedByBoth(canceled({ replyTo: "a@b.example, c@d.example" }));

    const fake = fakeTransactionalEmailProvider({ outbox: { dir }, logger: silentEmailLogger });
    await fake.send(canceled());
    const [file] = readdirSync(dir).filter((name) => name.endsWith(".json"));
    const record = JSON.parse(readFileSync(join(dir, file!), "utf8")) as { replyTo: string };
    expect(record.replyTo).toBe(REPLY_TO);
  });

  it("a magic link whose text does not carry its link is refused", async () => {
    await refusedByBoth(magicLink("Hi, sign in somewhere."));
    await acceptedByBoth(magicLink("Tap:\n\nhttps://app.example/account/verify?token=abc"));
  });

  it("a receipt without its words, or with a two-line subject, is refused", async () => {
    await refusedByBoth(receipt(" "));
    await refusedByBoth(receipt("Your receipt\r\nBcc: x@y.example"));
  });

  it("the SMTP adapter marks test billing notices and adds nothing else", async () => {
    const { email, mails } = recordingSmtp();
    await email.send(receipt("Your CustomerReady receipt"));
    await email.send(canceled());
    await email.send(magicLink("Tap:\n\nhttps://app.example/account/verify?token=abc"));
    const wire = mails as Array<{ subject: string; text: string; replyTo?: string }>;
    expect(wire.map((m) => m.subject)).toEqual([
      "[TEST] Your CustomerReady receipt",
      "[TEST] Your CustomerReady plan is canceled",
      "Your CustomerReady sign-in link",
    ]);
    expect(wire[0]?.text).toBe(withCompanyFooterText("Thanks. Here's your receipt."));
    // Issue #83: the receipt and the sign-in link name a reply-to too.
    expect(wire[0]?.replyTo).toBe("support@customerready.example");
    expect(wire[1]?.replyTo).toBe(REPLY_TO);
    expect(wire[2]?.replyTo).toBe("support@customerready.example");
  });
});
